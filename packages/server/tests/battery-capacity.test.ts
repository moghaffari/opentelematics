import {
  CostGovernor,
  IdentityProviderRegistry,
  ProviderRegistry,
  type Drive,
  type Vehicle,
} from '@opentelematics/core';
import { SimulatorProvider } from '@opentelematics/provider-simulator';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { getOrCreateStateMachine } from '../src/poller.js';

const T0 = 1_750_000_000_000;
const HOUR = 3_600_000;
const drivers: NodeSqliteSqlDriver[] = [];

afterEach(() => {
  while (drivers.length > 0) drivers.pop()!.close();
});

const TESLA: Vehicle = {
  id: 'tesla-1',
  providerId: 'tesla-fleet',
  externalId: 'tesla-1',
  vin: null,
  displayName: 'Test Tesla',
  make: 'Tesla',
  model: 'Model Y',
  year: null,
  trim: null,
  color: null,
  capabilities: ['battery'],
  onlineState: 'asleep',
  state: 'asleep',
  odometerKm: null,
  nominalBatteryCapacityKwh: null,
  lastSeenAt: null,
  pollingProfile: 'frugal',
  pollingEnabled: true,
  createdAt: T0,
  updatedAt: T0,
};

function drive(id: string, patch: Partial<Drive> = {}): Drive {
  return {
    id,
    vehicleId: TESLA.id,
    startedAt: T0,
    endedAt: T0 + HOUR,
    status: 'completed',
    distanceKm: 100,
    durationSec: 3600,
    startSoc: 80,
    endSoc: 60,
    energyUsedKwh: null,
    efficiencyWhPerKm: null,
    tag: 'business',
    notes: 'Client visit',
    createdAt: T0,
    updatedAt: T0,
    ...patch,
  };
}

async function setup() {
  const driver = new NodeSqliteSqlDriver(':memory:');
  drivers.push(driver);
  await runMigrations(driver);
  const storage = new SqliteStorageAdapter(driver);
  const providers = new ProviderRegistry();
  const simulator = new SimulatorProvider({ initialNowMs: T0 });
  providers.register(simulator);
  const app = createApp({
    storage,
    providers,
    identityProviders: new IdentityProviderRegistry(),
    costGovernor: new CostGovernor(),
    encryptionKey: 'test-encryption-key-32-bytes-minimum!!',
    sessionSecret: 'test-session-secret-32-bytes-minimum!!',
    demoMode: true,
    simulator,
    runtime: 'test',
  });
  const login = await app.request('/api/auth/demo-login', { method: 'POST' });
  const { token } = (await login.json()) as { token: string };
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  await app.request('/api/vehicles', { headers });
  await storage.upsertVehicle(TESLA);
  const save = (nominalBatteryCapacityKwh: unknown, id = TESLA.id) =>
    app.request(`/api/vehicles/${id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ nominalBatteryCapacityKwh }),
    });
  return { storage, save };
}

describe('battery capacity entered by the owner', () => {
  it('is saved and fills in trips that have no energy', async () => {
    const { storage, save } = await setup();
    await storage.upsertDrive(drive('a'));

    const res = await save(76);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { vehicle: Vehicle };
    expect(body.vehicle.nominalBatteryCapacityKwh).toBe(76);
    expect((await storage.getVehicle(TESLA.id))?.nominalBatteryCapacityKwh).toBe(76);
    expect(await storage.getDrive('a')).toMatchObject({
      energyUsedKwh: 15.2,
      efficiencyWhPerKm: 152,
      tag: 'business',
      notes: 'Client visit',
    });
  });

  it('gives a 75 kWh car plausible values for long and short past trips', async () => {
    const { storage, save } = await setup();
    await storage.upsertDrive(drive('long', { distanceKm: 192, startSoc: 99, endSoc: 30 }));
    await storage.upsertDrive(drive('short', { distanceKm: 20.31, startSoc: 91, endSoc: 86 }));
    await save(75);
    expect(await storage.getDrive('long')).toMatchObject({ energyUsedKwh: 51.75, efficiencyWhPerKm: 269.5 });
    expect(await storage.getDrive('short')).toMatchObject({ energyUsedKwh: 3.75, efficiencyWhPerKm: 184.6 });
  });

  it('recalculates its own values when changed or removed, but keeps imported ones', async () => {
    const { storage, save } = await setup();
    await storage.upsertDrive(drive('a'));
    await storage.upsertDrive(drive('imported', { energyUsedKwh: 17.3, efficiencyWhPerKm: 173 }));

    await save(76);
    await save(70);
    expect(await storage.getDrive('a')).toMatchObject({ energyUsedKwh: 14, efficiencyWhPerKm: 140 });

    expect((await save(null)).status).toBe(200);
    expect((await storage.getVehicle(TESLA.id))?.nominalBatteryCapacityKwh).toBeNull();
    expect(await storage.getDrive('a')).toMatchObject({ energyUsedKwh: null, efficiencyWhPerKm: null });
    expect(await storage.getDrive('imported')).toMatchObject({ energyUsedKwh: 17.3 });
  });

  it('leaves trips blank when their battery use is unknown', async () => {
    const { storage, save } = await setup();
    await storage.upsertDrive(drive('no-soc', { startSoc: null }));
    await storage.upsertDrive(drive('gained', { reconstructed: true, startSoc: 50, endSoc: 70 }));
    // A charge during a rebuilt trip hides how much the trip itself used
    const later = T0 + 10 * HOUR;
    await storage.upsertDrive(
      drive('charged', { reconstructed: true, startedAt: later, endedAt: later + HOUR }),
    );
    await storage.upsertChargeSession({
      id: 'c1',
      vehicleId: TESLA.id,
      startedAt: later - HOUR,
      endedAt: later + HOUR / 2,
      status: 'completed',
      energyAddedKwh: 5,
      maxPowerKw: 11,
      chargerType: 'ac',
      durationSec: 5400,
      tag: 'untagged',
      createdAt: later,
      updatedAt: later,
    });

    await save(76);
    for (const id of ['no-soc', 'gained', 'charged']) {
      expect((await storage.getDrive(id))?.energyUsedKwh, id).toBeNull();
    }
  });

  it('does not touch the trips of other cars', async () => {
    const { storage, save } = await setup();
    await storage.upsertVehicle({ ...TESLA, id: 'other', externalId: 'other', displayName: 'Other' });
    await storage.upsertDrive(drive('theirs', { vehicleId: 'other' }));
    await save(76);
    expect((await storage.getDrive('theirs'))?.energyUsedKwh).toBeNull();
  });

  it('refuses values that cannot be a car battery', async () => {
    const { storage, save } = await setup();
    for (const bad of [0, -5, 301, '76', true]) expect((await save(bad)).status, String(bad)).toBe(400);
    expect((await storage.getVehicle(TESLA.id))?.nominalBatteryCapacityKwh).toBeNull();
  });

  it('refuses a value for a car that reports its own capacity', async () => {
    const { save } = await setup();
    const res = await save(60, 'veh-sim-ex40');
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe('CAPACITY_REPORTED');
  });

  it('survives a poll that started before it was saved', async () => {
    const { storage, save } = await setup();
    const stale = (await storage.getVehicle(TESLA.id))!;
    await save(76);
    await storage.upsertVehicle({ ...stale, odometerKm: 1234 });
    expect(await storage.getVehicle(TESLA.id)).toMatchObject({
      odometerKm: 1234,
      nominalBatteryCapacityKwh: 76,
    });
  });

  it('reaches a car that is already being tracked in memory', async () => {
    const { storage, save } = await setup();
    const deps = { storage, stateMachines: new Map() };
    await getOrCreateStateMachine(deps, (await storage.getVehicle(TESLA.id))!);
    await save(76);
    const machine = await getOrCreateStateMachine(deps, (await storage.getVehicle(TESLA.id))!);
    expect(machine.getState().nominalBatteryCapacityKwh).toBe(76);
  });
});
