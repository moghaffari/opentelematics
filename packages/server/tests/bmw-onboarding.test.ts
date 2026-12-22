import {
  CostGovernor,
  IdentityProviderRegistry,
  ProviderRegistry,
  generateTotpCode,
} from '@opentelematics/core';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  createBmwAccessTokenResolver,
  loadBmwCredential,
  loadBmwProviderFromStorage,
  storeBmwSignIn,
} from '../src/bmw-loader.js';
import { getChargeImportProgress, importChargeHistory } from '../src/charge-history.js';
import { pollVehicleIfDue } from '../src/poller.js';
import type { ServerDeps } from '../src/types.js';

const START = Date.UTC(2026, 11, 22, 12);
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const VIN = 'WBY00000000000001';
const CLIENT_ID = '11111111-2222-4333-8444-555555555555';
const KEY = 'test-encryption-key-32-bytes-minimum!!';

const drivers: NodeSqliteSqlDriver[] = [];
afterEach(() => {
  while (drivers.length > 0) drivers.pop()!.close();
});

const json = (body: unknown, status = 200) => Response.json(body, { status });

/** Just enough of BMW: sign-in, one car and its data. */
function fakeBmw() {
  const bmw = {
    approved: false,
    tokenError: null as string | null,
    refreshes: 0,
    apiCalls: 0,
    odometer: 1000,
    soc: 60,
    history: [] as Array<Record<string, unknown>>,
    historyCalls: [] as URL[],
    historyError: false,
    /** BMW refuses a start date before this. */
    historyMaxDays: 60,
    now: () => START,
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/oauth/device/code')) {
        return json({
          user_code: 'ABCD1234',
          device_code: 'secret-device-code',
          interval: 5,
          verification_uri: 'https://customer.bmwgroup.com/oneid/link',
          expires_in: 300,
        });
      }
      if (url.endsWith('/oauth/token')) {
        const form = new URLSearchParams(String(init?.body));
        if (bmw.tokenError) return json({ error: bmw.tokenError }, 400);
        if (form.get('grant_type') === 'refresh_token') {
          bmw.refreshes += 1;
          // As BMW does: each refresh replaces the old refresh token
          if (form.get('refresh_token') !== `refresh-${bmw.refreshes - 1}`) return json({ error: 'invalid_grant' }, 400);
          await new Promise((r) => setTimeout(r, 20));
        } else if (!bmw.approved) {
          return json({ error: 'authorization_pending' }, 403);
        }
        return json({
          access_token: `access-${bmw.refreshes}`,
          refresh_token: `refresh-${bmw.refreshes}`,
          expires_in: 3600,
          scope: 'authenticate_user openid cardata:api:read',
        });
      }
      bmw.apiCalls += 1;
      if (url.endsWith('/mappings')) return json([{ vin: VIN, mappingType: 'PRIMARY' }]);
      if (url.endsWith('/basicData')) return json({ brand: 'BMW', modelName: 'i4', hvsMaxEnergyAbsolute: '80' });
      if (url.includes('/chargingHistory?')) {
        const query = new URL(url);
        bmw.historyCalls.push(query);
        if (bmw.historyError) return json({ exveErrorId: 'CU-500' }, 500);
        const [from, to] = ['from', 'to'].map((k) => Date.parse(query.searchParams.get(k)!) / 1000) as [number, number];
        if (from * 1000 < bmw.now() - bmw.historyMaxDays * DAY) {
          return json({ exveErrorId: 'CU-401', exveErrorMsg: 'Parameter invalid' }, 400);
        }
        return json({
          data: bmw.history.filter((s) => Number(s.startTime) >= from && Number(s.startTime) < to),
        });
      }
      if (url.endsWith('/containers')) {
        return init?.method === 'POST' ? json({ containerId: 'CONTAINER1' }, 201) : json({ containers: [] });
      }
      const entry = (value: number, unit: string) => ({ value: String(value), unit, timestamp: '2026-12-22T11:00:00.000Z' });
      return json({
        telematicData: {
          'vehicle.drivetrain.batteryManagement.header': entry(bmw.soc, 'percent'),
          'vehicle.vehicle.travelledDistance': entry(bmw.odometer, 'km'),
        },
      });
    }) as typeof fetch,
  };
  return bmw;
}

async function setup(options: { demoMode?: boolean } = {}) {
  const driver = new NodeSqliteSqlDriver(':memory:');
  drivers.push(driver);
  await runMigrations(driver);
  const storage = new SqliteStorageAdapter(driver);
  const clock = { now: START };
  const bmw = fakeBmw();
  bmw.now = () => clock.now;
  const deps: ServerDeps = {
    storage,
    providers: new ProviderRegistry(),
    identityProviders: new IdentityProviderRegistry(),
    costGovernor: new CostGovernor(),
    encryptionKey: KEY,
    sessionSecret: 'test-session-secret-32-bytes-minimum!!',
    runtime: 'test',
    now: () => clock.now,
    fetchImpl: bmw.fetchImpl,
    ...options,
  };
  const app = createApp(deps);
  let token = '';
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  if (!options.demoMode) {
    token = (await call('POST', '/api/auth/setup', { email: 'o@example.com', password: 'correct-horse' })).body.token;
    const { secret } = (await call('POST', '/api/auth/mfa/enroll', {})).body;
    const code = await generateTotpCode(secret, clock.now);
    token = (await call('POST', '/api/auth/mfa/verify', { code })).body.token;
  }
  const bmwCall = (path: string, body: unknown = {}) => call('POST', `/api/onboarding/bmw/${path}`, body);
  const connect = async () => {
    await bmwCall('device/start', { clientId: CLIENT_ID });
    bmw.approved = true;
    clock.now += 6_000;
    return bmwCall('device/poll');
  };
  const status = async () => (await call('GET', '/api/onboarding/bmw/status')).body;
  return { deps, storage, clock, bmw, call, bmwCall, connect, status };
}

describe('connecting a BMW account', () => {
  it('shows a code, waits for approval, then adds the car', async () => {
    const t = await setup();
    expect(await t.status()).toMatchObject({ connected: false, dailyRequestLimit: 50 });

    const start = await t.bmwCall('device/start', { clientId: CLIENT_ID });
    expect(start.status).toBe(200);
    expect(start.body).toEqual({
      userCode: 'ABCD1234',
      verificationUrl: 'https://customer.bmwgroup.com/oneid/link?user_code=ABCD1234',
      intervalSec: 5,
      expiresAt: START + 300_000,
    });

    t.clock.now += 6_000;
    expect((await t.bmwCall('device/poll')).body).toMatchObject({ status: 'pending' });
    t.bmw.approved = true;
    // Asking faster than BMW allows is answered here, without bothering BMW
    expect((await t.bmwCall('device/poll')).body).toMatchObject({ status: 'pending' });
    t.clock.now += 6_000;
    expect((await t.bmwCall('device/poll')).body).toMatchObject({ status: 'connected', vehiclesSynced: 1 });

    const car = await t.storage.getVehicle(`bmw-${VIN}`);
    expect(car).toMatchObject({ providerId: 'bmw-cardata', displayName: 'BMW i4', nominalBatteryCapacityKwh: 80 });
    expect(await t.status()).toMatchObject({
      connected: true,
      signInExpired: false,
      signInBefore: t.clock.now + 14 * DAY,
    });
    expect((await t.bmwCall('device/poll')).status).toBe(400);
  });

  it('keeps tokens and the device code encrypted', async () => {
    const t = await setup();
    await t.bmwCall('device/start', { clientId: CLIENT_ID });
    expect((await t.storage.getSetting('bmw.device_flow'))?.valueJson).not.toContain('secret-device-code');
    await t.connect();
    const [credential] = await t.storage.listProviderCredentials('bmw-cardata');
    expect(credential?.encryptedData).not.toContain('access-0');
  });

  it('rejects bad client IDs, and reports refusal and expiry', async () => {
    const t = await setup();
    expect((await t.bmwCall('device/start', { clientId: 'nope' })).status).toBe(400);

    await t.bmwCall('device/start', { clientId: CLIENT_ID });
    t.bmw.tokenError = 'access_denied';
    t.clock.now += 6_000;
    expect((await t.bmwCall('device/poll')).body).toMatchObject({ error: 'BMW_SIGN_IN_FAILED' });

    t.bmw.tokenError = null;
    await t.bmwCall('device/start', { clientId: CLIENT_ID });
    t.clock.now += 301_000;
    expect((await t.bmwCall('device/poll')).body).toMatchObject({ error: 'BMW_CODE_EXPIRED' });
  });

  it('limits how often Sync can spend requests', async () => {
    const t = await setup();
    await t.connect();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await t.bmwCall('sync')).status);
    expect(statuses.slice(0, 5).every((s) => s === 200)).toBe(true);
    expect(statuses[5]).toBe(429);
  });
});

describe('BMW sign-in renewal', () => {
  const resolver = (t: Awaited<ReturnType<typeof setup>>) =>
    createBmwAccessTokenResolver(t.storage, KEY, t.bmw.fetchImpl, () => t.clock.now);

  it('renews once when two processes need it together', async () => {
    const t = await setup();
    await t.connect();
    t.clock.now += 2 * HOUR;
    // Two resolvers stand for two Worker instances, which share only the database
    expect(await Promise.all([resolver(t)(), resolver(t)()])).toEqual(['access-1', 'access-1']);
    expect(t.bmw.refreshes).toBe(1);
  });

  it('stops asking once BMW has ended the sign-in, and says so', async () => {
    const t = await setup();
    await t.connect();
    t.clock.now += 2 * HOUR;
    t.bmw.tokenError = 'invalid_grant';
    await expect(resolver(t)()).rejects.toThrow('sign in again');
    t.bmw.tokenError = null;
    t.clock.now += HOUR;
    await expect(resolver(t)()).rejects.toThrow('sign in again');
    expect(t.bmw.refreshes).toBe(0);
    expect(await t.status()).toMatchObject({ connected: true, signInExpired: true });
    const update = await t.call('POST', `/api/vehicles/bmw-${VIN}/poll`, {});
    expect(update).toMatchObject({ status: 409, body: { message: expect.stringContaining('sign in again') } });

    expect((await t.connect()).body.status).toBe('connected');
    expect(await t.status()).toMatchObject({ signInExpired: false });
  });

  it('keeps the sign-in after a passing problem', async () => {
    const t = await setup();
    await t.connect();
    t.clock.now += 2 * HOUR;
    t.bmw.tokenError = 'server_error';
    await expect(resolver(t)()).rejects.toThrow();
    t.bmw.tokenError = null;
    t.clock.now += HOUR;
    expect(await resolver(t)()).toBe('access-1');
  });
});

describe('updating a BMW', () => {
  it('stays within the daily limit and rebuilds a drive from the odometer', async () => {
    const t = await setup();
    await t.connect();
    const provider = (await loadBmwProviderFromStorage(t.storage, KEY, t.bmw.fetchImpl, () => t.clock.now))!;
    t.deps.providers.unregister(provider.id);
    t.deps.providers.register(provider);

    // From one 00:00 UTC to the next
    t.clock.now = START + 12 * HOUR;
    t.bmw.apiCalls = 0;
    for (let minute = 0; minute < 24 * 60; minute += 1) {
      if (minute === 600) {
        t.bmw.odometer += 25;
        t.bmw.soc -= 5;
      }
      await pollVehicleIfDue(t.deps, (await t.storage.getVehicle(`bmw-${VIN}`))!);
      t.clock.now += 60_000;
    }
    expect(t.bmw.apiCalls - t.bmw.historyCalls.length).toBeLessThanOrEqual(40);
    // Reading past charges comes out of the reserve
    expect(t.bmw.historyCalls.length).toBeLessThanOrEqual(4);
    expect(await t.storage.listDrives(`bmw-${VIN}`)).toMatchObject([
      { distanceKm: 25, reconstructed: true, energyUsedKwh: 4 },
    ]);
  });

  it('refuses request 51 without sending it, until the next UTC day', async () => {
    const t = await setup();
    await t.connect();
    const provider = (await loadBmwProviderFromStorage(t.storage, KEY, t.bmw.fetchImpl, () => t.clock.now))!;
    const ref = { id: 'x', providerId: provider.id, externalId: VIN, vin: VIN };
    const used = t.bmw.apiCalls;
    for (let i = used; i < 50; i += 1) await provider.getSnapshot(ref);
    await expect(provider.getSnapshot(ref)).rejects.toThrow('50');
    expect(t.bmw.apiCalls).toBe(50);
    t.clock.now = Date.UTC(2026, 11, 23, 0, 1);
    await provider.getSnapshot(ref);
  });

  it('shows the fixed pace in the polling settings', async () => {
    const t = await setup();
    await t.connect();
    const { body } = await t.call('GET', '/api/polling');
    expect(body.vehicles[0]).toMatchObject({ dailyRequestLimit: 50 });
    expect(body.vehicles[0].config.parkedCheckIntervalSec).toBeGreaterThan(2000);
  });
});

it('remembers the container for later checks', async () => {
  const t = await setup();
  await t.connect();
  expect((await loadBmwCredential(t.storage, KEY))?.payload.containerId).toBe('CONTAINER1');
});

describe('importing BMW charging history', () => {
  const ID = `bmw-${VIN}`;
  const MIN = 60_000;
  const session = (startMs: number, endMs: number, more: Record<string, unknown> = {}) => ({
    startTime: startMs / 1000,
    endTime: endMs / 1000,
    totalChargingDurationSec: (endMs - startMs) / 1000,
    displayedStartSoc: 50,
    displayedSoc: 70,
    energyConsumedFromPowerGridKwh: 18,
    ...more,
  });

  async function connected() {
    const t = await setup();
    await t.connect();
    const provider = (await loadBmwProviderFromStorage(t.storage, KEY, t.bmw.fetchImpl, () => t.clock.now))!;
    t.deps.providers.unregister(provider.id);
    t.deps.providers.register(provider);
    const run = async (minutes: number, step = 10) => {
      for (let i = 0; i < minutes; i += step) {
        t.clock.now += step * MIN;
        await pollVehicleIfDue(t.deps, (await t.storage.getVehicle(ID))!);
      }
    };
    const charges = () => t.storage.listChargeSessions(ID);
    return { ...t, run, charges };
  }
  const tariff = (t: Awaited<ReturnType<typeof connected>>, touSchedule: any = null) =>
    t.storage.upsertTariff({
      id: 'home', name: 'Home', costPerKwh: 0.3, currency: 'EUR', geofenceId: null, touSchedule,
      createdAt: START, updatedAt: START,
    } as any);

  it('adds past charges with real times, and a cost from the grid energy', async () => {
    const t = await connected();
    await tariff(t);
    const start = START - 5 * DAY;
    t.bmw.history = [session(start, start + 2 * HOUR)];
    await t.run(60);
    expect(await t.charges()).toMatchObject([
      {
        startedAt: start, endedAt: start + 2 * HOUR, durationSec: 7200, reconstructed: false, status: 'completed',
        startSoc: 50, endSoc: 70, energyAddedKwh: 16, energyUsedKwh: 18, avgPowerKw: 9, cost: 5.4, currency: 'EUR',
      },
    ]);
    await t.run(3 * 24 * 60);
    expect(await t.charges()).toHaveLength(1);
  });

  it('reads back as far as BMW allows, then once a day', async () => {
    const t = await connected();
    const old = START - 55 * DAY;
    t.bmw.history = [session(old, old + HOUR), session(START - 70 * DAY, START - 70 * DAY + HOUR)];
    await t.run(24 * 60);
    expect((await t.charges()).map((c) => c.startedAt)).toEqual([old]);
    const progress = await getChargeImportProgress(t.deps, (await t.storage.getVehicle(ID))!);
    expect(progress).toMatchObject({ complete: true, lastError: null });
    expect(START - progress.importedBackTo!).toBeGreaterThan(57 * DAY);
    const calls = t.bmw.historyCalls.length;
    await t.run(4 * 24 * 60);
    expect(t.bmw.historyCalls.length - calls).toBeLessThanOrEqual(5);
    expect(t.bmw.historyCalls.length - calls).toBeGreaterThanOrEqual(3);
  });

  it('stops looking further back when BMW keeps less than expected', async () => {
    const t = await connected();
    t.bmw.historyMaxDays = 31;
    t.bmw.history = [session(START - 5 * DAY, START - 5 * DAY + HOUR)];
    await t.run(24 * 60);
    const progress = await getChargeImportProgress(t.deps, (await t.storage.getVehicle(ID))!);
    expect(progress).toMatchObject({ complete: true, lastError: null });
    expect(START - progress.importedBackTo!).toBeLessThan(31 * DAY);
    expect(await t.charges()).toHaveLength(1);
  });

  it('continues an import that stopped at the refused start date', async () => {
    const t = await connected();
    const old = START - 45 * DAY;
    t.bmw.history = [session(old, old + HOUR)];
    // As saved by the version that always asked for 30 more days
    await t.storage.setSetting(`charge_history.${ID}`, JSON.stringify({
      recentAt: START, pastFrom: START - 30 * DAY, pastUntil: START - 365 * DAY, lastError: 'Parameter invalid',
    }), START);
    expect((await t.bmwCall('import-charges')).body).toMatchObject({ found: 1, stored: 1 });
    expect((await t.status()).chargeImports[0]).toMatchObject({ complete: true, lastError: null });
  });

  it('catches up after a long break', async () => {
    const t = await connected();
    await t.run(24 * 60);
    t.clock.now += 80 * DAY;
    const car = (await t.storage.getVehicle(ID))!;
    const during = t.clock.now - 50 * DAY;
    t.bmw.history = [session(during, during + HOUR)];
    // BMW ends the sign-in during such a break
    await storeBmwSignIn(t.storage, KEY, CLIENT_ID, {
      access_token: 'access-0', refresh_token: 'refresh-0', expires_in: 3600,
    } as any, t.clock.now);
    for (let i = 0; i < 3; i += 1) {
      const result = await importChargeHistory(t.deps, car, { includeLocation: true, onRequest: true });
      expect(result.status).toBe('done');
      t.clock.now += 2 * MIN;
    }
    expect(await t.charges()).toHaveLength(1);
  });

  it('works through a busy month without losing charges', async () => {
    const t = await connected();
    t.bmw.history = Array.from({ length: 40 }, (_, i) =>
      session(START - (i + 1) * 12 * HOUR, START - (i + 1) * 12 * HOUR + HOUR),
    );
    await t.run(5 * 24 * 60);
    expect(await t.charges()).toHaveLength(40);
  });

  it('corrects the approximate session and keeps what the owner entered', async () => {
    const t = await connected();
    await tariff(t);
    await t.run(60);
    t.bmw.soc += 20;
    await t.run(60);
    const [approximate] = await t.charges();
    expect(approximate).toMatchObject({ reconstructed: true, cost: 4.8 });
    await t.storage.updateChargeSession(approximate!.id, { tag: 'business', invoiceNumber: 'A1' });

    const start = approximate!.startedAt + 5 * MIN;
    t.bmw.history = [session(start, start + 20 * MIN)];
    await t.run(26 * 60);
    expect(await t.charges()).toMatchObject([
      {
        id: approximate!.id, startedAt: start, durationSec: 1200, reconstructed: false,
        cost: 5.4, tag: 'business', invoiceNumber: 'A1', notes: null,
      },
    ]);
  });

  it('keeps a cost the owner entered by hand', async () => {
    const t = await connected();
    await tariff(t);
    await t.run(60);
    t.bmw.soc += 20;
    await t.run(60);
    const [approximate] = await t.charges();
    await t.storage.updateChargeSession(approximate!.id, { cost: 12.5 });
    t.bmw.history = [session(approximate!.startedAt, approximate!.startedAt + 20 * MIN)];
    await t.run(26 * 60);
    expect(await t.charges()).toMatchObject([{ reconstructed: false, cost: 12.5 }]);
  });

  it('turns several approximate sessions of one plug-in into one', async () => {
    const t = await connected();
    await t.run(60);
    const start = t.clock.now;
    for (let i = 0; i < 2; i += 1) {
      t.bmw.soc += 10;
      await t.run(120);
    }
    expect(await t.charges()).toHaveLength(2);
    t.bmw.history = [session(start, t.clock.now)];
    await t.run(26 * 60);
    expect(await t.charges()).toMatchObject([{ startedAt: start, reconstructed: false }]);
  });

  it('prices by when the car really charged, not by how long it was plugged in', async () => {
    const t = await connected();
    const night = Date.UTC(2026, 11, 20, 1);
    await tariff(t, [{ startHour: 0, endHour: 6, costPerKwh: 0.1 }]);
    t.bmw.history = [
      session(night - 10 * HOUR, night + 7 * HOUR, {
        totalChargingDurationSec: 7200,
        chargingBlocks: [{ startTime: night / 1000, endTime: night / 1000 + 7200, averagePowerGridKw: 9 }],
      }),
    ];
    await t.run(60);
    expect(await t.charges()).toMatchObject([{ cost: 1.8, durationSec: 7200, avgPowerKw: 9, chargerType: 'ac' }]);
  });

  it('leaves out charges still running, and places while location logging is paused', async () => {
    const t = await connected();
    await t.storage.setSetting('privacy.config', JSON.stringify({ pauseLocationLogging: true }));
    const chargingLocation = { formattedAddress: 'Teststr. 1', municipality: 'X', streetAddress: 'Y', mapMatchedLatitude: 48.1, mapMatchedLongitude: 11.5 };
    t.bmw.history = [
      session(START - 3 * HOUR, START - 2 * HOUR, { chargingLocation }),
      session(START - HOUR, START, { endTime: undefined }),
    ];
    await t.run(60);
    const charges = await t.charges();
    expect(charges).toMatchObject([{ latitude: null, longitude: null, address: null }]);
  });

  it('keeps updating the car when the history fails', async () => {
    const t = await connected();
    t.bmw.historyError = true;
    await t.run(60);
    expect((await t.storage.getVehicle(ID))?.odometerKm).toBe(1000);
    t.bmw.historyError = false;
    t.bmw.history = [session(START - DAY, START - DAY + HOUR)];
    await t.run(120);
    expect(await t.charges()).toHaveLength(1);
  });

  it('shows how far back charges have been read, and the last error', async () => {
    const t = await connected();
    const progress = async () => (await t.status()).chargeImports;
    expect(await progress()).toEqual([
      { vehicleId: ID, name: 'BMW i4', importedBackTo: null, complete: false, lastRunAt: null, lastFound: null, lastError: null },
    ]);

    t.bmw.historyError = true;
    await t.run(60);
    expect((await progress())[0]).toMatchObject({ importedBackTo: null, lastError: expect.stringContaining('CU-500') });
    expect((await progress())[0].lastError).not.toContain(VIN);

    t.bmw.historyError = false;
    t.bmw.history = [session(START - DAY, START - DAY + HOUR)];
    await t.run(40);
    const [now] = await progress();
    expect(now).toMatchObject({ complete: false, lastFound: 1, lastError: null });
    expect(START - now.importedBackTo).toBeGreaterThan(29 * DAY);

    await t.run(5 * 24 * 60, 30);
    // Read directly, because the login has ended by now
    expect(await getChargeImportProgress(t.deps, (await t.storage.getVehicle(ID))!)).toMatchObject({
      complete: true,
      lastError: null,
    });
  });

  it('imports the next period on request, up to the daily limit', async () => {
    const t = await connected();
    t.bmw.history = [session(START - DAY, START - DAY + HOUR), session(START - 40 * DAY, START - 40 * DAY + HOUR)];
    const first = await t.bmwCall('import-charges');
    expect(first).toMatchObject({ status: 200, body: { ok: true, found: 1, stored: 1 } });
    expect(await t.charges()).toHaveLength(1);

    // A double click must not read and store the same period twice
    expect((await t.bmwCall('import-charges')).status).toBe(429);
    expect(t.bmw.historyCalls).toHaveLength(1);

    t.clock.now += 2 * MIN;
    expect((await t.bmwCall('import-charges')).body).toMatchObject({ found: 1, stored: 1 });
    for (let i = 0; i < 2; i += 1) {
      t.clock.now += 2 * MIN;
      expect((await t.bmwCall('import-charges')).status).toBe(200);
    }
    t.clock.now += 2 * MIN;
    const limited = await t.bmwCall('import-charges');
    expect(limited).toMatchObject({ status: 429, body: { error: 'RATE_LIMITED' } });
    expect(limited.body.retryAt).toBeGreaterThan(t.clock.now + 23 * HOUR);
    expect(t.bmw.historyCalls).toHaveLength(4);
  });

  it('checks for new charges on request once the past is complete', async () => {
    const t = await connected();
    await t.run(5 * 24 * 60, 30);
    const car = (await t.storage.getVehicle(ID))!;
    expect((await getChargeImportProgress(t.deps, car)).complete).toBe(true);
    const start = t.clock.now - 2 * HOUR;
    t.bmw.history = [session(start, start + HOUR)];
    t.clock.now += 2 * MIN;
    expect(await importChargeHistory(t.deps, car, { includeLocation: true })).toEqual({ status: 'nothing_due' });
    expect(await importChargeHistory(t.deps, car, { includeLocation: true, onRequest: true })).toEqual({
      status: 'done', found: 1, stored: 1,
    });
  });

  it('says why an import on request failed', async () => {
    const t = await connected();
    t.bmw.historyError = true;
    const res = await t.bmwCall('import-charges');
    expect(res).toMatchObject({ status: 400, body: { error: 'BMW_IMPORT_FAILED', message: expect.stringContaining('CU-500') } });
  });

  it('needs a connected account to import', async () => {
    expect((await (await setup()).bmwCall('import-charges')).body.error).toBe('BMW_NOT_CONNECTED');
  });
});
