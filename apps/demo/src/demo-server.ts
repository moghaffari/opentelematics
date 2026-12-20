import { CostGovernor, ProviderRegistry, type VehicleStateMachine } from '@opentelematics/core';
import { SimulatorProvider } from '@opentelematics/provider-simulator';
import {
  EventHub,
  createApp,
  pollVehicleIfDue,
  seedDemoData,
  type ServerDeps,
} from '@opentelematics/server';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import type { Database } from 'sql.js';
import { SqlJsDriver } from './sqljs-driver';

export interface DemoServer {
  fetch(path: string, init?: RequestInit): Promise<Response>;
  eventHub: EventHub;
  /** One scheduler pass, the same work the Node and Cloudflare runtimes do on a timer. */
  pollDueVehicles(): Promise<void>;
}

/** Runs the real API server against simulated cars, entirely in memory. */
export async function createDemoServer(db: Database): Promise<DemoServer> {
  const driver = new SqlJsDriver(db);
  await runMigrations(driver);
  const storage = new SqliteStorageAdapter(driver);

  const simulator = new SimulatorProvider();
  const providers = new ProviderRegistry();
  providers.register(simulator);
  await seedDemoData(storage, simulator);

  const eventHub = new EventHub();
  const deps: ServerDeps = {
    storage,
    providers,
    costGovernor: new CostGovernor(),
    // Nothing secret is stored here: both keys live only as long as the page
    encryptionKey: crypto.randomUUID() + crypto.randomUUID(),
    sessionSecret: crypto.randomUUID() + crypto.randomUUID(),
    demoMode: true,
    simulator,
    eventHub,
    stateMachines: new Map<string, VehicleStateMachine>(),
    mfaIssuer: 'OpenTelematics Demo',
    fetchImpl: async () => {
      throw new Error('External requests are turned off in the browser demo');
    },
  };
  const app = createApp(deps);

  return {
    eventHub,
    fetch: async (path, init) => app.request(path, init),
    async pollDueVehicles() {
      for (const vehicle of await storage.listVehicles()) {
        if (vehicle.pollingEnabled) await pollVehicleIfDue(deps, vehicle);
      }
    },
  };
}
