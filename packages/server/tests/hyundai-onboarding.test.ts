import {
  CostGovernor,
  IdentityProviderRegistry,
  ProviderRegistry,
  signSessionToken,
  type SessionPayload,
} from '@opentelematics/core';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadHyundaiProvidersFromStorage } from '../src/hyundai-loader.js';
import { pollVehicleIfDue } from '../src/poller.js';
import type { ServerDeps } from '../src/types.js';

const START = Date.UTC(2026, 11, 27, 12);
const MIN = 60_000;
const VIN = 'WBY00000000000001';
const KEY = { brand: 'kia', clientId: 'my-client-id', clientSecret: 'my-client-secret' };

const drivers: NodeSqliteSqlDriver[] = [];
afterEach(() => {
  while (drivers.length > 0) drivers.pop()!.close();
});

function fakePleos() {
  const pleos = {
    keyValid: true,
    down: false,
    tokens: 0,
    tokenRequests: 0,
    emptyTokens: 0,
    tokenError: null as [string, number] | null,
    /** Tokens up to this number have expired. */
    expired: 0,
    cars: [{ vin: VIN, sellname: 'EV6', type: 'EV' }],
    soc: 60,
    odometer: 1000,
    dataCalls: 0,
    /** When the car sent its battery and driving data. */
    times: [] as string[],
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace('https://api.pleos.ai/v1', '');
      const refuse = (code: string, status: number) => Response.json({ error: { code } }, { status });
      if (pleos.down) return refuse('5001', 500);
      if (path === '/auth/personal-token') {
        pleos.tokenRequests += 1;
        if (pleos.tokenError) return refuse(...pleos.tokenError);
        if (!pleos.keyValid) return refuse('40404', 404);
        pleos.tokens += 1;
        await new Promise((r) => setTimeout(r, 5));
        return Response.json({ data: { accessToken: `token-${pleos.tokens}` } });
      }
      const token = Number(new Headers(init?.headers).get('authorization')?.split('-')[1]);
      if (!(token > 0)) pleos.emptyTokens += 1;
      if (!(token > pleos.expired)) return refuse('40003', 400);
      if (path === '/vehicles/consent') return Response.json({ data: { vehicles: pleos.cars } });
      pleos.dataCalls += 1;
      if (path.endsWith('/batteries')) {
        return Response.json({ data: { charge: { plugin: 'disconnected', stateOfCharge: pleos.soc, batteryCapacity: 273960 }, timestamp: pleos.times[0] } });
      }
      if (path.endsWith('/driving')) {
        return Response.json({ data: { odometer: { value: pleos.odometer, unit: 'km' }, timestamp: pleos.times[1] } });
      }
      return refuse('4045', 404);
    }) as typeof fetch,
  };
  return pleos;
}

async function setup({ demoMode = false, role = 'owner' as 'owner' | 'viewer' } = {}) {
  const driver = new NodeSqliteSqlDriver(':memory:');
  drivers.push(driver);
  await runMigrations(driver);
  const storage = new SqliteStorageAdapter(driver);
  const pleos = fakePleos();
  const clock = { now: START };
  const deps: ServerDeps = {
    storage,
    providers: new ProviderRegistry(),
    identityProviders: new IdentityProviderRegistry(),
    costGovernor: new CostGovernor(),
    encryptionKey: 'test-encryption-key-32-bytes-minimum!!',
    sessionSecret: 'test-session-secret-32-bytes-minimum!!',
    demoMode,
    now: () => clock.now,
    fetchImpl: pleos.fetchImpl,
  };
  const token = await signSessionToken<SessionPayload>(
    { sub: 'u1', email: 'owner@example.com', role, authProvider: 'local', mfaVerified: true },
    deps.sessionSecret,
    30 * 24 * 3600,
    START,
  );
  const app = createApp(deps);
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, text, json: JSON.parse(text) as any };
  };
  const hyundai = (method: string, path: string, body?: unknown) =>
    call(method, `/api/onboarding/hyundai/${path}`, body);
  const brand = async (name: string) =>
    (await hyundai('GET', 'status')).json.brands.find((b: { brand: string }) => b.brand === name);
  return { deps, storage, pleos, clock, call, hyundai, brand };
}

describe('Hyundai, Kia and Genesis setup', () => {
  it('connects with a key and adds the cars', async () => {
    const { hyundai, brand, storage, deps } = await setup();
    expect(await brand('kia')).toEqual({ brand: 'kia', connected: false, keyRejected: false, vehicleCount: 0 });
    const res = await hyundai('POST', 'connect', KEY);
    expect(res.json).toEqual({ ok: true, vehiclesSynced: 1 });
    expect(await storage.getVehicle(`kia-${VIN}`)).toMatchObject({
      providerId: 'pleos-kia', make: 'Kia', model: 'EV6', displayName: 'Kia EV6', state: 'parked',
    });
    expect(await brand('kia')).toEqual({ brand: 'kia', connected: true, keyRejected: false, vehicleCount: 1 });
    expect((await brand('hyundai')).connected).toBe(false);
    expect(deps.providers.get('pleos-kia')).toBeDefined();
  });

  it('stores the key encrypted and never returns it', async () => {
    const { hyundai, storage } = await setup();
    const texts = [
      (await hyundai('POST', 'connect', KEY)).text,
      (await hyundai('GET', 'status')).text,
      JSON.stringify(await storage.listProviderCredentials('pleos-kia')),
    ];
    for (const text of texts) {
      for (const secret of [KEY.clientId, KEY.clientSecret, 'token-1']) expect(text).not.toContain(secret);
    }
  });

  it('refuses a wrong key and keeps the one that works', async () => {
    const { hyundai, brand, pleos } = await setup();
    await hyundai('POST', 'connect', KEY);
    pleos.keyValid = false;
    const res = await hyundai('POST', 'connect', { ...KEY, clientSecret: 'typo' });
    expect(res.status).toBe(400);
    expect(res.text).not.toContain('typo');
    pleos.keyValid = true;
    expect((await hyundai('POST', 'sync', { brand: 'kia' })).json.ok).toBe(true);
    expect((await brand('kia')).keyRejected).toBe(false);
  });

  it.each([{}, { ...KEY, brand: 'tesla' }, { ...KEY, clientId: ' ' }, { ...KEY, clientSecret: 5 }])(
    'refuses incomplete input %#',
    async (body) => {
      const { hyundai, pleos } = await setup();
      expect((await hyundai('POST', 'connect', body)).status).toBe(400);
      expect(pleos.tokens).toBe(0);
    },
  );

  it('says when the key covers no car', async () => {
    const { hyundai, pleos } = await setup();
    pleos.cars = [];
    const res = await hyundai('POST', 'connect', KEY);
    expect(res.json).toMatchObject({ ok: true, vehiclesSynced: 0 });
    expect(res.json.syncWarning).toContain('new key');
  });

  it('keeps the brands apart', async () => {
    const { hyundai, storage, deps } = await setup();
    await hyundai('POST', 'connect', KEY);
    await hyundai('POST', 'connect', { ...KEY, brand: 'hyundai' });
    expect((await storage.listVehicles()).map((v) => v.id).sort()).toEqual([`hyundai-${VIN}`, `kia-${VIN}`]);
    const loaded = await loadHyundaiProvidersFromStorage(storage, deps.encryptionKey, deps.fetchImpl);
    expect(loaded.map((p) => p.id).sort()).toEqual(['pleos-hyundai', 'pleos-kia']);
  });

  it('keeps a changed name when syncing again', async () => {
    const { hyundai, storage } = await setup();
    await hyundai('POST', 'connect', KEY);
    await storage.renameVehicle(`kia-${VIN}`, 'Blue car', START);
    await hyundai('POST', 'sync', { brand: 'kia' });
    expect((await storage.getVehicle(`kia-${VIN}`))!.displayName).toBe('Blue car');
  });

  it('is for owners only and does nothing in Demo Mode', async () => {
    const viewer = await setup({ role: 'viewer' });
    expect((await viewer.hyundai('GET', 'status')).status).toBe(403);
    const demo = await setup({ demoMode: true });
    expect((await demo.hyundai('POST', 'connect', KEY)).status).toBe(403);
    expect(demo.pleos.tokens).toBe(0);
  });

  it('needs a connection before syncing', async () => {
    const { hyundai } = await setup();
    expect((await hyundai('POST', 'sync', { brand: 'kia' })).status).toBe(400);
  });
});

describe('Hyundai, Kia and Genesis updates', () => {
  const poll = async (t: Awaited<ReturnType<typeof setup>>) =>
    pollVehicleIfDue(t.deps, (await t.storage.getVehicle(`kia-${VIN}`))!);

  it('checks about every 16 minutes and rebuilds a trip from the mileage', async () => {
    const t = await setup();
    await t.hyundai('POST', 'connect', KEY);
    for (let minute = 0; minute < 100; minute += 1) {
      if (minute === 50) {
        t.pleos.odometer = 1030;
        t.pleos.soc = 53;
      }
      await poll(t);
      t.clock.now += MIN;
    }
    expect(t.pleos.dataCalls / 5).toBeGreaterThanOrEqual(6);
    expect(t.pleos.dataCalls / 5).toBeLessThanOrEqual(7);
    const drives = await t.storage.listDrives(`kia-${VIN}`);
    expect(drives).toHaveLength(1);
    expect(drives[0]).toMatchObject({ distanceKm: 30, status: 'completed' });
    expect(drives[0]!.energyUsedKwh).toBeCloseTo(5.3, 1);
  });

  it('renews an expired token once for all requests of a check', async () => {
    const t = await setup();
    await t.hyundai('POST', 'connect', KEY);
    t.pleos.expired = 1;
    expect((await poll(t))?.polled).toBe(true);
    expect(t.pleos.tokens).toBe(2);
    t.clock.now += 20 * MIN;
    await poll(t);
    expect(t.pleos.tokens).toBe(2);
  });

  it('shows a rejected key, tells the owner, and recovers with a new key', async () => {
    const t = await setup();
    await t.hyundai('POST', 'connect', KEY);
    t.pleos.expired = 1;
    t.pleos.keyValid = false;
    const res = await t.call('POST', `/api/vehicles/kia-${VIN}/poll`);
    expect(res.status).toBe(409);
    expect(res.json.message).toContain('Kia key');
    expect((await t.brand('kia')).keyRejected).toBe(true);

    t.pleos.keyValid = true;
    await t.hyundai('POST', 'connect', KEY);
    expect((await t.brand('kia')).keyRejected).toBe(false);
    expect((await t.call('POST', `/api/vehicles/kia-${VIN}/poll`)).status).toBe(200);
  });

  it('tries a rejected key again only every few hours', async () => {
    const t = await setup();
    await t.hyundai('POST', 'connect', KEY);
    t.pleos.expired = 1;
    t.pleos.keyValid = false;
    const from = t.pleos.tokenRequests;
    for (let i = 0; i < 24 * 4; i += 1) {
      await poll(t).catch(() => undefined);
      t.clock.now += 15 * MIN;
    }
    expect(t.pleos.emptyTokens).toBe(0);
    expect(t.pleos.tokenRequests - from).toBeGreaterThanOrEqual(5);
    expect(t.pleos.tokenRequests - from).toBeLessThanOrEqual(9);

    t.pleos.keyValid = true;
    t.clock.now += 4 * 60 * MIN;
    expect((await poll(t))?.polled).toBe(true);
    expect((await t.brand('kia')).keyRejected).toBe(false);
  });

  it.each([['4290', 429], ['9999', 400]] as Array<[string, number]>)(
    'does not blame the key for error %s',
    async (code, status) => {
      const t = await setup();
      await t.hyundai('POST', 'connect', KEY);
      t.pleos.expired = 1;
      t.pleos.tokenError = [code, status];
      await expect(poll(t)).rejects.toThrow(code);
      expect((await t.brand('kia')).keyRejected).toBe(false);
    },
  );

  it("keeps another server's new token when its own renewal is refused", async () => {
    const t = await setup();
    await t.hyundai('POST', 'connect', KEY);
    t.pleos.expired = 1;
    const [other] = await loadHyundaiProvidersFromStorage(t.storage, t.deps.encryptionKey, (async (input, init) => {
      if (!String(input).endsWith('/personal-token')) return t.pleos.fetchImpl(input, init);
      await poll(t);
      return Response.json({ error: { code: '40404' } }, { status: 404 });
    }) as typeof fetch, () => t.clock.now);
    await other!.listVehicles().catch(() => undefined);
    expect((await t.brand('kia')).keyRejected).toBe(false);
  });

  it("uses the car's battery size only until the owner enters one", async () => {
    const t = await setup();
    await t.hyundai('POST', 'connect', KEY);
    await poll(t);
    const capacity = async () => (await t.storage.getVehicle(`kia-${VIN}`))!.nominalBatteryCapacityKwh;
    expect(await capacity()).toBe(76.1);
    const res = await t.call('PATCH', `/api/vehicles/kia-${VIN}`, { nominalBatteryCapacityKwh: 74 });
    expect(res.status).toBe(200);
    t.clock.now += 20 * MIN;
    await poll(t);
    expect(await capacity()).toBe(74);
  });

  it('leaves the energy of a trip empty when the battery data is older than the trip', async () => {
    const t = await setup();
    await t.hyundai('POST', 'connect', KEY);
    await poll(t);
    t.pleos.odometer = 1030;
    t.pleos.times = ['2026-12-27T11:00:00Z', '2026-12-27T12:10:00Z'];
    t.clock.now += 20 * MIN;
    await poll(t);
    expect(await t.storage.listDrives(`kia-${VIN}`)).toMatchObject([{ distanceKm: 30, energyUsedKwh: null }]);
  });

  it('does not call the key rejected when the maker has an outage', async () => {
    const t = await setup();
    await t.hyundai('POST', 'connect', KEY);
    t.pleos.down = true;
    t.clock.now += 120 * MIN;
    await expect(poll(t)).rejects.toThrow();
    expect((await t.brand('kia')).keyRejected).toBe(false);
  });
});
