# OpenTelematics — Work-Package Status Tracker

> **Historical development log.** Work packages were carried out largely by AI agents; the role names below are agent roles, not people. Test counts are from the time of each entry.

> **Last updated:** 2026-12-22
> **Repository:** `opentelematics` (Git branch: `main`, License: AGPL-3.0-or-later)
> **Product Focus:** Strictly **Read-Only** multi-brand vehicle telemetry (Tesla first), **Mandatory MFA + Google/GitHub OAuth** (extensible to OIDC/SAML), **OpenStreetMap (Leaflet)** maps, **Charging Receipts & Business Trip Tax Cost Matching**, deployable to **Cloudflare Workers Free Tier** or **Raspberry Pi / VPS (Docker)**.

---

## Work Packages

| WP | Name | Owner Role | Status | Verification | Key Paths |
|---|---|---|---|---|---|
| [**WP-0**](./work-packages/WP-0.md) | Product PRD, Decisions & Git Repo | Product Owner / PM | **DONE** | PRD locked, Git initialized (`main`) | `docs/PRD.md`, `docs/STATUS.md` |
| [**WP-1**](./work-packages/WP-1.md) | Monorepo & Runtime-Agnostic Core | System Architect & Core Backend | **DONE** | `tsc -b` PASS, 9/9 engine tests PASS | `packages/core/`, `docs/ARCHITECTURE.md` |
| [**WP-2**](./work-packages/WP-2.md) | Unified SQLite / D1 / DO Storage | System Architect & Core Backend | **DONE** | 4/4 storage tests PASS (Node 24 `node:sqlite`) | `packages/storage/` |
| [**WP-3**](./work-packages/WP-3.md) | Security: TOTP MFA & Pluggable OAuth | System Architect & Core Backend | **DONE** | 10/10 crypto, RFC 6238 TOTP & OAuth tests PASS | `packages/core/src/security/` |
| [**WP-4**](./work-packages/WP-4.md) | Read-Only Tesla Provider, Simulator & Conformance | Automotive Protocol Engineer | **DONE** | 23/23 provider + conformance tests PASS | `packages/provider-tesla/`, `packages/provider-simulator/`, `packages/provider-conformance/` |
| [**WP-5**](./work-packages/WP-5.md) | Hono API Server, Tax Matching & Runtimes (CF + Node/Docker/Pi) | Platform & DevOps Engineer | **DONE** | 5/5 server tests PASS (51/51 total) | `packages/server/`, `apps/cloudflare/`, `apps/node/`, `Dockerfile`, `docker-compose.yml`, `scripts/install-pi.sh` |
| [**WP-6**](./work-packages/WP-6.md) | React + Vite + Tailwind + OpenStreetMap Web UI | Frontend & UX Engineer | **DONE** | `npm run build -w @opentelematics/web` PASS (`tsc --noEmit && vite build`) | `apps/web/` |
| [**WP-7**](./work-packages/WP-7.md) | Final QA, Security Audit, Project Guide & Initial Commit | QA / Security / Tech Writer | **DONE** | Full `build` + `web build` + `typecheck` + 51/51 tests PASS, runtime isolation & security audit PASS | `README.md`, `LICENSE`, `docs/SECURITY_REVIEW.md`, `docs/PROVIDER_GUIDE.md`, `docs/work-packages/` |
| [**WP-8**](./work-packages/WP-8.md) | Core & Storage v1 Extensions (Analytics, Geofences/Tariffs, Alerts & Audit Logs) | System Architect & Core Backend | **DONE** | 11/11 analytics, geofence, alerts & storage tests PASS | `packages/core/src/engine/`, `packages/storage/src/` |
| [**WP-9**](./work-packages/WP-9.md) | Server API v1 Extensions, Portability & Security Hardening | Platform & DevOps Engineer | **DONE** | 7/7 server tests PASS (60/60 total tests passing) | `packages/server/src/app.ts`, `packages/server/src/portability.ts`, `packages/server/src/poller.ts` |
| [**WP-10**](./work-packages/WP-10.md) | Frontend v1 Views & UX Polish (Health, Places, Alerts, Settings & GPX) | Frontend & UX Engineer | **DONE** | `npm run build -w @opentelematics/web` PASS | `apps/web/src/components/HealthView.tsx`, `PlacesView.tsx`, `AlertsView.tsx`, `SettingsView.tsx` |
| [**WP-11**](./work-packages/WP-11.md) | Live Demo E2E Verification, Docs Update & Local Commit | QA / Security / Tech Writer | **DONE** | 15/15 live E2E checks (`http://localhost:4100`) PASS, `typecheck` PASS, 60/60 tests PASS | `docs/work-packages/WP-8.md`–`WP-11.md`, `docs/STATUS.md`, `README.md`, `docs/SECURITY_REVIEW.md` |
| [**WP-12**](./work-packages/WP-12.md) | Core & Storage Geocoder/PATs/Privacy + Smartcar Second Brand Provider | System Architect / Automotive Protocol Engineer | **DONE** | 12/12 Smartcar conformance + 2/2 geocoder + 4/4 crypto + 5/5 storage tests PASS | `packages/provider-smartcar/`, `packages/core/src/engine/geocoder.ts`, `packages/storage/src/` |
| [**WP-13**](./work-packages/WP-13.md) | Server API Extensions (SSE, Charge Curves, PATs, OpenAPI 3.1, Privacy & Hardening) | Platform & DevOps Engineer | **DONE** | 8/8 server tests PASS (OpenAPI 3.1 with 43 paths, PAT auth, receipt & OAuth guards) | `packages/server/src/events.ts`, `packages/server/src/openapi.ts`, `packages/server/src/app.ts` |
| [**WP-14**](./work-packages/WP-14.md) | Frontend v1 Completion (Live SSE, Drive/Charge SVG Charts, PATs/OpenAPI & Privacy UI) | Frontend & UX Engineer | **DONE** | `npm run build -w @opentelematics/web` PASS | `apps/web/src/App.tsx`, `Sidebar.tsx`, `DrivesView.tsx`, `ChargesView.tsx`, `SettingsView.tsx` |
| [**WP-15**](./work-packages/WP-15.md) | Live Demo E2E Verification (v1 Complete), Docs Update & Local Commit | QA / Security / Tech Writer | **DONE** | 12/12 live E2E checks (`http://localhost:4100`) PASS, `typecheck` PASS, 77/77 tests passing across 14 test files | `docs/work-packages/WP-12.md`–`WP-15.md`, `docs/STATUS.md`, `README.md`, `docs/SECURITY_REVIEW.md` |
| [**WP-16**](./work-packages/WP-16.md) | Cloudflare Workers Free-Tier Deployment Readiness & Hardening | Platform & DevOps / Security | **DONE** | `wrangler deploy --dry-run` PASS (`391.23 KiB` / `83.66 KiB` gzip, 0 Node builtin errors), `typecheck` PASS, **80/80 tests passing across 15 test files** | `apps/cloudflare/src/index.ts`, `wrangler.toml`, `migrations/`, `tests/worker.test.ts`, `docs/CLOUDFLARE_DEPLOY.md` |
| [**WP-17**](./work-packages/WP-17.md) | Full Security Remediation Sprint (All Pentest Audit Findings) | Architect / Platform / Frontend | **DONE** | **108/108 tests passing across 16 test files**, D1 `0004` applied, deployed & verified live on Cloudflare Workers | `docs/PENTEST_AUDIT.md`, `packages/core/src/security/url-validator.ts`, `apps/cloudflare/migrations/0004_v1_security_hardening.sql`, `apps/web/public/_headers` |
| **WP-18** | Security Re-Test Closures (PAT Scopes, Lazy Tesla Refresh, 30s SSE Tickets, DO Expiry, OOM Fix) | Platform / Frontend | **DONE** | **110/110 tests passing across 16 test files**, deployed live (`96.74 KiB` gzip) | `docs/PENTEST_RETEST.md`, `packages/server/src/tesla-loader.ts`, `apps/cloudflare/src/vehicle-do.ts` |
| **WP-19** | Vehicle Customization (Custom Name, Tesla Model Silhouettes & Paint Color Picker) | Platform / Frontend | **DONE** | `PATCH /api/vehicles/:id` + `VehicleIcon.tsx` (7 accurate models) verified live on Cloudflare Workers | `apps/web/src/components/VehicleIcon.tsx`, `apps/web/public/vehicles/` |
| **WP-20** | Auto-Tagging Rules & Time-of-Use (TOU) Tariffs | Architect / Platform / Frontend | **DONE** | `auto-tagger.test.ts` + `geofence.test.ts` + `server.test.ts` PASS, D1 `0005` applied | `packages/core/src/engine/auto-tagger.ts`, `migrations/0005_v2_autotag_tou.sql`, `PlacesView.tsx` |
| **WP-21** | Road-Trip Grouping, Weather/Speed Efficiency Matrix & Sentry Cost Report | Architect / Platform / Frontend | **DONE** | `trip-analytics.test.ts` + `server.test.ts` PASS | `packages/core/src/engine/trip-analytics.ts`, `HealthView.tsx` |
| **WP-22** | Odometer Maintenance Tracker, TCO & Printable PDF Tax Report | Architect / Platform / Frontend | **DONE** | `tco.test.ts` + `server.test.ts` PASS, D1 `0006` applied | `packages/core/src/engine/tco.ts`, `MaintenanceView.tsx`, `TaxReportView.tsx` |
| **WP-23** | Expiring "On My Way" Share Links, Driving Heatmap & Year in Review | Architect / Platform / Frontend | **DONE** | `year-review.test.ts` + `server.test.ts` PASS | `share_links`, `/api/share/:token`, `PublicShareView.tsx`, `YearReviewView.tsx` |
| **WP-24** | Weekly/Monthly Digest Notifications & Solar Charging Correlation | Architect / Platform / Frontend | **DONE** | `digest.test.ts` + `server.test.ts` PASS | `packages/core/src/engine/digest.ts`, `AlertsView.tsx`, `ChargesView.tsx` |
| **WP-25** | Direct EU Data Act OEM Provider (`@opentelematics/provider-volvo`) | Protocol Engineer | **DONE** | 12/12 Volvo provider + conformance tests PASS (0 `node:` imports) | `packages/provider-volvo/` |
| **WP-26** | Final Principal Security Audit & Remediation (Post-v2 Review on Gemini Neon High) | Principal Security Auditor / Platform / Frontend | **DONE** | 0 Critical, all 3 High / 6 Medium / 3 Low fixed; **136/136 tests passing across 22 test files**; deployed live | `docs/PENTEST_V2_AUDIT.md`, `packages/server/src/app.ts`, `packages/storage/src/sqlite-storage.ts`, `packages/provider-volvo/` |
| **WP-27** | Opt-In Tesla Supercharger Billing History & PDF Receipt Sync | Protocol / Platform / Frontend | **DONE** | Opt-in `vehicle_charging_cmds` scope, `/api/onboarding/tesla/sync-receipts`, PDF `%PDF-` validation; **138/138 tests passing across 22 test files**; deployed live | `packages/provider-tesla/`, `packages/server/src/tesla-loader.ts`, `TeslaOnboardingView.tsx`, `ChargesView.tsx` |
| **WP-28** | Connect Volvo UI, OAuth Routes & Runtime Provider Loader | Platform / Frontend | **DONE** | `/api/onboarding/volvo/*`, lazy `volvo-loader.ts`, `VolvoOnboardingView.tsx`, **139/139 tests passing**; deployed live | `packages/server/src/volvo-loader.ts`, `VolvoOnboardingView.tsx`, `Sidebar.tsx`, `App.tsx` |
| **WP-29** | Principal Security Audit & Remediation (WP-27 & WP-28) | Principal Security Auditor / Platform / Frontend | **DONE** | 0 Critical, all 3 High / 5 Medium / 4 Low fixed; **139/139 tests passing across 22 test files**; deployed live | `docs/PENTEST_WP27_28_AUDIT.md`, `tesla-loader.ts`, `volvo-loader.ts`, `app.ts`, `provider-tesla/`, `apps/cloudflare/` |
| **MCP WP1–WP6** | Read-only MCP server for AI assistants: AI tokens, unique car names, time zone, tools, `/api/mcp`, UI and docs | Platform / Frontend | **DONE** | PRs #10–#15 | `packages/mcp/`, `docs/MCP.md`, `docs/MCP_DESIGN.md` |
| **Follow-ups** | Rebuilt drives with unknown duration (#16), sign-in and privacy hardening (#17) | Platform | **DONE** | PRs #16–#17 | `packages/core/src/engine/state-machine.ts`, `packages/server/src/app.ts` |
| **Hardening 2026-12-22** | Outbound request guard on Node, one-hour live connections, safe MFA device replacement, PKCE for sign-in, tighter CSP, container and CI pinning, rebuilt charging sessions, review leftovers | Platform / Frontend | **DONE** | 469/469 tests passing | `apps/node/src/guarded-fetch.ts`, `apps/cloudflare/src/vehicle-do.ts`, migrations `0010`–`0011` |
| **BMW step 1** | BMW CarData over REST: device-code sign-in, daily request budget, setup page | Platform / Frontend | **DONE** | Automated tests with a simulated BMW; live values seen on a real 530e | `packages/provider-bmw/`, `packages/server/src/bmw-loader.ts`, `docs/BMW.md` |
| **BMW step 2** | BMW charging history: exact sessions once a day, about 60 days of past charges (BMW's limit), cost from grid energy, progress and import button on BMW Setup | Platform | **DONE, not confirmed on a real car** | Automated tests with a simulated BMW | `packages/server/src/charge-history.ts`, `packages/server/src/charge-cost.ts` |

---

## Locked Product Decisions

1. **License:** AGPL-3.0-or-later
2. **Read-Only Telemetry Only:** No remote commands (`execute`/`wake` omitted), no virtual key pairing, strictly read-only Tesla OAuth scopes (`openid`, `offline_access`, `user_data`, `vehicle_device_data`, `vehicle_location`).
3. **Portal Security:** All `/api/*` endpoints gated by default-deny authentication + **mandatory TOTP MFA (RFC 6238)** + authorization middleware (`requireAuthorized`). Supports **Google OAuth**, **GitHub OAuth**, and local owner login behind pluggable `IdentityProvider` (extensible to OIDC & SAML 2.0). Full RBAC deferred to v2.
4. **Maps:** Free **OpenStreetMap** tiles via Leaflet (zero API key required).
5. **Tax & Receipts:** Charging sessions support manual cost overrides, tax tagging (`business`/`private`/`untagged`), invoice numbers, notes, and receipt attachments (image/PDF). Business-tagged drives match `energyUsedKwh` against actual logged charging costs (`GET /api/vehicles/:id/tax-report` JSON & CSV).
6. **Frontend Stack:** React + Vite + Tailwind CSS SPA served as static assets from Cloudflare Workers and Node.js.
7. **Storage (v1):** SQLite / Cloudflare D1 / Durable Objects SQLite (Node 24 built-in `node:sqlite` locally, zero native `node-gyp`). Postgres deferred to v2+.
8. **Demo Mode:** Public Simulator Demo (`DEMO_MODE=true`) uses `POST /api/auth/demo-login` to issue a real signed session token and pre-seeds 2 multi-brand vehicles (Model Y + Volvo EX40), business/private drives, and priced charging sessions with receipts.

---

## How to Resume in a New Session

1. Read `docs/STATUS.md` and `docs/PRD.md`.
2. Run verification baseline:
   ```bash
   npm run build && npm run typecheck && npm test
   ```
3. Continue from the first work package marked `IN PROGRESS` or `PENDING` in the table above.
4. Update this file whenever a work package changes status.
