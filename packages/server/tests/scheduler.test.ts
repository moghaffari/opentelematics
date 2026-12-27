import {
  CostGovernor,
  IdentityProviderRegistry,
  ProviderRegistry,
  generatePersonalAccessToken,
  signSessionToken,
  type CanonicalSnapshot,
  type ChargingState,
  type SessionPayload,
  type Vehicle,
  type VehicleOnlineState,
  type VehicleProvider,
  type VehicleStateMachine,
} from '@opentelematics/core';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { runScheduledDigest } from '../src/digests.js';
import { EventHub } from '../src/events.js';
import { ALERT_CONFIG_SETTING_KEY, pollVehicleIfDue, pollVehicleOnce } from '../src/poller.js';
import type { ServerDeps } from '../src/types.js';

const MIN = 60_000;
const START = 1_780_000_000_000;
const WEBHOOK = 'https://hooks.example.com/car';
const SECRET = 'test-session-secret-32-bytes-minimum!!';

const closers: Array<() => void> = [];
afterEach(() => {
  while (closers.length) closers.pop()!();
});

async function setup(
  overrides: Partial<ServerDeps> = {},
  { dailyRequestLimit }: { dailyRequestLimit?: number } = {},
) {
  const driver = new NodeSqliteSqlDriver(':memory:');
  closers.push(() => driver.close());
  await runMigrations(driver);
  const storage = new SqliteStorageAdapter(driver);

  const car = { online: 'online' as VehicleOnlineState, driving: false, soc: 80, odo: 1000.4, trunkOpen: false, doorOpen: false, tyreBar: 3, fail: false, charging: 'disconnected' as ChargingState };
  const clock = { now: START };
  const dataCalls: number[] = [];
  const statusCalls: number[] = [];
  const sent: Array<{ url: string; body: string }> = [];
  const network = { ok: true, webhookOk: true };

  const provider = {
    id: 'fake',
    dailyRequestLimit,
    name: 'Fake',
    listVehicles: async () => [],
    getOnlineState: async () => {
      statusCalls.push(clock.now);
      if (car.fail) throw new Error('provider down');
      return car.online;
    },
    getSnapshot: async (): Promise<CanonicalSnapshot> => {
      dataCalls.push(clock.now);
      return {
        id: crypto.randomUUID(),
        vehicleId: 'v1',
        timestamp: clock.now,
        source: 'poll',
        onlineState: 'online',
        battery: { soc: car.soc, capacityKwh: 75 },
        closures: { trunkOpen: car.trunkOpen, doorsOpen: { fl: car.doorOpen } },
        tires: { pressureBar: { fl: car.tyreBar } },
        charging: { state: car.charging, powerKw: car.charging === 'charging' ? 11 : 0, chargeLimitSoc: 80 },
        drive: { gear: car.driving ? 'D' : 'P', speedKmh: car.driving ? 50 : 0, odometerKm: car.odo },
      } as unknown as CanonicalSnapshot;
    },
  } as unknown as VehicleProvider;
  const providers = new ProviderRegistry();
  providers.register(provider);

  await storage.upsertVehicle({
    id: 'v1',
    providerId: 'fake',
    externalId: 'ext-1',
    vin: null,
    displayName: 'Test Car',
    make: 'Tesla',
    capabilities: [],
    onlineState: 'asleep',
    state: 'asleep',
    pollingEnabled: true,
    pollingProfile: 'frugal',
    createdAt: START,
    updatedAt: START,
  } as unknown as Vehicle);

  const deps: ServerDeps = {
    storage,
    providers,
    identityProviders: new IdentityProviderRegistry(),
    costGovernor: new CostGovernor(),
    encryptionKey: 'test-encryption-key-32-bytes-minimum!!',
    sessionSecret: SECRET,
    now: () => clock.now,
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input), body: String(init?.body) });
      return new Response(null, { status: network.ok && (network.webhookOk || String(input) !== WEBHOOK) ? 200 : 500 });
    }) as typeof fetch,
    ...overrides,
  };
  const tick = async () => {
    const vehicle = (await storage.getVehicle('v1'))!;
    return pollVehicleIfDue(deps, vehicle);
  };
  /** Runs the scheduler once a minute, like the Cloudflare cron. */
  const run = async (minutes: number) => {
    for (let i = 0; i < minutes; i += 1) {
      await tick();
      clock.now += MIN;
    }
  };
  /** Drives at 1 km per minute, using 0.2 % battery per km, then parks. */
  const drive = async (minutes: number) => {
    car.driving = true;
    for (let i = 0; i < minutes; i += 1) {
      car.odo += 1;
      car.soc -= 0.2;
      await run(1);
    }
    car.driving = false;
  };
  return { deps, storage, car, clock, dataCalls, statusCalls, sent, network, tick, run, drive };
}

describe.each([
  ['stateless Worker', () => ({})],
  ['long-lived Node', () => ({ stateMachines: new Map<string, VehicleStateMachine>() })],
])('pollVehicleIfDue (%s)', (_name, overrides) => {
  it('backs off for a parked car and then leaves it alone long enough to sleep', async () => {
    const t = await setup(overrides());
    await t.run(8 * 60);

    const gaps = t.dataCalls.slice(1).map((at, i) => (at - t.dataCalls[i]!) / MIN);
    expect(gaps.slice(0, 4)).toEqual([1, 2, 5, 10]);
    expect(gaps.slice(4).every((gap) => gap >= 20)).toBe(true);
    // Previously 480 on Cloudflare and 96 on Node
    expect(t.dataCalls.length).toBeLessThanOrEqual(28);
    expect(t.statusCalls.length).toBeGreaterThan(t.dataCalls.length);
  });

  it('never requests data while asleep and resumes soon after the car wakes', async () => {
    const t = await setup(overrides());
    t.car.online = 'asleep';
    await t.run(120);
    expect(t.dataCalls).toHaveLength(0);

    t.car.online = 'online';
    t.car.driving = true;
    await t.run(6);
    expect(t.dataCalls.length).toBeGreaterThan(0);
    expect((await t.storage.getVehicle('v1'))!.state).toBe('driving');
  });

  it('notices a drive that starts during the quiet window without sleeping first', async () => {
    const t = await setup(overrides());
    await t.run(30);
    t.car.driving = true;
    await t.run(21);
    expect((await t.storage.getVehicle('v1'))!.state).toBe('driving');

    const before = t.dataCalls.length;
    await t.run(10);
    expect(t.dataCalls.length - before).toBe(5); // frugal driving interval: 120 s
  });

  it.each([1, 8, 15, 30])('keeps every kilometre of a %i km drive begun while undisturbed', async (km) => {
    const t = await setup(overrides());
    t.car.online = 'online';
    await t.run(25); // now inside a quiet window
    await t.drive(km);
    await t.run(45);

    const drives = await t.storage.listDrives('v1');
    expect(drives).toHaveLength(1);
    expect(drives[0]).toMatchObject({ status: 'completed', distanceKm: km, startOdometerKm: 1000.4 });
    expect(drives[0]!.energyUsedKwh).toBeCloseTo(km * 0.2 * 0.75, 1);

    // The old parking session ended and a new one began
    const parkings = await t.storage.listParkingSessions('v1');
    expect(parkings.map((p) => p.status).sort()).toEqual(['completed', 'in_progress']);
  });

  it('marks a drive rebuilt from odometer readings, and not an observed one', async () => {
    const t = await setup(overrides());
    t.car.online = 'online';
    await t.run(25); // inside a quiet window
    await t.drive(1);
    await t.run(45);
    const [rebuilt] = await t.storage.listDrives('v1');
    expect(rebuilt).toMatchObject({ distanceKm: 1, reconstructed: true });

    const seen = await setup(overrides());
    await seen.run(3);
    await seen.drive(10);
    await seen.run(10);
    const [observed] = await seen.storage.listDrives('v1');
    expect(observed).toMatchObject({ distanceKm: 10, reconstructed: false });
  });

  it('marks a charge rebuilt from battery readings', async () => {
    const t = await setup(overrides());
    t.car.online = 'online';
    await t.run(25); // inside a quiet window
    t.car.soc += 10;
    await t.run(45);
    const [charge] = await t.storage.listChargeSessions('v1');
    expect(charge).toMatchObject({ status: 'completed', reconstructed: true });
  });

  it('keeps the full distance when the car drives off from sleep', async () => {
    const t = await setup(overrides());
    await t.run(1);
    t.car.online = 'asleep';
    await t.run(10 * 60);
    t.car.online = 'online';
    const left = t.clock.now;
    await t.drive(20);
    await t.run(10);
    const drives = await t.storage.listDrives('v1');
    expect(drives).toHaveLength(1);
    expect(drives[0]!.distanceKm).toBe(20);
    expect(Math.abs(drives[0]!.startedAt - left)).toBeLessThanOrEqual(2 * MIN);
  });

  it('keeps the full distance across a brief loss of signal', async () => {
    const t = await setup(overrides());
    await t.run(3);
    await t.drive(10);
    t.car.online = 'offline';
    await t.drive(2);
    t.car.online = 'online';
    await t.drive(10);
    await t.run(10);
    const drives = await t.storage.listDrives('v1');
    expect(drives.reduce((sum, d) => sum + d.distanceKm, 0)).toBeCloseTo(22, 5);
  });

  it('records a charge that fits inside a quiet window once', async () => {
    const t = await setup(overrides());
    t.car.soc = 50;
    await t.run(25);
    t.car.soc = 60;
    await t.run(60);
    const charges = await t.storage.listChargeSessions('v1');
    expect(charges).toHaveLength(1);
    expect(charges[0]).toMatchObject({ status: 'completed', energyAddedKwh: 7.5, startSoc: 50, endSoc: 60 });
    expect(await t.storage.listDrives('v1')).toHaveLength(0);
  });

  it('does not invent activity from battery drift or after a long unobserved gap', async () => {
    const t = await setup(overrides());
    await t.run(30);
    t.car.soc += 1;
    await t.run(60);
    t.clock.now += 7 * 60 * MIN; // scheduler was not running
    t.car.odo += 300;
    await t.run(5);
    expect(await t.storage.listDrives('v1')).toHaveLength(0);
    expect(await t.storage.listChargeSessions('v1')).toHaveLength(0);
  });

  it('does not log the VIN when a manual refresh fails', async () => {
    const vin = 'YV1TEST00' + 'X1234567';
    const { deps } = await setup();
    const provider = deps.providers.get('fake')!;
    provider.getOnlineState = async () => {
      throw new Error(`Volvo GET /vehicles/${vin}/engine failed (500)`);
    };
    const token = await signSessionToken<SessionPayload>(
      { sub: 'u1', email: 'owner@example.com', role: 'owner', mfaVerified: true },
      SECRET,
      3600,
      START,
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await createApp(deps).request('/api/vehicles/v1/poll', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const logged = log.mock.calls.flat().join(' ');
    log.mockRestore();
    expect(res.status).toBe(500);
    expect(logged).toContain('/vehicles/[VIN]/engine failed (500)');
    expect(logged + (await res.text())).not.toContain(vin);
  });

  it('tells open dashboards about scheduled snapshots and about falling asleep', async () => {
    const eventHub = new EventHub();
    const events: string[] = [];
    eventHub.subscribe((ev) => events.push(ev.type === 'state' ? `state:${ev.state}` : ev.type));
    const { car, clock, tick } = await setup({ eventHub });
    await tick();
    expect(events).toEqual(['snapshot']);
    car.online = 'asleep';
    for (let i = 0; i < 3; i += 1) {
      clock.now += MIN;
      await tick();
    }
    expect(events).toEqual(['snapshot', 'state:asleep']);
  });

  it('retries a minute after a provider error', async () => {
    const t = await setup(overrides());
    t.car.fail = true;
    await expect(t.tick()).rejects.toThrow('provider down');
    t.car.fail = false;
    expect(await t.tick()).toBeNull();
    t.clock.now += MIN;
    expect((await t.tick())?.polled).toBe(true);
  });
});

describe('alert delivery', () => {
  const configure = (storage: SqliteStorageAdapter) =>
    storage.setSetting(
      ALERT_CONFIG_SETTING_KEY,
      JSON.stringify({ webhookUrl: WEBHOOK, ntfyTopic: 'my-car' }),
      START,
    );

  it('sends once per channel, then on escalation or a daily reminder', async () => {
    const t = await setup();
    await configure(t.storage);
    t.car.soc = 15;
    await t.run(60);
    expect(t.sent.map((s) => s.url).sort()).toEqual([WEBHOOK, 'https://ntfy.sh/my-car']);
    expect(t.sent[0]!.body).toContain('Test Car');
    t.car.soc = 8; // warning -> critical
    await t.run(30);
    expect(t.sent).toHaveLength(4);
    t.clock.now += 24 * 60 * MIN;
    await t.run(1);
    expect(t.sent).toHaveLength(6);
  });

  it('reports another opened part, and the same part again after it was closed', async () => {
    const t = await setup();
    await configure(t.storage);
    t.car.trunkOpen = true;
    await t.run(25);
    expect(t.sent).toHaveLength(2);
    t.car.doorOpen = true;
    await t.run(25);
    expect(t.sent).toHaveLength(4);
    t.car.trunkOpen = false;
    t.car.doorOpen = false;
    await t.run(25);
    t.car.trunkOpen = true;
    await t.run(25);
    expect(t.sent).toHaveLength(6);
  });

  it('does not repeat a value hovering around its threshold', async () => {
    const t = await setup();
    await configure(t.storage);
    for (let i = 0; i < 8; i += 1) {
      t.car.tyreBar = i % 2 ? 2.5 : 2.49;
      await t.run(21);
    }
    expect(t.sent).toHaveLength(2);
  });

  it('retries only the channel that failed', async () => {
    const t = await setup();
    await configure(t.storage);
    t.car.soc = 15;
    t.network.webhookOk = false;
    await t.tick();
    t.network.webhookOk = true;
    await t.run(10);
    const count = (url: string) => t.sent.filter((s) => s.url === url).length;
    expect(count(WEBHOOK)).toBe(2);
    expect(count('https://ntfy.sh/my-car')).toBe(1);
  });

  it('reports a reached budget cap once a day although no snapshots are fetched', async () => {
    const t = await setup();
    await configure(t.storage);
    await t.storage.recordApiUsage({
      id: 'u1', providerId: 'fake', vehicleId: 'v1', callType: 'vehicle_data',
      count: 1, estimatedCostUsd: 999, timestamp: START - MIN,
    } as never);
    await t.run(60);
    expect(t.dataCalls).toHaveLength(0);
    expect(await t.storage.listAlerts('v1')).toHaveLength(1);
    expect(t.sent).toHaveLength(2);
    expect(t.sent[0]!.body).toContain('Polling paused');
  });

  it('retries a failed delivery on the next poll and does not break polling', async () => {
    const t = await setup();
    await configure(t.storage);
    t.car.soc = 15;
    t.network.ok = false;
    expect((await t.tick())?.polled).toBe(true);
    expect(t.sent).toHaveLength(2);

    t.network.ok = true;
    t.clock.now += MIN;
    await t.tick();
    t.clock.now += 2 * MIN;
    await t.tick();
    expect(t.sent).toHaveLength(4);
  });

  /** Charges for half an hour, then ends in the given state. */
  const charge = async (t: Awaited<ReturnType<typeof setup>>, end: ChargingState, endSoc: number) => {
    t.car.soc = endSoc - 10;
    t.car.charging = 'charging';
    await t.run(30);
    t.car.soc = endSoc;
    t.car.charging = end;
  };

  it('sends one message when a charge is complete', async () => {
    const t = await setup();
    await configure(t.storage);
    await charge(t, 'complete', 80);
    await t.run(60);
    expect(t.sent).toHaveLength(2);
    expect(t.sent[0]!.body).toContain('Battery is at 80%');
    const alerts = await t.storage.listAlerts('v1');
    expect(alerts.map((a) => a.type)).toEqual(['charge_complete']);
  });

  it('warns once when a charger keeps stopping and starting', async () => {
    const t = await setup();
    await configure(t.storage);
    for (let i = 0; i < 3; i += 1) {
      t.car.charging = 'charging';
      t.car.soc = 50 + i * 3;
      await t.run(7);
      t.car.soc += 3;
      t.car.charging = 'stopped';
      await t.run(7);
    }
    expect(t.sent).toHaveLength(2);
    expect(t.sent[0]!.body).toContain('below the 80% limit');
  });

  it('retries a charge message on the channel that failed, and only there', async () => {
    const t = await setup();
    await configure(t.storage);
    await charge(t, 'complete', 80);
    t.network.webhookOk = false;
    await t.run(7);
    t.network.webhookOk = true;
    const failedTries = t.sent.filter((s) => s.url === WEBHOOK).length;
    expect(failedTries).toBeGreaterThan(0);
    await t.run(90);
    expect(t.sent.filter((s) => s.url === WEBHOOK)).toHaveLength(failedTries + 1);
    expect(t.sent.filter((s) => s.url !== WEBHOOK)).toHaveLength(1);
  });

  it('never sends anything in Demo Mode', async () => {
    const t = await setup({ demoMode: true });
    await configure(t.storage);
    t.car.soc = 5;
    await t.run(60);
    expect(t.sent).toHaveLength(0);
  });
});

describe('runScheduledDigest', () => {
  it('sends when enabled, repeats each period, and waits an hour after a failure', async () => {
    const t = await setup();
    await t.storage.setSetting(ALERT_CONFIG_SETTING_KEY, JSON.stringify({ webhookUrl: WEBHOOK }), START);
    expect(await runScheduledDigest(t.deps)).toBe(false); // disabled

    await t.storage.setSetting('digests.config', JSON.stringify({ enabled: true, cadence: 'weekly' }), START);
    t.network.ok = false;
    expect(await runScheduledDigest(t.deps)).toBe(false);
    t.network.ok = true;
    t.clock.now += MIN;
    expect(await runScheduledDigest(t.deps)).toBe(false);
    expect(t.sent).toHaveLength(1);

    t.clock.now += 60 * MIN;
    expect(await runScheduledDigest(t.deps)).toBe(true);
    t.clock.now += 6 * 24 * 60 * MIN;
    expect(await runScheduledDigest(t.deps)).toBe(false);
    t.clock.now += 24 * 60 * MIN;
    expect(await runScheduledDigest(t.deps)).toBe(true);
    expect(t.sent).toHaveLength(3);
  });
});

describe('demo to production and owner setup', () => {
  const post = (app: ReturnType<typeof createApp>, path: string, body?: unknown) =>
    app.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
  const owner = { email: 'owner@example.com', password: 'a-strong-password' };

  it('rejects demo credentials and allows real setup once Demo Mode is off', async () => {
    const t = await setup();
    const demo = createApp({ ...t.deps, demoMode: true });
    const { token } = (await (await post(demo, '/api/auth/demo-login')).json()) as { token: string };
    const pat = await generatePersonalAccessToken();
    const patRaw = pat.rawToken;
    await t.storage.insertApiToken({
      id: 'pat-demo',
      userId: 'demo-owner',
      name: 'demo',
      tokenPrefix: pat.tokenPrefix,
      tokenHash: pat.tokenHash,
      scopes: ['read:vehicles'],
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
      createdAt: START,
    });
    const get = (app: ReturnType<typeof createApp>, bearer: string) =>
      app.request('/api/vehicles', { headers: { Authorization: `Bearer ${bearer}` } });
    expect((await get(demo, token)).status).toBe(200);
    expect((await get(demo, patRaw)).status).toBe(200);

    const prod = createApp(t.deps);
    expect((await get(prod, token)).status).toBe(401);
    expect((await get(prod, patRaw)).status).toBe(401);
    expect(await (await prod.request('/api/auth/providers')).json()).toMatchObject({ hasOwner: false });
    expect((await post(prod, '/api/auth/setup', owner)).status).toBe(201);
    expect((await post(prod, '/api/auth/setup', owner)).status).toBe(409);
  });

  it('answers 409, not 500, to the loser of a concurrent setup', async () => {
    const t = await setup();
    const app = createApp(t.deps);
    const statuses = await Promise.all(
      ['a@example.com', 'b@example.com'].map(
        async (email) => (await post(app, '/api/auth/setup', { ...owner, email })).status,
      ),
    );
    expect(statuses.sort()).toEqual([201, 409]);
  });

  it('requires SETUP_TOKEN when configured', async () => {
    const t = await setup({ setupToken: 'let-me-in' });
    const app = createApp(t.deps);
    expect(await (await app.request('/api/auth/providers')).json()).toMatchObject({
      setupTokenRequired: true,
    });
    expect((await post(app, '/api/auth/setup', owner)).status).toBe(403);
    expect((await post(app, '/api/auth/setup', { ...owner, setupToken: 'nope' })).status).toBe(403);
    expect((await post(app, '/api/auth/setup', { ...owner, setupToken: 'let-me-in' })).status).toBe(201);
  });

  it('limits direct clients by socket address', async () => {
    const t = await setup({ authRateLimit: { maxAttempts: 1 } });
    const app = createApp(t.deps);
    const login = async (ip: string, email: string) =>
      (
        await app.request(
          '/api/auth/login',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password: 'wrong-password' }),
          },
          { incoming: { socket: { remoteAddress: ip } } },
        )
      ).status;
    expect(await login('198.51.100.1', 'a@example.com')).toBe(401);
    expect(await login('198.51.100.1', 'b@example.com')).toBe(429);
    expect(await login('198.51.100.2', 'c@example.com')).toBe(401);
  });

  it('hides saved places from tokens without read:drives', async () => {
    const t = await setup();
    const app = createApp(t.deps);
    const session = await signSessionToken<SessionPayload>(
      { sub: 'u1', email: 'o@example.com', role: 'owner', authProvider: 'local', mfaVerified: true },
      SECRET,
      900,
      START,
    );
    await post(app, '/api/auth/setup', owner);
    const userId = (await t.storage.listUsers())[0]!.id;
    const call = async (scopes: string[]) => {
      const pat = await generatePersonalAccessToken();
      const raw = pat.rawToken;
      await t.storage.insertApiToken({
        id: crypto.randomUUID(),
        userId,
        name: 'x',
        tokenPrefix: pat.tokenPrefix,
        tokenHash: pat.tokenHash,
        scopes,
        lastUsedAt: null,
        expiresAt: null,
        revokedAt: null,
        createdAt: START,
      });
      return (await app.request('/api/geofences', { headers: { Authorization: `Bearer ${raw}` } })).status;
    };
    expect(await call(['read:health'])).toBe(403);
    expect(await call(['read:drives'])).toBe(200);
    expect(
      (await app.request('/api/geofences', { headers: { Authorization: `Bearer ${session}` } })).status,
    ).toBe(200);
  });
});

describe('configurable polling intervals', () => {
  async function withOwner(overrides: Partial<ServerDeps> = {}) {
    const t = await setup(overrides);
    const app = createApp(t.deps);
    const tokenFor = (role: 'owner' | 'viewer') =>
      signSessionToken<SessionPayload>(
        { sub: 'u1', email: 'o@example.com', role, authProvider: 'local', mfaVerified: true },
        SECRET,
        7 * 86_400,
        START,
      );
    const tokens = { owner: await tokenFor('owner'), viewer: await tokenFor('viewer') };
    const call = async (
      method: string,
      path: string,
      body?: unknown,
      role: 'owner' | 'viewer' = 'owner',
    ) => {
      const res = await app.request(path, {
        method,
        headers: { Authorization: `Bearer ${tokens[role]}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, body: (await res.json()) as any };
    };
    const addCar = async (id: string, pollingProfile: Vehicle['pollingProfile'] = 'frugal') => {
      const v1 = (await t.storage.getVehicle('v1'))!;
      await t.storage.upsertVehicle({ ...v1, id, externalId: id, displayName: id, pollingProfile });
    };
    return { ...t, call, addCar };
  }
  const custom = (driving: number, charging = 300, parked = 1200) => ({
    profile: 'custom',
    drivingIntervalSec: driving,
    chargingIntervalSec: charging,
    parkedCheckIntervalSec: parked,
  });
  const driving = (overview: any) =>
    Object.fromEntries(
      overview.vehicles.map((v: any) => [v.vehicleId, v.config.drivingIntervalSec]),
    );

  it('applies the default to every car except those with their own setting', async () => {
    const t = await withOwner();
    await t.addCar('v2');
    await t.addCar('legacy', 'detailed'); // chosen before defaults existed
    expect(driving((await t.call('GET', '/api/polling')).body)).toEqual({ v1: 120, v2: 120, legacy: 30 });

    await t.call('PUT', '/api/polling/vehicles/v2', custom(20));
    const changed = await t.call('PUT', '/api/polling/default', { profile: 'balanced' });
    expect(driving(changed.body)).toEqual({ v1: 60, v2: 20, legacy: 30 });

    await t.call('DELETE', '/api/polling/vehicles/v2');
    const reset = await t.call('DELETE', '/api/polling/vehicles/legacy');
    expect(driving(reset.body)).toEqual({ v1: 60, v2: 60, legacy: 60 });

    // A car may deliberately stay frugal while the default is faster
    const own = await t.call('PUT', '/api/polling/vehicles/v2', { profile: 'frugal' });
    expect(driving(own.body)).toEqual({ v1: 60, v2: 120, legacy: 60 });
  });

  it('polls at the custom interval, starting right away', async () => {
    const t = await withOwner({ runtime: 'node' });
    t.car.driving = true;
    await t.tick(); // frugal: next check would be in 2 minutes
    await t.call('PUT', '/api/polling/vehicles/v1', custom(20));
    t.dataCalls.length = 0;
    for (let i = 0; i < 12; i += 1) {
      t.clock.now += 10_000;
      await t.tick();
    }
    const gaps = t.dataCalls.slice(1).map((at, i) => (at - t.dataCalls[i]!) / 1000);
    expect(t.dataCalls[0]).toBe(START + 10_000);
    expect(gaps).toEqual([20, 20, 20, 20, 20]);
  });

  it('uses the custom parked interval and shortens a wait already in progress', async () => {
    const t = await withOwner();
    await t.call('PUT', '/api/polling/default', custom(120, 300, 7200));
    await t.run(60);
    const before = t.dataCalls.length;
    await t.call('PUT', '/api/polling/default', custom(120, 300, 900));
    await t.run(47);
    expect(t.dataCalls.length - before).toBe(3);
  });

  it('enforces safe limits per runtime and owner access', async () => {
    const node = await withOwner({ runtime: 'node' });
    const cf = await withOwner({ runtime: 'cloudflare' });
    const put = (t: typeof node, body: unknown) => t.call('PUT', '/api/polling/default', body);
    expect((await put(node, custom(10))).status).toBe(200);
    expect((await put(cf, custom(30))).status).toBe(400);
    expect((await put(cf, custom(60))).status).toBe(200);
    for (const bad of [custom(5), custom(12.5), custom(60, 300, 600), { profile: 'turbo' }, { profile: 'custom' }, null]) {
      expect((await put(node, bad)).status).toBe(400);
    }
    expect((await node.call('PUT', '/api/polling/vehicles/nope', custom(60))).status).toBe(404);
    expect((await node.call('PUT', '/api/polling/default', custom(60), 'viewer')).status).toBe(403);
    expect((await node.call('GET', '/api/polling', undefined, 'viewer')).status).toBe(403);

    // A preset faster than Cloudflare allows is shown and priced at its real rate
    const detailed = (await cf.call('GET', '/api/polling')).body.presets.find(
      (p: any) => p.choice.profile === 'detailed',
    );
    expect(detailed.config.drivingIntervalSec).toBe(60);
  });

  it('estimates cost without saving, and excludes calls the app never makes', async () => {
    const t = await withOwner({ runtime: 'node' });
    const fast = await t.call('POST', '/api/polling/estimate', custom(10));
    const slow = await t.call('POST', '/api/polling/estimate', custom(120));
    expect(fast.body.estimate.estimatedMonthlyCostUsd).toBeGreaterThan(
      slow.body.estimate.estimatedMonthlyCostUsd,
    );
    expect(slow.body.estimate).toMatchObject({ estimatedWakes: 0, estimatedCommands: 0 });
    expect((await t.call('GET', '/api/polling')).body.default.choice).toEqual({ profile: 'frugal' });
  });
});

describe('a maker with a daily request limit', () => {
  const DAY_MIN = 24 * 60;
  const limited = () => setup({}, { dailyRequestLimit: 50 });

  it('spreads the checks over the day and keeps some requests in reserve', async () => {
    const t = await limited();
    await t.run(DAY_MIN);
    expect(t.dataCalls.length).toBeGreaterThanOrEqual(38);
    expect(t.dataCalls.length).toBeLessThanOrEqual(40);
    const gaps = t.dataCalls.slice(1).map((at, i) => (at - t.dataCalls[i]!) / MIN);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(35);
  });

  it('shares the limit between the cars on the account', async () => {
    const t = await limited();
    const car = (await t.storage.getVehicle('v1'))!;
    await t.storage.upsertVehicle({ ...car, id: 'v2', externalId: 'ext-2', displayName: 'Second' });
    await t.run(DAY_MIN);
    expect(t.dataCalls.length).toBeLessThanOrEqual(20);
  });

  it('checks no faster while charging or after an error', async () => {
    const t = await limited();
    t.car.driving = true;
    await t.run(180);
    expect(t.dataCalls.length).toBeLessThanOrEqual(6);

    const calls = t.statusCalls.length;
    t.car.fail = true;
    for (let i = 0; i < 180; i += 1) {
      await t.tick().catch(() => null);
      t.clock.now += MIN;
    }
    expect(t.statusCalls.length - calls).toBeLessThanOrEqual(6);
  });

  it('allows a few manual updates a day, and a refused one does not delay the next check', async () => {
    const t = await limited();
    await t.tick();
    const update = async () =>
      pollVehicleOnce(t.deps, (await t.storage.getVehicle('v1'))!, { source: 'manual' });
    for (let i = 0; i < 5; i += 1) expect((await update()).polled).toBe(true);
    t.clock.now += 30 * MIN;
    const refused = await update();
    expect(refused).toMatchObject({ polled: false, skipped: true });
    expect(refused.reason).toContain('50');
    expect(t.dataCalls).toHaveLength(6);
    await t.run(8);
    expect(t.dataCalls).toHaveLength(7);
  });
});
