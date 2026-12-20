# WP-9: Server API v1 Extensions, Data Portability & Security Hardening

| Field | Value |
|---|---|
| **Status** | **DONE** |
| **Owner Role** | Platform & DevOps Engineer |
| **Date Completed** | 2026-12-19 |

---

## Scope & Goals
- Extend `@opentelematics/server` (`app.ts`, `poller.ts`, `portability.ts`, `demo-seed.ts`) with v1 REST endpoints:
  - **Vehicle Health & Analytics API**: Battery capacity/degradation history, vampire drain report, and mileage/efficiency summaries.
  - **Geofences & Tariffs CRUD + Auto-Pricing**: Manage geofences and electricity tariffs; automatically label drives/charges and price charging sessions using matching geofence tariffs in `poller.ts`.
  - **Alerts CRUD, Acknowledge & Test Dispatch**: Manage alert rules, list/acknowledge alert events, and test Webhook/ntfy notification channels.
  - **Data Portability (`packages/server/src/portability.ts`)**:
    - **GPX 1.1** route track export for individual drives.
    - **Full JSON Backup Export** of vehicles, drives, charges, geofences, tariffs, and settings.
    - **CSV Importer** for importing historical drives/charges (e.g., TeslaMate / TeslaFi / OpenTelematics CSVs).
- Implement production **Security Hardening** in `packages/server/src/app.ts`:
  - **Security Response Headers**: CSP (allowing `'self'` and OpenStreetMap tiles), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Permissions-Policy`.
  - **Auth & MFA Rate Limiting**: Sliding-window rate limiter protecting `/api/auth/login`, `/api/auth/setup`, and `/api/auth/mfa/verify` against brute-force attacks.
  - **Persistent Security Audit Log**: Records logins, failed logins, MFA enrollment/verification, OAuth callbacks, and sensitive settings/data changes with queryable `/api/audit-logs` endpoint.
- Enrich `demo-seed.ts` with multi-brand vehicles, historical battery health samples, geofences (Home/Office), electricity tariffs, alert events, and audit log entries.

## Key Files
- [`packages/server/src/app.ts`](../../packages/server/src/app.ts)
- [`packages/server/src/poller.ts`](../../packages/server/src/poller.ts)
- [`packages/server/src/portability.ts`](../../packages/server/src/portability.ts)
- [`packages/server/src/demo-seed.ts`](../../packages/server/src/demo-seed.ts)
- [`packages/server/tests/server.test.ts`](../../packages/server/tests/server.test.ts)

## Verification Results
- `packages/server/tests/server.test.ts`: **7/7 end-to-end tests PASS** (auth/MFA, rate limiting, security headers, audit logs, health analytics, geofences/tariffs, alerts, GPX/JSON export, CSV import, tax report).
- `npm run typecheck`: **PASS**

## Next / Follow-Up Notes (v2)
- Add distributed rate limiting backed by Cloudflare Rate Limiting / Durable Object counters for multi-POP edge deployments.
- Add `HttpOnly; Secure; SameSite=Lax` cookie session option and short-lived single-use download tokens for CSV/GPX/JSON exports.
- Add native TeslaMate PostgreSQL dump importer (`ON-6`) and MQTT publisher (`DI-2`).
