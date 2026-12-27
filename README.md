# OpenTelematics

**Open-source, self-hosted, strictly read-only multi-brand vehicle telemetry platform.**  
Monitor drives, charging sessions, battery health, API spend, and tax-deductible business trip energy costs—deployable for **$0/month on Cloudflare Workers Free Tier** or locally on a **Raspberry Pi / VPS with Docker**.

**[Try the live demo](https://moghaffari.github.io/opentelematics/)**: it runs entirely in your browser with simulated cars, no account needed.

> **License:** AGPL-3.0-or-later · **Status:** M0 + MVP + v1 + v2 + Security Hardened (see [docs/STATUS.md](./docs/STATUS.md))

---

## Supported cars

| Brand | Connects through | Status |
|---|---|---|
| **Tesla** | Tesla Fleet API | Working |
| **Volvo** | Connected Vehicle and Energy APIs | Connected: battery, charging, mileage, doors and tyres, no location |
| **BMW, MINI** | BMW CarData | Early: live values worked on one real car, past charges not confirmed yet. See [docs/BMW.md](./docs/BMW.md) |
| **Hyundai, Kia, Genesis** | Vehicle Data API (Bluelink, Kia Connect, Genesis Connected Services), Europe only | New: **not yet tested with a real car**. See [docs/HYUNDAI.md](./docs/HYUNDAI.md) |

All connections use the maker's official service and are read-only. What is shown depends on the brand and model. **Do you have one of the early brands?** Try it with the [BMW](./docs/BMW_TESTING.md) or [Hyundai, Kia and Genesis](./docs/HYUNDAI_TESTING.md) checklist and tell us what works.

---

## Key Features

- **Strictly Read-Only by Design:** Never wakes sleeping vehicles, never sends remote commands, and never mutates car state. Uses read-only Tesla Fleet API OAuth scopes (`openid`, `offline_access`, `user_data`, `vehicle_device_data`, `vehicle_location`) with zero virtual key pairing required. The optional Supercharger receipt sync is off by default; enabling it requests Tesla's `vehicle_charging_cmds` scope, which Tesla requires to read billing history. OpenTelematics only makes `GET` requests with it, but the token itself could be used for charging commands.
- **Multi-Brand Core:** Every brand plugs in through the same strictly read-only `VehicleProvider` contract; see [Supported cars](#supported-cars). A new brand needs only one package (see [docs/PROVIDER_GUIDE.md](./docs/PROVIDER_GUIDE.md)).
- **Dual-Runtime ($0 Cloud or Self-Hosted Pi/VPS):** One TypeScript codebase runs on **Cloudflare Workers Free Tier** (D1 + Durable Object SQLite + KV + Cron) and **Node.js 24+ / Docker** (built-in `node:sqlite` WAL, zero native `node-gyp` compilation).
- **Mandatory MFA + Pluggable SSO:** Default-deny `/api/*` authentication with mandatory **RFC 6238 TOTP MFA** (QR setup + hashed recovery codes), local owner login, and **Google / GitHub OAuth** behind a pluggable `IdentityProvider` (ready for OIDC & SAML 2.0).
- **Passkeys:** Optionally sign in with a face, fingerprint, device PIN or security key instead of a password and code. Add them under **Data & Security**. They need the https address in `PUBLIC_BASE_URL` (or `localhost`); on a plain `http` or IP address, password sign-in still works.
- **Vampire-Drain Safe & API-Cost Governed:** Sleep-aware state machine backs off and stops polling parked vehicles so they sleep normally. Built-in Cost Governor meters every API call, forecasts month-to-date spend against Tesla's monthly credit, and enforces hard budget caps. Set how often cars are checked as a default for all cars or per car: pick a preset (`Frugal`, `Balanced`, `Detailed`) or custom intervals for driving, charging and parked (from 10 s on Node/Docker; from 1 min on Cloudflare, whose cron cannot run more often).
- **Free OpenStreetMap Maps:** Live vehicle tracking and drive route maps powered by Leaflet + OpenStreetMap tiles (zero map API keys, zero external analytics).
- **Charging Receipts & Business Trip Tax Cost Matching:** Log charging tariffs, manual cost overrides, invoice numbers, and receipt attachments (images/PDF). Tag drives and charges as `business` / `private` and generate weighted €/kWh tax cost reports (`JSON` & `CSV`).
- **Battery Health, Geofences/Tariffs, Alerts, Live SSE, Charts, PATs & Privacy (v1):**
  - Live **Server-Sent Events (`/api/events/stream`)** with sidebar connection indicator and instant snapshot/alert updates, also from scheduled checks. On Cloudflare, use the WebSocket `/api/events/ws` instead; the SSE address answers `410` there.
  - Interactive SVG **Drive Telemetry Charts** (Speed, Elevation, SoC) and **DC/AC Charge Curve Charts** (kW vs. SoC), plus **Battery Health & Vampire Drain** analytics (`HealthView`).
  - **OpenStreetMap Geofence Circles** with automatic electricity tariff pricing (`PlacesView`). *(Address lookup via Nominatim is planned; the library code is not yet connected.)*
  - Rule-based **Alerts** (charging complete or stopped early, low battery, left unlocked or open, tire pressure, software update, API budget) sent to Telegram, `ntfy` or a webhook (`AlertsView`).
  - **Personal Access Tokens (`ot_pat_*`)** for read-only REST integrations + machine-readable **OpenAPI 3.1 (`/api/openapi.json`, 55 paths)**.
  - **Location Privacy & Retention** (pause GPS logging, prune old raw coordinates), **GPX 1.1** drive exports, full **JSON backups**, **CSV importer**, and persistent **Security Audit Log** (`SettingsView`).
- **v2 Features (Tax Automation, Analytics, TCO, Privacy Share Links & Digests):**
  - **Vehicle Customization & Accurate Silhouettes:** Custom vehicle names, paint color picker, and 7 pixel-accurate paintable Tesla model silhouettes (`VehicleIcon`).
  - **Auto-Tagging Rules & Time-of-Use (TOU) Tariffs:** Rule-based automatic `business`/`private` drive tagging (geofence + weekday + hour window) with batch re-tagging, plus multi-slot TOU electricity pricing (`PlacesView`).
  - **Advanced Trip Analytics:** Multi-leg Road-Trip grouping, Weather × Speed efficiency matrix, and Sentry Mode cost breakdown (`HealthView`).
  - **Maintenance Tracker, TCO & Printable PDF Tax Report:** Odometer & calendar service reminders, maintenance log, EV-vs-ICE gas savings / cost-per-km TCO (`MaintenanceView`), and one-click print/PDF tax export (`TaxReportView`).
  - **Expiring "On My Way" Share Links & Year in Review:** Expiring live links that hide the position near your saved places (add your home under Places first; otherwise it is not hidden) (`PublicShareView`), plus annual driving stats & Leaflet canvas heatmap (`YearReviewView`).
  - **Weekly/Monthly Digests & Solar Charging Correlation:** Scheduled/on-demand telemetry digests via Webhook, `ntfy` or Telegram (`AlertsView`) and per-session `Solar Share %` tracking (`ChargesView`).
- **AI Assistants over MCP:** Ask Claude, Gemini or a local model (LM Studio, Open WebUI) about your drives, charging, battery and spending through a read-only MCP endpoint (`/api/mcp`). AI answers never contain VINs or IDs, show place names instead of coordinates, and share notes, receipts, locations or exact times only when you switch them on per token (see [docs/MCP.md](./docs/MCP.md)).
- **Built-In Simulator Demo (`DEMO_MODE=true`):** Try the full multi-brand UI (Tesla Model Y + Volvo EX40) with deterministic drives, charges, and tax reports—no car or API key needed.

---

## Architecture Overview

```mermaid
flowchart LR
  subgraph UI["Web SPA (React + Vite + Tailwind + Leaflet/OSM)"]
    DASH["Dashboard / Drives / Charges / Tax / Budget / Onboarding"]
  end

  subgraph Runtimes["Deployment Targets"]
    CF["Cloudflare Workers (D1 + DO-SQLite + KV + Cron)"]
    NODE["Node.js 24 / Docker / Raspberry Pi (node:sqlite WAL)"]
  end

  subgraph Core["@opentelematics/core + @opentelematics/server (Web APIs only)"]
    AUTH["Auth Gate + Mandatory TOTP MFA + Google/GitHub IdP"]
    SM["Sleep-Aware Vehicle State Machine"]
    CG["API Budget & Cost Governor"]
    TAX["Tax Cost Matching Engine"]
  end

  subgraph Providers["Read-Only Provider Plugins"]
    TESLA["@opentelematics/provider-tesla"]
    VOLVO["@opentelematics/provider-volvo"]
    BMW["@opentelematics/provider-bmw"]
    HYUNDAI["@opentelematics/provider-hyundai"]
    SIM["@opentelematics/provider-simulator"]
    NEW["Future: more brands"]
  end

  UI --> Runtimes
  Runtimes --> Core
  Core --> Providers
```

For deep-dive design details, see [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) and [docs/PRD.md](./docs/PRD.md).

---

## Full Project Structure

```text
.
├── .env.example                           # Environment template (secrets, OAuth, demo mode, polling)
├── .gitignore                             # Ignores node_modules, dist, *.tsbuildinfo, .env, *.db, .wrangler
├── Dockerfile                             # Multi-stage Node 26 Alpine image (builds SPA + server, ARM64/AMD64)
├── docker-compose.yml                     # Local / VPS / Raspberry Pi container orchestration with /data volume
├── LICENSE                                # GNU Affero General Public License v3.0 (AGPL-3.0-or-later)
├── package.json                           # Root npm workspaces ("packages/*", "apps/*") & scripts
├── tsconfig.base.json                     # Shared strict TypeScript config (ES2022, ESM, bundler resolution)
├── tsconfig.json                          # Project references across all packages and apps
├── vitest.config.ts                       # Unified Vitest runner configuration
│
├── docs/                                  # Documentation & Governance
│   ├── PRD.md                             # Product Requirements Document & locked decisions
│   ├── ARCHITECTURE.md                    # Hexagonal architecture, dual-runtime strategy & state machine
│   ├── STATUS.md                          # Work-package status tracker (WP-0 through WP-16)
│   ├── SECURITY_REVIEW.md                 # Security & privacy audit report + production hardening guide
│   ├── BMW.md, HYUNDAI.md                 # Setup guides per brand, each with a *_TESTING.md checklist
│   ├── PROVIDER_GUIDE.md                  # Contributor guide for adding new vehicle brands
│   ├── CLOUDFLARE_DEPLOY.md               # Step-by-step Cloudflare Workers Free-Tier deployment guide
│   └── work-packages/                     # Detailed per-work-package completion records (WP-0.md – WP-16.md)
│
├── packages/                              # Reusable Workspace Packages
│   ├── core/                              # @opentelematics/core (100% Web-standard, zero node: imports)
│   │   ├── src/
│   │   │   ├── types/canonical.ts         # Brand-agnostic Vehicle, Snapshot, Drive, Charge, Budget types
│   │   │   ├── ports/provider.ts          # VehicleProvider port & ProviderRegistry
│   │   │   ├── ports/storage.ts           # StorageAdapter, CacheAdapter, RealtimePublisher, Notifier ports
│   │   │   ├── engine/state-machine.ts    # Sleep-aware vehicle state machine & position downsampling
│   │   │   ├── engine/cost-governor.ts    # API call metering, MTD forecasting & budget guardrails
│   │   │   ├── engine/analytics.ts        # Battery capacity/degradation & vampire drain analytics
│   │   │   ├── engine/geofence.ts         # Haversine geofence & electricity tariff matching
│   │   │   ├── engine/geocoder.ts         # Nominatim reverse geocoder (library only, not yet connected)
│   │   │   ├── engine/alerts.ts           # Rule-based alerts evaluator + Webhook / ntfy notifiers
│   │   │   ├── engine/telegram.ts         # Telegram notifier + chat finder
│   │   │   ├── security/crypto.ts         # Web Crypto AES-256-GCM, PBKDF2-SHA256 & HMAC-SHA256 JWTs
│   │   │   ├── security/totp.ts           # Pure Web Crypto RFC 6238 TOTP & hashed recovery codes
│   │   │   └── security/identity-provider.ts # Pluggable IdentityProvider (Google, GitHub, OIDC/SAML hook)
│   │   └── tests/                         # Unit tests (crypto, totp, identity-provider, state-machine, cost-governor)
│   │
│   ├── storage/                           # @opentelematics/storage (Unified SQLite / D1 / DO-SQLite)
│   │   ├── src/
│   │   │   ├── driver.ts                  # SqlDriver interface, D1SqlDriver & DoSqliteSqlDriver (Workers-safe)
│   │   │   ├── node-driver.ts             # NodeSqliteSqlDriver using Node 24 built-in node:sqlite (WAL)
│   │   │   ├── schema.ts                  # Drizzle ORM SQLite schema (vehicles, drives, charges, users, etc.)
│   │   │   ├── migrations.ts              # Idempotent DDL migrations
│   │   │   ├── sqlite-storage.ts          # SqliteStorageAdapter implementing StorageAdapter
│   │   │   ├── index.ts                   # Workers-safe entrypoint
│   │   │   └── node.ts                    # Node-only subpath export (@opentelematics/storage/node)
│   │   └── tests/                         # SQLite storage integration tests
│   │
│   ├── provider-tesla/                    # @opentelematics/provider-tesla (Strictly Read-Only Tesla Fleet API)
│   │   ├── src/
│   │   │   ├── tesla-provider.ts          # Read-only VehicleProvider (GET-only, no wake/commands)
│   │   │   ├── oauth.ts                   # OAuth 2.0 + PKCE S256, read-only scopes & partner registration
│   │   │   ├── keys.ts                    # Web Crypto P-256 keypair generation & .well-known PEM helper
│   │   │   ├── mapper.ts                  # Tesla vehicle_data -> CanonicalSnapshot mapper
│   │   │   ├── regions.ts                 # NA / EU / CN regional Fleet API endpoints
│   │   │   ├── pricing.json               # Versioned Tesla Fleet API pay-per-use pricing model
│   │   │   └── pricing.ts                 # PricingModel loader
│   │   └── tests/                         # Unit + conformance tests
│   │
│   ├── provider-volvo/                    # @opentelematics/provider-volvo (Connected Vehicle & Energy APIs)
│   ├── provider-bmw/                      # @opentelematics/provider-bmw (BMW CarData, also MINI)
│   ├── provider-hyundai/                  # @opentelematics/provider-hyundai (Hyundai, Kia & Genesis)
│   ├── mcp/                               # @opentelematics/mcp (Read-only tools for AI assistants)
│   │
│   ├── provider-smartcar/                 # @opentelematics/provider-smartcar (Library only, not yet connected)
│   │   ├── src/
│   │   │   ├── smartcar-provider.ts       # Read-only VehicleProvider covering ~40 OEM brands (validates G3)
│   │   │   ├── oauth.ts                   # Smartcar OAuth 2.0 read-only helpers
│   │   │   ├── mapper.ts                  # Smartcar payloads -> CanonicalSnapshot mapper
│   │   │   ├── pricing.json               # Versioned Smartcar pricing model
│   │   │   └── pricing.ts                 # PricingModel loader
│   │   └── tests/                         # Unit + conformance tests (12/12 passing)
│   │
│   ├── provider-simulator/                # @opentelematics/provider-simulator (Deterministic Multi-Brand Sim)
│   │   ├── src/
│   │   │   ├── simulator-provider.ts      # Simulates Model Y + EX40 (drive, AC/DC charge, park, sleep)
│   │   │   └── route.ts                   # Deterministic GPS route waypoints
│   │   └── tests/                         # Unit + conformance tests
│   │
│   ├── provider-conformance/              # @opentelematics/provider-conformance (Shared Provider Test Suite)
│   │   └── src/conformance.ts             # runProviderConformanceSuite() validating read-only contract
│   │
│   └── server/                            # @opentelematics/server (Runtime-agnostic Hono REST API)
│       ├── src/
│       │   ├── app.ts                     # Default-deny auth/MFA/PAT/RBAC middleware & all /api/* routes
│       │   ├── {bmw,hyundai}-routes.ts    # Setup pages' API for BMW and Hyundai/Kia/Genesis
│       │   ├── notifications.ts           # Sends alerts and retries failed charging alerts
│       │   ├── passkey-routes.ts          # Passkey (WebAuthn) sign-in and management
│       │   ├── events.ts                  # Live SSE event bus (/api/events/stream)
│       │   ├── openapi.ts                 # Machine-readable OpenAPI 3.1 spec (/api/openapi.json, 55 paths)
│       │   ├── poller.ts                  # Sleep-aware polling orchestrator & Cost Governor enforcement
│       │   ├── tax-report.ts              # Business trip energy cost matching engine
│       │   ├── csv.ts                     # Drives, charges & tax report CSV exporters
│       │   ├── portability.ts             # GPX 1.1 track export, full JSON backup & CSV importer
│       │   ├── demo-seed.ts               # Multi-brand demo data seeder (vehicles, drives, receipts)
│       │   └── types.ts                   # ServerDeps & AuthVariables types
│       └── tests/                         # End-to-end API, MFA, tax report & demo mode tests
│
├── apps/                                  # Deployable Applications
│   ├── web/                               # @opentelematics/web (React 19 + Vite + Tailwind CSS + Leaflet)
│   │   ├── index.html
│   │   ├── vite.config.ts                 # Vite config with /api dev proxy
│   │   └── src/
│   │       ├── App.tsx                    # Top-level app shell, routing & demo controls
│   │       ├── api/client.ts              # Typed REST API client with Bearer token handling
│   │       ├── types.ts                   # Frontend domain types
│   │       ├── utils/format.ts            # Unit, currency & date formatters
│   │       └── components/
│   │           ├── AuthGate.tsx           # Local login, Google/GitHub SSO, Demo login & TOTP QR/MFA gate
│   │           ├── Sidebar.tsx            # Navigation, vehicle switcher, unread badge & live SSE indicator
│   │           ├── DashboardView.tsx      # Capability-driven live vehicle cards & demo action bar
│   │           ├── LeafletMap.tsx         # Free OpenStreetMap map for live position & drive polylines
│   │           ├── DrivesView.tsx         # Drive logbook, route map, Speed/Elevation/SoC SVG charts, GPX & CSV
│   │           ├── ChargesView.tsx        # Charging sessions, kW-vs-SoC SVG charge curve, receipts & CSV
│   │           ├── TaxReportView.tsx      # Weighted €/kWh business trip tax cost report & CSV export
│   │           ├── HealthView.tsx         # Battery capacity/degradation & vampire drain SVG charts
│   │           ├── PlacesView.tsx         # OpenStreetMap geofence circles & electricity tariff manager
│   │           ├── AlertsView.tsx         # Alert rules, event feed, unread badge & Webhook/ntfy/Telegram config
│   │           ├── SettingsView.tsx       # PATs/OpenAPI 3.1, Location Privacy/Retention, JSON/CSV & Audit Log
│   │           ├── BudgetView.tsx         # API Cost Governor dashboard, forecast & polling profiles
│   │           └── *OnboardingView.tsx    # Setup page for each brand (Tesla, Volvo, BMW, Hyundai/Kia/Genesis)
│   │
│   ├── cloudflare/                        # @opentelematics/cloudflare (Cloudflare Workers Entrypoint)
│   │   ├── wrangler.toml.example          # Template: D1, KV, Durable Objects (SQLite), Cron, [env.demo] & Assets config
│   │   ├── migrations/                    # Standard D1 SQL migrations (0001..0003)
│   │   ├── src/
│   │   │   ├── index.ts                   # Worker fetch() (fail-closed secrets, WS Auth/MFA gate) + cron
│   │   │   └── vehicle-do.ts              # VehicleDurableObject (per-vehicle state machine & alarms)
│   │   └── tests/                         # Worker unit tests (fail-closed secrets & WS auth gating)
│   │
│   ├── demo/                              # @opentelematics/demo (static browser demo for GitHub Pages)
│   │   └── src/                           # Runs the real API server + in-memory SQLite inside the page
│   │
│   └── node/                              # @opentelematics/node (Node.js 24 / Docker / Pi Entrypoint)
│       └── src/index.ts                   # Hono Node server, static SPA serving, SQLite init & poll loop
│
└── scripts/
    └── install-pi.sh                      # One-command Raspberry Pi (ARM64) Docker installer
```

---

## Quickstart Guides

### Prerequisites
- **Node.js 24+** (uses built-in `node:sqlite`, no native C++ build tools needed)
- **npm 10+**

### 1. Local Simulator Demo (`DEMO_MODE=true`)

Run the complete multi-brand demo locally in under 2 minutes with zero external API keys:

```bash
# 1. Install dependencies & build all packages + Web SPA
npm install
npm run build
npm run build -w @opentelematics/web

# 2. Configure environment (defaults to DEMO_MODE=true)
cp .env.example .env

# 3. Start the Node.js server (serves API + built Web UI on http://localhost:3000)
DEMO_MODE=true npm start -w @opentelematics/node
```

Open **http://localhost:3000** and click **Launch Simulator Demo** to explore:
- Pre-seeded **Tesla Model Y** and **Volvo EX40** vehicles (the EX40 shows only what the Volvo API reports today: battery, charging, doors and tyres, with no GPS)
- Interactive **Drive / AC Charge / DC Charge / Park / Sleep** simulator controls
- **OpenStreetMap** live position & drive route maps (Model Y)
- **Charging Receipts** & **Business Trip Tax Cost Matching** CSV exports

*(The public demo is `apps/demo`, which needs no server: after `npm run build`, start it with `npm run dev -w @opentelematics/demo`. Pushing to `main` publishes it through `.github/workflows/demo.yml`. In a fork, first choose **GitHub Actions** under **Settings → Pages**.)*

*(Optional: for hot-reloading frontend development, run `npm run dev -w @opentelematics/web` in a second terminal; Vite proxies `/api/*` to `http://localhost:3000`.)*

---

### 2. Cloudflare Workers Free Tier Deploy ($0/month)

Deploy the Worker, D1 database, KV namespace, Durable Object, Cron trigger, and built Web SPA:

```bash
# 1. Build packages and the Web UI bundle (output: apps/web/dist)
npm install
npm run build
npm run build -w @opentelematics/web

# 2. Authenticate with Cloudflare
npx wrangler login

# 3. Create your private config (gitignored), then provision D1 and KV
cp apps/cloudflare/wrangler.toml.example apps/cloudflare/wrangler.toml
npx wrangler d1 create opentelematics
npx wrangler kv namespace create CONFIG_KV

# 4. Paste the generated database_id and kv id into apps/cloudflare/wrangler.toml
#    and replace telemetry.example.com with your own domain.
#    No custom domain? Remove `routes`, set workers_dev = true, and set
#    PUBLIC_BASE_URL to your https://<worker>.<subdomain>.workers.dev URL.

# 5. Set required cryptographic secrets (use `openssl rand -hex 32`)
cd apps/cloudflare
npx wrangler secret put ENCRYPTION_KEY
npx wrangler secret put SESSION_SECRET

# Optional: configure Google / GitHub SSO
# npx wrangler secret put GOOGLE_CLIENT_ID
# npx wrangler secret put GOOGLE_CLIENT_SECRET
# npx wrangler secret put GITHUB_CLIENT_ID
# npx wrangler secret put GITHUB_CLIENT_SECRET

# 6. Deploy!
npx wrangler deploy --env=""
```

> **Note:** D1 migrations run automatically on first request. Visit your deployed URL to create the owner account, enroll your TOTP authenticator app, and complete the read-only Tesla Fleet API setup wizard.

---

### 3. Raspberry Pi / VPS Deploy (Docker)

#### Option A: One-Command Raspberry Pi (ARM64) Script
```bash
git clone https://github.com/moghaffari/opentelematics.git ~/opentelematics
cd ~/opentelematics
./scripts/install-pi.sh
```
The script installs Docker + Compose (if missing), generates random 256-bit `ENCRYPTION_KEY` and `SESSION_SECRET` values in `.env` (`chmod 600`), and launches the container on port `3000` with persistent SQLite storage in a Docker volume. It also generates a `SETUP_TOKEN`, which you need to create the owner account.

#### Option B: Standard Docker Compose (VPS / Home Lab)
```bash
cp .env.example .env
# Edit .env: set DEMO_MODE=false and fill in ENCRYPTION_KEY & SESSION_SECRET
# (generate via: openssl rand -hex 32)

docker compose up -d --build
```

Verify health:
```bash
curl http://localhost:3000/api/health
# {"ok":true,"runtime":"node","demoMode":false,"readOnly":true}
```

> **First start:** whoever creates the first owner account controls the installation. Finish setup immediately, or set `SETUP_TOKEN` in `.env` before exposing the server.

> **Upgrading from a `./data` folder:** data now lives in the `opentelematics-data` Docker volume. Copy an old folder across with `docker compose cp ./data/. opentelematics:/data/` while the container is running, then `docker compose restart`.

> **Settings:** [.env.example](./.env.example) documents every option. Behind a reverse proxy set `TRUST_PROXY=true` (the proxy must send `X-Forwarded-For`; `X-Real-IP` is ignored) and `PUBLIC_BASE_URL`. Webhook and ntfy addresses must be public: names that resolve to a private network are refused; for Google/GitHub sign-in set `PUBLIC_BASE_URL` and `ALLOWED_OAUTH_EMAILS`. Demo Mode uses its own database file, so switching it off starts clean.

> **Production Tip:** Place OpenTelematics behind a TLS reverse proxy (Caddy, Nginx, or Cloudflare Tunnel) so HTTPS is enforced for MFA, OAuth callbacks, and Tesla's `/.well-known/appspecific/com.tesla.3p.public-key.pem` endpoint.

---

## Development & Verification Commands

```bash
npm run build                          # Build all TypeScript workspace packages
npm run build -w @opentelematics/web   # Typecheck & bundle React + Vite SPA
npm run typecheck                      # Full workspace TypeScript check
npm test                               # Run all Vitest unit, storage, provider & server tests
```

---

## Documentation

| Document | Description |
|---|---|
| [docs/STATUS.md](./docs/STATUS.md) | Work-package status tracker and locked product decisions |
| [docs/PRD.md](./docs/PRD.md) | Full Product Requirements Document, personas, cost model & roadmap |
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) | Hexagonal ports & adapters, dual-runtime design & sleep-aware state machine |
| [docs/SECURITY_REVIEW.md](./docs/SECURITY_REVIEW.md) | Security & privacy audit report + production hardening checklist |
| [docs/MCP.md](./docs/MCP.md) | Connecting AI assistants (Claude, Gemini CLI, LM Studio, Open WebUI) over MCP |
| [docs/BMW.md](./docs/BMW.md) | Connecting a BMW or MINI |
| [docs/HYUNDAI.md](./docs/HYUNDAI.md) | Connecting a Hyundai, Kia or Genesis |
| [docs/PROVIDER_GUIDE.md](./docs/PROVIDER_GUIDE.md) | Step-by-step contributor guide to add a new car brand in one package |
| [docs/CLOUDFLARE_DEPLOY.md](./docs/CLOUDFLARE_DEPLOY.md) | Step-by-step Cloudflare Workers Free-Tier deployment & D1 migrations guide |

---

## Contributing & Security

See [CONTRIBUTING.md](./CONTRIBUTING.md) to get started. Please report vulnerabilities privately as described in [SECURITY.md](./SECURITY.md).

## Disclaimer

OpenTelematics is an independent project. It is not affiliated with, endorsed by, or sponsored by Tesla, Volvo Cars, BMW, Hyundai, Kia, Genesis, Pleos, Smartcar, or any other manufacturer or service. Product names, logos, and trademarks belong to their respective owners and are used only for identification. The vehicle illustrations were generated for this project.

---

## License

Copyright (c) 2026 OpenTelematics Contributors.  
Licensed under the **GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)**. See [LICENSE](./LICENSE).
