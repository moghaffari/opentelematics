import {
  CostGovernor,
  IdentityProviderRegistry,
  ProviderRegistry,
  type Vehicle,
} from '@opentelematics/core';
import type { VolvoConnectedProvider } from '@opentelematics/provider-volvo';
import { SimulatorProvider } from '@opentelematics/provider-simulator';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { seedDemoData } from '../src/demo-seed.js';
import { ensureUniqueVehicleNames } from '../src/vehicle-names.js';
import { syncVolvoVehicles } from '../src/volvo-loader.js';

const drivers: NodeSqliteSqlDriver[] = [];

async function freshStorage() {
  const driver = new NodeSqliteSqlDriver(':memory:');
  drivers.push(driver);
  await runMigrations(driver);
  return new SqliteStorageAdapter(driver);
}

function car(id: string, displayName: string, createdAt: number): Vehicle {
  return {
    id,
    providerId: 'volvo',
    externalId: id,
    vin: null,
    displayName,
    make: 'Volvo',
    model: 'EX40',
    year: 2024,
    trim: null,
    color: null,
    capabilities: [],
    onlineState: 'online',
    state: 'parked',
    odometerKm: null,
    nominalBatteryCapacityKwh: null,
    lastSeenAt: null,
    pollingProfile: 'frugal',
    pollingEnabled: true,
    createdAt,
    updatedAt: createdAt,
  };
}

afterEach(() => {
  while (drivers.length > 0) drivers.pop()!.close();
});

describe('unique vehicle names', () => {
  it('refuses renaming a car to a name another car has', async () => {
    const storage = await freshStorage();
    const providers = new ProviderRegistry();
    const simulator = new SimulatorProvider({ initialNowMs: 1_750_000_000_000 });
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
    const owner = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    await app.request('/api/vehicles', { headers: owner });

    const res = await app.request('/api/vehicles/veh-sim-ex40', {
      method: 'PATCH',
      headers: owner,
      body: JSON.stringify({ displayName: 'model y long range' }),
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe('DUPLICATE_NAME');

    const own = await app.request('/api/vehicles/veh-sim-ex40', {
      method: 'PATCH',
      headers: owner,
      body: JSON.stringify({ displayName: 'ex40 twin motor' }),
    });
    expect(own.status).toBe(200);
  });

  it('checks every field before the name, and accepts a name that has not changed', async () => {
    const storage = await freshStorage();
    const providers = new ProviderRegistry();
    const simulator = new SimulatorProvider({ initialNowMs: 1_750_000_000_000 });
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
    const owner = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    await app.request('/api/vehicles', { headers: owner });

    const patch = async (body: unknown) =>
      (await app.request('/api/vehicles/veh-sim-ex40', { method: 'PATCH', headers: owner, body: JSON.stringify(body) })).status;
    expect(await patch({ displayName: 'model y long range', color: 42 })).toBe(400);

    // A duplicate from before names had to be unique must not block other edits
    await storage.renameVehicle('veh-sim-ex40', 'Model Y Long Range', 1);
    expect(await patch({ displayName: 'Model Y Long Range', color: 'red' })).toBe(200);
  });

  it('renames existing duplicates once', async () => {
    const storage = await freshStorage();
    await storage.upsertVehicle(car('b', 'Volvo EX40', 2));
    await storage.upsertVehicle(car('a', 'Volvo EX40', 1));

    expect(await ensureUniqueVehicleNames(storage, 10)).toBe(1);
    expect((await storage.getVehicle('a'))?.displayName).toBe('Volvo EX40');
    expect((await storage.getVehicle('b'))?.displayName).toBe('Volvo EX40 (2)');
    // A duplicate added later is left alone
    await storage.upsertVehicle(car('c', 'Volvo EX40', 3));
    expect(await ensureUniqueVehicleNames(storage, 20)).toBe(0);
    expect((await storage.getVehicle('c'))?.displayName).toBe('Volvo EX40');
  });

  it('gives a new loader car a free name', async () => {
    const storage = await freshStorage();
    const info = (externalId: string) => ({
      externalId,
      vin: null,
      displayName: '2024 Volvo EX40',
      make: 'Volvo',
      model: 'EX40',
      year: 2024,
      onlineState: 'online' as const,
    });
    const provider = {
      id: 'volvo',
      listVehicles: async () => [info('one'), info('two')],
      capabilities: () => [],
    } as unknown as VolvoConnectedProvider;

    await syncVolvoVehicles(storage, provider, () => 1000);
    const names = (await storage.listVehicles()).map((v) => v.displayName).sort();
    expect(names).toEqual(['2024 Volvo EX40', '2024 Volvo EX40 (2)']);

    // A second sync keeps the stored names instead of renaming again.
    await syncVolvoVehicles(storage, provider, () => 2000);
    const again = (await storage.listVehicles()).map((v) => v.displayName).sort();
    expect(again).toEqual(['2024 Volvo EX40', '2024 Volvo EX40 (2)']);
  });

  it('keeps demo car names when the seed runs again', async () => {
    const storage = await freshStorage();
    const simulator = new SimulatorProvider({ initialNowMs: 1_750_000_000_000 });
    await seedDemoData(storage, simulator, 1_750_000_000_000);
    const before = (await storage.listVehicles()).map((v) => v.displayName).sort();
    await storage.deleteSetting('demo.seeded.v1');
    await seedDemoData(storage, simulator, 1_750_000_000_000).catch(() => undefined);
    const after = (await storage.listVehicles()).map((v) => v.displayName).sort();
    expect(after).toEqual(before);
  });

  it('keeps a migrated name when a stale poll writes the car back', async () => {
    const storage = await freshStorage();
    await storage.upsertVehicle(car('a', 'Volvo EX40', 1));
    await storage.upsertVehicle(car('b', 'Volvo EX40', 2));
    const stale = await storage.getVehicle('b');

    await ensureUniqueVehicleNames(storage, 10);
    await storage.upsertVehicle({ ...stale!, state: 'driving', updatedAt: 20 });

    const b = await storage.getVehicle('b');
    expect(b?.state).toBe('driving');
    expect(b?.displayName).toBe('Volvo EX40 (2)');
  });
});
