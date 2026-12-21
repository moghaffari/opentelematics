# OpenTelematics Architecture

> **License:** AGPL-3.0-or-later  
> **Package Scope:** `@opentelematics/*`  
> **Runtime Support:** Cloudflare Workers (D1 / Durable Object SQLite / KV) & Node.js 24+ (`node:sqlite` WAL)

---

## 1. Architectural Principles

1. **One Codebase, Dual Runtime:** All domain logic in `@opentelematics/core` uses **only Web-standard APIs** (`fetch`, `crypto.subtle`, `TextEncoder`, `URL`, `WebSocket`) with zero Node-only or Cloudflare-only imports. TypeScript enforces this via `"types": []` and `"lib": ["ES2022", "DOM"]` in `packages/core/tsconfig.json`.
2. **Hexagonal Architecture (Ports & Adapters):** Core logic depends solely on TypeScript port interfaces (`VehicleProvider`, `StorageAdapter`, `CacheAdapter`, `RealtimePublisher`, `Notifier`). Runtime-specific adapters plug into these ports at composition time.
3. **Brand-Agnostic Canonical Data Model:** Vehicles, telemetry snapshots, drives, charge sessions, parking sessions, commands, and domain events are modeled around **explicit capabilities** rather than OEM assumptions. Brand-specific extras live in a typed `extensions?: Record<string, unknown>` bag.
4. **Zero-Native-Compilation Local SQLite:** On Node.js (macOS, Linux, Raspberry Pi ARM64), local storage uses Node 24's built-in `node:sqlite` (`DatabaseSync`) with WAL mode and foreign keys enabled—avoiding `node-gyp` native builds.
5. **Vampire-Drain Safe & API-Cost Aware:** Polling is governed by a Sleep-Aware State Machine (with parked backoff that pauses data polling so the car can sleep) and an API Cost Governor that meters every outbound call and enforces hard monthly caps.

---

## 2. Monorepo Layout

```text
/
├── package.json                 # npm workspaces ("packages/*", "apps/*")
├── tsconfig.base.json           # Strict ES2022 / ESM / bundler resolution
├── tsconfig.json                # TypeScript project references
├── vitest.config.ts             # Unified Vitest test runner
├── docs/
│   ├── PRD.md                   # Product Requirements Document
│   └── ARCHITECTURE.md          # This document
├── packages/
│   ├── core/                    # @opentelematics/core (runtime-agnostic domain engine)
│   │   ├── src/
│   │   │   ├── types/canonical.ts
│   │   │   ├── ports/provider.ts
│   │   │   ├── ports/storage.ts
│   │   │   ├── engine/state-machine.ts
│   │   │   ├── engine/cost-governor.ts
│   │   │   ├── security/crypto.ts
│   │   │   └── index.ts
│   │   └── tests/
│   ├── mcp/                     # @opentelematics/mcp (read-only AI tools + JSON-RPC handler, no runtime deps but core)
│   └── storage/                 # @opentelematics/storage (SQLite / D1 / DO-SQLite)
│       ├── src/
│       │   ├── driver.ts        # SqlDriver, D1SqlDriver, DoSqliteSqlDriver
│       │   ├── node-driver.ts   # NodeSqliteSqlDriver (node:sqlite)
│       │   ├── schema.ts        # Drizzle ORM sqlite-core schema
│       │   ├── migrations.ts    # Idempotent SQLite DDL migrations
│       │   ├── sqlite-storage.ts# SqliteStorageAdapter implementing StorageAdapter
│       │   ├── index.ts         # Runtime-agnostic exports (Workers-safe)
│       │   └── node.ts          # Subpath export (@opentelematics/storage/node)
│       └── tests/
└── apps/                        # Future runtime entrypoints (worker, server, web)
```

---

## 3. Hexagonal Ports & Adapters

```mermaid
flowchart LR
  subgraph Inbound["Inbound Adapters"]
    HTTP["Hono REST API"]
    WS["Realtime WS / SSE"]
    CRON["Scheduler / DO Alarm"]
    STREAM["Telemetry Bridge / Webhook"]
  end

  subgraph Core["@opentelematics/core (Web APIs only)"]
    SM["Sleep-Aware State Machine"]
    CG["API Budget & Cost Governor"]
    SEC["Web Crypto (AES-GCM / PBKDF2 / HMAC)"]
    REG["ProviderRegistry"]
  end

  subgraph Ports["Outbound Ports"]
    VP["VehicleProvider"]
    ST["StorageAdapter"]
    CA["CacheAdapter"]
    RT["RealtimePublisher"]
    NO["Notifier"]
  end

  subgraph Outbound["Outbound Adapters"]
    TESLA["Tesla Fleet Provider"]
    SIM["Vehicle Simulator"]
    D1["D1SqlDriver / DoSqliteSqlDriver"]
    NSQL["NodeSqliteSqlDriver"]
    KV["CF KV / Memory Cache"]
    HOOK["Web Push / Webhook / MQTT"]
  end

  HTTP --> Core
  CRON --> Core
  STREAM --> Core
  Core --> VP
  Core --> ST
  Core --> CA
  Core --> RT
  Core --> NO
  VP --> TESLA
  VP --> SIM
  ST --> D1
  ST --> NSQL
  CA --> KV
  NO --> HOOK
  RT --> WS
```

### Core Ports

| Port | Package | Purpose |
|---|---|---|
| `VehicleProvider` | `@opentelematics/core` | Brand-agnostic OEM/aggregator integration: discovery, non-waking online status, snapshots, wake, remote commands, optional streaming ingestion, and pricing model. |
| `StorageAdapter` | `@opentelematics/core` | Persistence for vehicles, snapshots, positions, drives, charge sessions, parking sessions, command audit logs, API usage, users, settings, encrypted credentials, geofences, and tariffs. |
| `CacheAdapter` | `@opentelematics/core` | Low-latency read-heavy caching (Cloudflare KV on Workers, in-memory or SQLite on Node). Never used for high-write telemetry. |
| `RealtimePublisher` | `@opentelematics/core` | Broadcasts `DomainEvent`s and live `CanonicalSnapshot` updates per vehicle (Durable Object WebSockets on CF). The dashboard itself listens to the `EventHub`: in memory through SSE on Node, and relayed by one extra Durable Object (`:live-feed`) over `/api/events/ws` on CF. |
| `Notifier` | `@opentelematics/core` | Dispatches user alerts (Web Push, Telegram, ntfy, Pushover, webhooks). |

---

## 4. Dual-Runtime Strategy

| Concern | Cloudflare Workers (Free Tier) | Node.js 24+ (Pi / VPS / Docker) |
|---|---|---|
| **Storage Driver** | `D1SqlDriver` (D1) & `DoSqliteSqlDriver` (DO SQLite) | `NodeSqliteSqlDriver` via `@opentelematics/storage/node` (`node:sqlite` WAL) |
| **Bundle Safety** | Imports `@opentelematics/storage` only — never touches `node:sqlite` | Imports `@opentelematics/storage/node` for local SQLite |
| **State Machine Host** | One Durable Object per vehicle (durable state + alarms + hibernatable WS) | In-process `VehicleStateMachine` per vehicle |
| **Scheduling** | Cron Trigger dispatcher + per-vehicle DO alarms | In-process timer loop |
| **Encryption at Rest** | Web Crypto `crypto.subtle` (AES-256-GCM) with Worker secret | Same `crypto.subtle` code with `ENCRYPTION_KEY` env var |
| **Write Quota Protection** | Position downsampling (default: min 15s or 50m movement) + batched writes | Same downsampling, configurable |

---

## 5. Sleep-Aware Vehicle State Machine

```mermaid
stateDiagram-v2
  [*] --> asleep
  asleep --> parked: online heartbeat
  offline --> parked: online heartbeat
  parked --> driving: gear D/R or speed > 1 km/h
  driving --> parked: gear P and speed <= 1 km/h
  parked --> charging: charging state active or power > 0.1 kW
  charging --> parked: charging stopped / complete / disconnected
  parked --> asleep: onlineState = asleep
  parked --> offline: onlineState = offline
```

- **Asleep / Offline:** Only calls the cheap, non-waking `getOnlineState` / `listVehicles` endpoint. Never invokes `vehicle_data` or `wake_up`.
- **Parked & Online:** Uses an escalating backoff schedule (default: `60s → 120s → 300s → 600s`). After that, `vehicle_data` polling pauses for 20 minutes (configurable, 15 minutes to 2 hours) so the vehicle can fall asleep; only the non-waking online status is checked. If the car is still awake afterwards (for example with Sentry Mode on), one `vehicle_data` check runs per window. The online status alone cannot show that an awake car has driven off, so activity inside a window is rebuilt at the next data check: missed distance is taken from the odometer and missed charges from the battery level. Such entries carry a note, have approximate times and no GPS route. Gaps longer than 6 hours (for example, polling disabled) are not rebuilt.
- **Scheduling:** Both runtimes call `pollVehicleIfDue()`, which persists the next due time and backoff position per vehicle. The Cloudflare cron fires every minute but polls only vehicles that are due, so intervals shorter than a minute are rounded up there.
- **Driving:** Automatically opens a `Drive` session, records downsampled `Position` points (min 15s or 50m), computes distance (odometer delta or Haversine fallback), duration, energy used (kWh), and efficiency (Wh/km).
- **Charging:** Automatically opens a `ChargeSession`, tracking start/end SoC, energy added (kWh), max/avg power, AC vs. DC classification, and duration.

---

## 6. API Budget & Cost Governor

Every outbound provider call is metered as an `ApiUsageRecord` (`vehicle_data`, `wake_up`, `command`, `vehicle_list`, `stream_signal`) and priced via the provider's versioned `PricingModel`:

- **MTD Spend & EOM Projection:** Linear projection over the active billing cycle.
- **Guardrail Levels:**
  - `ok`: Normal operation (`pollingMultiplier = 1`).
  - `warning`: Spend ≥ 60% of cap or projected EOM > cap (`pollingMultiplier = 1`, emits alert).
  - `degraded`: Spend ≥ 80% of cap (`pollingMultiplier = 2` — halves polling frequency).
  - `paused`: Spend ≥ 100% of cap (`allowPolling = false`, `allowWake = false`).
- **Built-in Polling Profiles:** `frugal` (default, targets ≤ $10/mo Tesla credit), `balanced`, `detailed`, and `custom`.

---

## 7. Provider Contract

New vehicle brands plug into `ProviderRegistry` by implementing `VehicleProvider`:

1. Declare `id`, `name`, `auth` strategy, and `official` flag.
2. Return explicit `Capability[]` per vehicle (`location`, `battery`, `charging`, `charging.control`, `climate.control`, `locks`, etc.).
3. Implement `listVehicles()`, non-waking `getOnlineState()`, and `getSnapshot()` returning a `CanonicalSnapshot`.
4. Optionally implement `wake()`, `execute(vehicle, CanonicalCommand)`, `stream` ingestion, and `pricing` (`PricingModel`).

Adding a new brand requires **zero changes** to `@opentelematics/core`, `@opentelematics/storage`, or the UI.
