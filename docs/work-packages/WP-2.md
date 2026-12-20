# WP-2: Unified SQLite / D1 / Durable Object Storage Adapter

| Field | Value |
|---|---|
| **Status** | **DONE** |
| **Owner Role** | System Architect & Core Backend |
| **Date Completed** | 2026-12-19 |

---

## Scope & Goals
- Implement `@opentelematics/storage` providing a single `SqliteStorageAdapter` implementing `StorageAdapter` across:
  - **Cloudflare D1** (`D1SqlDriver`)
  - **Cloudflare Durable Object SQLite** (`DoSqliteSqlDriver`)
  - **Node.js 24+ Local SQLite** (`NodeSqliteSqlDriver` using built-in `node:sqlite` with WAL mode and foreign keys enabled—zero native `node-gyp` build dependencies)
- Isolate the Node driver behind a dedicated subpath export (`@opentelematics/storage/node`) so Cloudflare Workers bundles never pull in `node:sqlite`.
- Define Drizzle ORM SQLite schema (`schema.ts`) and idempotent DDL migrations (`migrations.ts`) covering vehicles, snapshots, positions, drives, charge sessions (including tax tags, invoice numbers, and receipt attachments), parking sessions, API usage, settings, users (including encrypted TOTP secrets & hashed recovery codes), and encrypted provider credentials.

## Key Files
- [`packages/storage/src/driver.ts`](../../packages/storage/src/driver.ts)
- [`packages/storage/src/node-driver.ts`](../../packages/storage/src/node-driver.ts)
- [`packages/storage/src/schema.ts`](../../packages/storage/src/schema.ts)
- [`packages/storage/src/migrations.ts`](../../packages/storage/src/migrations.ts)
- [`packages/storage/src/sqlite-storage.ts`](../../packages/storage/src/sqlite-storage.ts)
- [`packages/storage/src/index.ts`](../../packages/storage/src/index.ts), [`packages/storage/src/node.ts`](../../packages/storage/src/node.ts)
- [`packages/storage/tests/sqlite-storage.test.ts`](../../packages/storage/tests/sqlite-storage.test.ts)

## Verification Results
- `packages/storage/tests/sqlite-storage.test.ts`: **4/4 integration tests PASS** (executed against Node 24 `node:sqlite`).
- Cloudflare Workers bundle safety verified: `@opentelematics/storage` root export contains zero `node:` imports.

## Next / Follow-Up Notes (v1 / v2)
- Add dedicated security audit log table (`SE-5`) and geofence/tariff CRUD tables in v1.
- Evaluate optional PostgreSQL adapter (`@opentelematics/storage-postgres`) in v2+ for larger fleets.
- Add data retention & raw-position pruning job (`SE-4`) to keep D1 storage well within 500 MB free-tier limits over 5+ years.
