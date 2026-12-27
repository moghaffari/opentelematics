# Provider Contributor Guide

OpenTelematics is designed around a **brand-agnostic hexagonal core**: you can add support for a new car brand or aggregator (e.g., **Rivian**, **Polestar**, **Ford**, **Smartcar**) by creating a **single workspace package**—with **zero changes** to `@opentelematics/core`, `@opentelematics/storage`, or `@opentelematics/web`.

---

## Design Rules for Providers

Every provider package MUST follow these rules:

1. **Strictly Read-Only:** Do **not** implement `execute()` or `wake()`. Never send remote control commands or wake a sleeping vehicle.
2. **Runtime-Agnostic (Web-Standard APIs Only):** Use only `fetch`, `crypto.subtle`, `URL`, `URLSearchParams`, `TextEncoder`, etc. **Never** import `node:*` modules so your provider runs identically on Cloudflare Workers and Node.js.
3. **Capability-Driven:** Declare explicit read-only `Capability[]` values (`location`, `battery`, `charging`, `charging.history`, `climate`, `closures`, `tires`, `software`, `stream`, `energy`). The Web UI automatically renders only the panels supported by the vehicle's capabilities.
4. **Respects request limits:** If the maker allows only a fixed number of requests a day, set `dailyRequestLimit`. The scheduler then spreads its checks over the day, and `getOnlineState()` should not use a request. See `packages/provider-bmw`. If the maker documents no limit, choose a careful one yourself, as `packages/provider-hyundai` does.
5. **Shares the maker's own charging records, if there are any:** Implement the optional `getChargeHistory()`. The app reads it about once a day and replaces approximate sessions with exact ones.
6. **Passes the Conformance Suite:** Validate your provider against `runProviderConformanceSuite()` from `@opentelematics/provider-conformance`.

---

## Step-by-Step: Adding a New Brand (Example: `provider-rivian`)

### Step 1: Create the Package Directory

Create `packages/provider-rivian/` with `package.json` and `tsconfig.json`:

```json
// packages/provider-rivian/package.json
{
  "name": "@opentelematics/provider-rivian",
  "version": "0.1.0",
  "license": "AGPL-3.0-or-later",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    }
  },
  "scripts": {
    "build": "tsc -b",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@opentelematics/core": "*"
  },
  "devDependencies": {
    "@opentelematics/provider-conformance": "*",
    "vitest": "^3.1.0"
  }
}
```

```json
// packages/provider-rivian/tsconfig.json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist",
    "types": []
  },
  "include": ["src/**/*.ts"],
  "references": [{ "path": "../core" }]
}
```

> Setting `"types": []` enforces at compile time that no Node-only or Cloudflare-only globals leak into your provider.

Add `{ "path": "./packages/provider-rivian" }` to the root `tsconfig.json` `references` array.

---

### Step 2: Implement `VehicleProvider`

Create `packages/provider-rivian/src/rivian-provider.ts` implementing `VehicleProvider` from `@opentelematics/core`:

```ts
import type {
  AuthStrategy,
  CanonicalSnapshot,
  Capability,
  PricingModel,
  SnapshotOptions,
  VehicleInfo,
  VehicleOnlineState,
  VehicleProvider,
  VehicleRef,
} from '@opentelematics/core';

export interface RivianProviderOptions {
  accessToken: string | (() => Promise<string> | string);
  baseUrl?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

export const RIVIAN_PRICING: PricingModel = {
  version: '2026-01',
  currency: 'USD',
  monthlyCreditUsd: 0,
  costPerCall: {
    vehicle_data: 0,
    vehicle_list: 0,
    wake_up: 0,
    command: 0,
    stream_signal: 0,
  },
  notes: 'No per-call OEM API fee.',
};

export class RivianProvider implements VehicleProvider {
  readonly id = 'rivian';
  readonly name = 'Rivian Telemetry';
  readonly auth: AuthStrategy = 'oauth2-pkce';
  readonly official = true; // Set false for unofficial/community reverse-engineered APIs
  readonly pricing: PricingModel = RIVIAN_PRICING;

  private readonly getToken: () => Promise<string>;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(options: RivianProviderOptions) {
    this.getToken =
      typeof options.accessToken === 'function'
        ? async () => (options.accessToken as () => Promise<string> | string)()
        : async () => options.accessToken as string;
    this.baseUrl = (options.baseUrl ?? 'https://api.rivian.example').replace(/\/+$/, '');
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? (() => Date.now());
  }

  capabilities(_vehicle: VehicleRef): Capability[] {
    return ['location', 'battery', 'charging', 'climate', 'closures', 'tires', 'software'];
  }

  async listVehicles(): Promise<VehicleInfo[]> {
    const data = await this.getJson<{ vehicles: Array<{ id: string; vin: string; name: string; model: string; state: string }> }>('/vehicles');
    return data.vehicles.map((v) => ({
      externalId: v.id,
      vin: v.vin,
      displayName: v.name,
      make: 'Rivian',
      model: v.model,
      onlineState: this.mapOnlineState(v.state),
    }));
  }

  /** Must NEVER wake a sleeping vehicle. */
  async getOnlineState(vehicle: VehicleRef): Promise<VehicleOnlineState> {
    const data = await this.getJson<{ state: string }>(`/vehicles/${encodeURIComponent(vehicle.externalId)}/state`);
    return this.mapOnlineState(data.state);
  }

  async getSnapshot(vehicle: VehicleRef, opts?: SnapshotOptions): Promise<CanonicalSnapshot> {
    const raw = await this.getJson<Record<string, any>>(
      `/vehicles/${encodeURIComponent(vehicle.externalId)}/telemetry`,
    );

    const snapshot: CanonicalSnapshot = {
      vehicleId: vehicle.id,
      timestamp: this.now(),
      source: 'poll',
      onlineState: this.mapOnlineState(raw.powerState),
      battery: {
        soc: Number(raw.batteryLevel ?? 0),
        rangeKm: raw.rangeKm !== undefined ? Number(raw.rangeKm) : undefined,
      },
      charging: {
        state: raw.chargerStatus === 'charging' ? 'charging' : 'disconnected',
        powerKw: Number(raw.chargerPowerKw ?? 0),
      },
      drive: {
        speedKmh: Number(raw.speedKmh ?? 0),
        odometerKm: Number(raw.odometerKm ?? 0),
      },
      // Brand-specific extras go in extensions without polluting core types
      extensions: {
        driveMode: raw.driveMode,
      },
    };

    // Respect privacy option: omit GPS coordinates when includeLocation === false
    if (opts?.includeLocation !== false && raw.lat !== undefined && raw.lon !== undefined) {
      snapshot.location = {
        latitude: Number(raw.lat),
        longitude: Number(raw.lon),
        heading: raw.heading !== undefined ? Number(raw.heading) : undefined,
      };
    }

    return snapshot;
  }

  private mapOnlineState(raw?: string): VehicleOnlineState {
    if (raw === 'awake' || raw === 'online' || raw === 'ready') return 'online';
    if (raw === 'sleep' || raw === 'asleep') return 'asleep';
    return 'offline';
  }

  private async getJson<T>(path: string): Promise<T> {
    const token = await this.getToken();
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Rivian API GET ${path} failed (${res.status})`);
    }
    return (await res.json()) as T;
  }
}
```

Export it from `packages/provider-rivian/src/index.ts`.

---

### Step 3: Validate with the Provider Conformance Suite

Every provider must pass `runProviderConformanceSuite()` using a mocked `fetch` (no real car or credentials needed in CI):

```ts
// packages/provider-rivian/tests/rivian-provider.test.ts
import { runProviderConformanceSuite } from '@opentelematics/provider-conformance';
import { RivianProvider } from '../src/rivian-provider.js';

function createMockFetch(asleepRef: { asleep: boolean }): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/vehicles')) {
      return Response.json({
        vehicles: [
          { id: 'riv-1', vin: '7PDSGABA0PN000001', name: 'My R1S', model: 'R1S', state: 'online' },
        ],
      });
    }
    if (url.endsWith('/state')) {
      return Response.json({ state: asleepRef.asleep ? 'asleep' : 'online' });
    }
    return Response.json({
      powerState: 'online',
      batteryLevel: 82,
      rangeKm: 410,
      chargerStatus: 'disconnected',
      speedKmh: 0,
      odometerKm: 12450,
      lat: 37.7749,
      lon: -122.4194,
    });
  }) as typeof fetch;
}

const state = { asleep: false };

runProviderConformanceSuite(
  'RivianProvider',
  () => new RivianProvider({ accessToken: 'test-token', fetch: createMockFetch(state) }),
  {
    putVehicleToSleep: () => {
      state.asleep = true;
    },
  },
);
```

Run tests and typechecks:

```bash
npm run build && npm run typecheck && npm test
```

The conformance suite automatically verifies:
- Valid metadata (`id`, `name`, `auth`, `official`) and pricing structure.
- Strictly read-only contract (`execute === undefined`, `wake === undefined`, only `READ_ONLY_CAPABILITIES`).
- Well-formed `listVehicles()` entries.
- Non-waking `getOnlineState()` behavior while asleep.
- Valid bounded `CanonicalSnapshot` values and `includeLocation: false` handling.

---

### Step 4: Register the Provider in Runtimes

Register your provider instance in `ProviderRegistry` inside `apps/node/src/index.ts` and `apps/cloudflare/src/index.ts`:

```ts
providers.register(new RivianProvider({ accessToken: resolveRivianToken }));
```

Once registered, the sleep-aware state machine, Cost Governor, drive & charge detection, OpenStreetMap dashboard, and business trip tax report all work automatically for your brand.

---

## Reference Implementations

- **Official OEM Provider:** [`packages/provider-tesla/`](../packages/provider-tesla/)
- **Deterministic Multi-Brand Simulator:** [`packages/provider-simulator/`](../packages/provider-simulator/)
- **Shared Conformance Suite:** [`packages/provider-conformance/`](../packages/provider-conformance/)
