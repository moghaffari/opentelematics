# WP-5: Hono API Server, Tax Matching & Dual Runtimes (Cloudflare + Node/Docker/Pi)

| Field | Value |
|---|---|
| **Status** | **DONE** |
| **Owner Role** | Platform & DevOps Engineer |
| **Date Completed** | 2026-12-19 |

---

## Scope & Goals
- Build `@opentelematics/server` (runtime-agnostic Hono REST API) with:
  - Global default-deny `/api/*` authentication, mandatory TOTP MFA (`mfaVerified === true`), and `requireAuthorized` RBAC hook.
  - Auth endpoints (`/api/auth/providers`, `/api/auth/setup`, `/api/auth/login`, `/api/auth/demo-login`, `/api/auth/oauth/:providerId/(start|callback)`, `/api/auth/mfa/enroll`, `/api/auth/mfa/verify`, `/api/auth/me`, `/api/auth/logout`).
  - Read-only Tesla onboarding endpoints (`/api/onboarding/tesla/status`, `/generate-keys`, `/oauth/start`, `/oauth/callback`) and public `/.well-known/appspecific/com.tesla.3p.public-key.pem`.
  - Vehicle, snapshot, drive logbook, charging session (with manual cost, invoice number, tax tag & receipt attachment), Cost Governor (`/api/budget`), and **Business Trip Tax Energy Cost Matching** (`/api/vehicles/:id/tax-report` & `.csv`) endpoints.
  - Deterministic demo seeder (`demo-seed.ts`) and interactive demo simulator controls (`/api/demo/vehicles/:id/action`).
- Build `@opentelematics/cloudflare` (Cloudflare Workers Free Tier): `fetch()` + `scheduled()` cron dispatcher, D1, KV, `VehicleDurableObject` (SQLite-backed DO), and static SPA assets via `wrangler.toml`.
- Build `@opentelematics/node` (Node.js 24 / Docker / Raspberry Pi): Hono Node server, static SPA serving, local `node:sqlite` WAL initialization, and background poll loop.
- Ship `Dockerfile` (multi-stage ARM64/AMD64), `docker-compose.yml`, `.env.example`, and `scripts/install-pi.sh`.

## Key Files
- [`packages/server/src/app.ts`](../../packages/server/src/app.ts), [`packages/server/src/poller.ts`](../../packages/server/src/poller.ts), [`packages/server/src/tax-report.ts`](../../packages/server/src/tax-report.ts), [`packages/server/src/csv.ts`](../../packages/server/src/csv.ts), [`packages/server/src/demo-seed.ts`](../../packages/server/src/demo-seed.ts)
- [`packages/server/tests/server.test.ts`](../../packages/server/tests/server.test.ts)
- [`apps/cloudflare/src/index.ts`](../../apps/cloudflare/src/index.ts), [`apps/cloudflare/src/vehicle-do.ts`](../../apps/cloudflare/src/vehicle-do.ts), [`apps/cloudflare/wrangler.toml`](../../apps/cloudflare/wrangler.toml)
- [`apps/node/src/index.ts`](../../apps/node/src/index.ts)
- [`Dockerfile`](../../Dockerfile), [`docker-compose.yml`](../../docker-compose.yml), [`.env.example`](../../.env.example), [`scripts/install-pi.sh`](../../scripts/install-pi.sh)

## Verification Results
- `packages/server/tests/server.test.ts`: **5/5 end-to-end tests PASS** (auth/MFA enforcement, Tesla onboarding, demo seeding, tax cost matching & CSV export, budget guardrails).
- Full workspace test suite: **51/51 tests PASS**.
- Runtime isolation check: **0 `node:` imports** in `packages/server/src/` and `apps/cloudflare/src/`.

## Next / Follow-Up Notes (v1 / v2)
- Add WebSocket/SSE live push (`LV-4`) via Hibernatable Durable Object WebSockets on Cloudflare and native WS on Node.
- Add MQTT publisher (TeslaMate-compatible topics for Home Assistant) and outbound webhooks (`DI-2`, `DI-6`) in v1.
- Add HTTP security headers middleware (CSP, HSTS, `X-Frame-Options: DENY`) and auth rate limiting before public internet exposure.
