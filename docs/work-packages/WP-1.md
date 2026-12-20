# WP-1: Monorepo Setup & Runtime-Agnostic Core Engine

| Field | Value |
|---|---|
| **Status** | **DONE** |
| **Owner Role** | System Architect & Core Backend |
| **Date Completed** | 2026-12-19 |

---

## Scope & Goals
- Establish npm workspaces monorepo (`packages/*`, `apps/*`) with strict TypeScript project references (`tsconfig.base.json`, `tsconfig.json`) and unified Vitest runner (`vitest.config.ts`).
- Build `@opentelematics/core` using **100% Web-standard APIs** (`crypto.subtle`, `fetch`, `URL`, `TextEncoder`) with zero Node-only or Cloudflare-only imports (`"types": []`).
- Define brand-agnostic canonical domain entities (`Vehicle`, `CanonicalSnapshot`, `Position`, `Drive`, `ChargeSession`, `ParkingSession`, `ApiUsageRecord`, `User`, `ProviderCredential`) and hexagonal port interfaces (`VehicleProvider`, `StorageAdapter`, `CacheAdapter`, `RealtimePublisher`, `Notifier`).
- Implement the **Sleep-Aware Vehicle State Machine** (`asleep`, `offline`, `parked`, `driving`, `charging`) with escalating parked backoff that stops polling so cars enter deep sleep without vampire drain, plus position downsampling (default 15s / 50m).
- Implement the **API Budget & Cost Governor** with call metering, MTD spend & EOM projection, polling profiles (`frugal`, `balanced`, `detailed`, `custom`), and automatic guardrails (`ok` → `warning` → `degraded` → `paused`).
- Document the architecture in `docs/ARCHITECTURE.md`.

## Key Files
- [`package.json`](../../package.json), [`tsconfig.base.json`](../../tsconfig.base.json), [`tsconfig.json`](../../tsconfig.json), [`vitest.config.ts`](../../vitest.config.ts)
- [`packages/core/src/types/canonical.ts`](../../packages/core/src/types/canonical.ts)
- [`packages/core/src/ports/provider.ts`](../../packages/core/src/ports/provider.ts)
- [`packages/core/src/ports/storage.ts`](../../packages/core/src/ports/storage.ts)
- [`packages/core/src/engine/state-machine.ts`](../../packages/core/src/engine/state-machine.ts)
- [`packages/core/src/engine/cost-governor.ts`](../../packages/core/src/engine/cost-governor.ts)
- [`packages/core/tests/state-machine.test.ts`](../../packages/core/tests/state-machine.test.ts), [`packages/core/tests/cost-governor.test.ts`](../../packages/core/tests/cost-governor.test.ts)
- [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md)

## Verification Results
- `npm run build` (`tsc -b`): **PASS**
- `npm run typecheck`: **PASS**
- `packages/core/tests/state-machine.test.ts`: **6/6 tests PASS**
- `packages/core/tests/cost-governor.test.ts`: **3/3 tests PASS**
- Runtime isolation check: **0 `node:` imports** in `packages/core/src/`.

## Next / Follow-Up Notes (v1 / v2)
- Add battery degradation estimation analytics (`BH-1`) and vampire-drain reporting (`BH-2`) as pure domain services in `@opentelematics/core`.
- Add alert rule evaluation engine (`AL-2`, `AL-3`) and geofence matching in v1.
