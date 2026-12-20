# WP-0: Product PRD, Locked Decisions & Git Repository

| Field | Value |
|---|---|
| **Status** | **DONE** |
| **Owner Role** | Product Owner / PM |
| **Date Completed** | 2026-12-19 |

---

## Scope & Goals
- Define the full Product Requirements Document (PRD) for **OpenTelematics**, establishing its differentiation as a strictly **read-only**, **multi-brand**, **API-cost-governed**, **vampire-drain-safe** telemetry platform.
- Lock foundational product decisions so downstream engineering work packages have unambiguous contracts:
  - License: **AGPL-3.0-or-later**
  - Strictly read-only vehicle telemetry (no remote commands, no virtual key pairing, read-only OAuth scopes)
  - Mandatory TOTP MFA + Google/GitHub OAuth (extensible to OIDC & SAML 2.0) on all `/api/*` endpoints
  - Free **OpenStreetMap** tiles via Leaflet (zero map API keys)
  - Charging receipts + business/private trip logbook with weighted €/kWh tax cost matching
  - Dual-runtime target: Cloudflare Workers Free Tier + Raspberry Pi / VPS (Docker)
  - Built-in multi-brand Vehicle Simulator Demo (`DEMO_MODE=true`)
- Initialize Git repository (`main` branch), `.gitignore`, and Work-Package Status Tracker (`docs/STATUS.md`).

## Key Files
- [`docs/PRD.md`](../PRD.md)
- [`docs/STATUS.md`](../STATUS.md)
- [`.gitignore`](../../.gitignore)

## Verification Results
- PRD v0.1 + Locked Decisions v0.2 reviewed and signed off.
- Git repository initialized on `main` with clean ignore rules for `node_modules/`, `dist/`, `*.tsbuildinfo`, `.env`, `*.db`, and `.wrangler/`.

## Next / Follow-Up Notes (v1 / v2)
- Keep `docs/PRD.md` aligned as v1 features (Fleet Telemetry streaming bridge, MQTT/Home Assistant publisher, TeslaMate import) and v2 features (per-vehicle RBAC, Smartcar/OEM providers, Powerwall/solar energy correlation) are scheduled.
