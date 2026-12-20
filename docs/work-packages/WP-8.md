# WP-8: Core & Storage v1 Extensions (Analytics, Geofences/Tariffs, Alerts & Audit Logs)

| Field | Value |
|---|---|
| **Status** | **DONE** |
| **Owner Role** | System Architect & Core Backend |
| **Date Completed** | 2026-12-19 |

---

## Scope & Goals
- Extend `@opentelematics/core` (remaining 100% Web-standard, zero `node:` imports) with v1 domain engines:
  - **Battery Health & Vampire Drain Analytics (`packages/core/src/engine/analytics.ts`)**: Estimates usable battery capacity & degradation over time, calculates parked vampire drain (SoC/day and sentry/climate attribution), and computes lifetime/monthly mileage and efficiency statistics.
  - **Geofence & Tariff Matching (`packages/core/src/engine/geofence.ts`)**: Haversine radius geofence matching (e.g., Home, Office, Supercharger) with automatic location labeling and per-geofence electricity tariff / time-of-use cost calculation.
  - **Alerts Evaluator & Notifiers (`packages/core/src/engine/alerts.ts`)**: Rule-based evaluation for vehicle events (unlocked while parked, open window/trunk, low SoC, TPMS warning, charge complete/interrupted, software update available, API budget warnings) with Web-standard outbound **Webhook** and **ntfy** notifiers.
- Extend `StorageAdapter` (`packages/core/src/ports/storage.ts`) and `@opentelematics/storage` (`schema.ts`, `migrations.ts`, `sqlite-storage.ts`) with idempotent DDL migrations and CRUD methods for:
  - Geofences & Tariffs
  - Alert Rules, Alert Events (with unread/acknowledged state), and Notification Channels
  - Persistent Security Audit Logs (`audit_logs` table)

## Key Files
- [`packages/core/src/engine/analytics.ts`](../../packages/core/src/engine/analytics.ts)
- [`packages/core/src/engine/geofence.ts`](../../packages/core/src/engine/geofence.ts)
- [`packages/core/src/engine/alerts.ts`](../../packages/core/src/engine/alerts.ts)
- [`packages/core/src/types/canonical.ts`](../../packages/core/src/types/canonical.ts), [`packages/core/src/ports/storage.ts`](../../packages/core/src/ports/storage.ts)
- [`packages/storage/src/schema.ts`](../../packages/storage/src/schema.ts), [`packages/storage/src/migrations.ts`](../../packages/storage/src/migrations.ts), [`packages/storage/src/sqlite-storage.ts`](../../packages/storage/src/sqlite-storage.ts)
- [`packages/core/tests/analytics.test.ts`](../../packages/core/tests/analytics.test.ts), [`packages/core/tests/geofence.test.ts`](../../packages/core/tests/geofence.test.ts), [`packages/core/tests/alerts.test.ts`](../../packages/core/tests/alerts.test.ts), [`packages/storage/tests/sqlite-storage.test.ts`](../../packages/storage/tests/sqlite-storage.test.ts)

## Verification Results
- `packages/core/tests/analytics.test.ts`: **1/1 test PASS**
- `packages/core/tests/geofence.test.ts`: **3/3 tests PASS**
- `packages/core/tests/alerts.test.ts`: **3/3 tests PASS**
- `packages/storage/tests/sqlite-storage.test.ts`: **4/4 tests PASS**
- `npm run typecheck`: **PASS**

## Next / Follow-Up Notes (v2)
- Add dynamic electricity tariff plugins (Tibber / Octopus / aWATTar) and Powerwall/solar surplus correlation (`CH-5`, `CH-6`, `EN-1`).
- Add Web Push (VAPID) and Telegram notification channels alongside Webhook and ntfy.
