# PRD: Open Vehicle Telemetry Platform

> **Name:** `OpenTelematics`
> **Status:** v0.3 · **Owner:** Product · **Last updated:** 2026-12-27
> **Initial provider:** Tesla (Fleet API + Fleet Telemetry) · **Built to support:** any OEM or aggregator API

> Sections 1–13 describe the goals and plan. [Implementation status](#implementation-status) shows what exists today.

---

## Implementation Status

Checked against the code on 2026-12-21. IDs refer to the feature tables in §6. "Shipped" means the feature is built in and covered by tests or a manual check with simulated cars; the real-car exit criteria in §11 are tracked separately.

### Shipped

| Area | Features |
|---|---|
| Dashboard | LV-1 vehicle card, LV-2 live map, LV-3 tires, closures and software, LV-4 real-time updates, LV-6 freshness and refresh |
| Drives | DR-2 route maps, DR-5 trip logbook with tax cost matching, DR-6 temperature and speed analytics |
| Charging | CH-1 session detection, CH-2 costs, tariffs and receipts, CH-3 charge curve |
| Health | BH-4 mileage statistics |
| API budget | BG-1 metering, BG-2 forecast, BG-3 polling profiles and custom intervals, BG-4 slow-down and hard cap |
| API | DI-1 REST API with OpenAPI spec and access tokens |
| Security | SE-1 sign-in with mandatory MFA, SE-2 encrypted tokens, SE-4 location privacy, SE-5 audit log |
| Beyond the original plan | AI assistants over MCP (read-only tools, AI tokens with sharing switches, per-place AI names, time zone setting), auto-tagging rules, maintenance tracker and running costs, expiring share links, year in review, weekly and monthly digests, vehicle names and colors |

### Partly done

| ID | Works today | Still missing |
|---|---|---|
| ON-1 | Wizard for keys, partner registration and OAuth | Choosing a deployment target, screenshots |
| ON-2 | Region picked by hand; detection code exists but is not connected | Automatic detection |
| ON-4 | Supercharger billing access is opt-in and explained | Choosing the other scopes |
| ON-5 | `docker compose up`, Raspberry Pi script, Cloudflare guide | "Deploy to Cloudflare" button |
| ON-6 | CSV import, including TeslaMate column names | TeslaMate Postgres dump, TeslaFi format |
| LV-5 | Mixed brands with a vehicle switcher | Overview grid |
| DR-1 | Automatic detection, distance, energy, efficiency | Start and end addresses (needs DR-4) |
| DR-3 | Speed, elevation and SoC charts | Power chart |
| DR-4 | Nominatim library code exists | Connecting it to the app |
| BH-1 | Estimated full range over time | Battery capacity estimate |
| BH-2 | Standby loss per day, Sentry Mode cost | Cabin overheat protection share |
| BH-3 | Software version history | Release notes |
| AL-1 | Webhook, ntfy and Telegram | Web Push, email, Pushover |
| AL-2 | Low battery, unlocked, open door/window/trunk, tire pressure, software update, charge complete, charging stopped | Sentry event |
| AL-3 | Places used for tariffs and auto-tagging | Enter and exit alerts |
| AL-5 | Budget warning and paused alerts | Tesla billing-limit and streaming alerts |
| DI-4 | JSON, CSV and GPX export; CSV import | SQLite file download, restoring from JSON |
| DI-6 | Webhooks for alerts and digests | Webhooks for every event |
| SE-3 | Owner and viewer roles in the API | Inviting people, access per vehicle |

### Not started

- **Streaming:** Fleet Telemetry, the telemetry bridge (§7.4) and BG-5
- **Integrations:** DI-2 MQTT, DI-3 Home Assistant, DI-5 Prometheus
- **Other features:** CH-4 wall-to-battery efficiency, BH-5 service and warranty, AL-4 rule engine, EN-1 Powerwall and solar
- **Platform:** Postgres, installable web app (PWA), imperial units, translations, signed releases and SBOM

### Dropped

ON-3 virtual key pairing, and CH-5 and CH-6 smart and solar charging control. All of them need write access to the car, which conflicts with the read-only goal.

### Providers

| Provider | Status |
|---|---|
| Tesla Fleet API | Connected (poll mode) |
| Volvo Connected Vehicle and Energy API | Connected |
| BMW CarData (BMW, MINI) | Connected over REST; live values seen on one real car, charging history not confirmed yet |
| Vehicle Data API (Hyundai, Kia, Genesis; Europe only) | Connected over REST (2026-12-27); not tested with a real car yet |
| Simulator | Connected in demo mode |
| Smartcar (~40 brands) | Tested library, not connected to the app |

---

## 1. Summary

OpenTelematics is an open-source, self-hostable **read-only** app for **monitoring and analyzing your own vehicle(s)**. It records drives, charging sessions, battery health, efficiency, and location history, with a live dashboard (OpenStreetMap), alerts, and analytics—without ever modifying or triggering actions on the car.

What sets it apart from existing tools (TeslaMate, TeslaLogger, and others):

1. **Brand-agnostic core.** Tesla is the first *provider plugin*, not a hard-coded assumption. Other OEMs (BMW CarData, Mercedes, Hyundai/Kia, Ford, Rivian, Polestar…) or aggregators (Smartcar, High Mobility) plug in through the same provider interface.
2. **Runs at zero infrastructure cost.** It deploys to the **Cloudflare Workers free tier** (D1 / Durable Object SQLite / KV). The **same codebase** also runs on a **Raspberry Pi** or a **VPS** with Docker and local SQLite (Postgres optional).
3. **API-cost aware.** Tesla's Fleet API is now pay-per-use. The product treats your API budget as a first-class resource: you get forecasting, guardrails, and smart polling that keeps a typical owner inside Tesla's monthly free credit.
4. **Vampire-drain safe.** Polling never keeps the car awake.

---

## 2. Problem Statement

| Problem | Today |
|---|---|
| Owners want history, analytics, and automation that the OEM app doesn't offer. | TeslaMate is great but Tesla-only. It needs an always-on server with Postgres and Grafana, so it's heavy for a Pi and costly to host. |
| Tesla moved from the free unofficial Owner API to the **paid Fleet API**. | Naive polling (TeslaMate-style) burns money and wakes the car. Many users don't know their real cost. |
| Multi-brand households (e.g. a Tesla plus an Ioniq) | They need one app per brand. |
| Privacy | Paid SaaS services (Tessie, Teslemetry) hold your location history. |

---

## 3. Goals & Non-Goals

### Goals
- **G1:** A single owner can be up and running in **under 15 minutes** on Cloudflare, or in **under 10 minutes** on Docker.
- **G2:** A typical single-car owner runs for **$0/month infra** and **≤ Tesla's monthly API credit** (see §8 cost model).
- **G3:** Provider abstraction is good enough that a second brand can be added **without changes to core, storage, or UI**, only a new provider package.
- **G4:** Data is portable. Users can export everything and import from TeslaMate.
- **G5:** Security by default: tokens encrypted at rest, single-owner authentication, no telemetry sent back to the project.

### Non-Goals (v1)
- **Remote vehicle control / commands.** OpenTelematics is strictly **read-only** by design. It never locks/unlocks doors, changes climate, starts/stops charging, or modifies vehicle state. This keeps the app safe, simplifies Tesla onboarding (no virtual key pairing or command scopes needed), and minimizes attack surface.
- Multi-tenant SaaS hosting for strangers. It's built for owners and families, though small fleets of up to ~20 cars should work.
- Native mobile apps. We ship a responsive web app and PWA instead.
- Reverse-engineered or unofficial APIs as a default. Community provider plugins may use them, but they get a clear flag.
- Replacing Grafana for power users. We expose data for it (§6.9) rather than rebuilding it.

---

## 4. Personas

| Persona | Description | Primary hosting |
|---|---|---|
| **Hobbyist Owner** ("Sara") | One Tesla, wants drive and charge logs and cost tracking. Not a sysadmin. | Cloudflare free tier |
| **Home-Labber** ("Alex") | Already runs Home Assistant on a Pi. Wants real-time streaming and MQTT. | Raspberry Pi / Docker |
| **Multi-brand Family** ("The Müllers") | Tesla Model Y plus a Hyundai Ioniq 5. Wants one dashboard. | VPS |
| **Small Fleet Operator** ("Omar") | 5–20 company cars. Wants mileage logbooks, charging reimbursement, and geofences. | VPS |
| **Contributor** ("Dev") | Wants to add support for their own brand. | Local dev |

---

## 5. Tesla API Landscape (what we build on)

### 5.1 Access model
- **Developer app registration** at developer.tesla.com. Tesla does **partner registration** per region (NA/APAC, EU, China). The app must host its public key at `https://<domain>/.well-known/appspecific/com.tesla.3p.public-key.pem`.
- **OAuth 2.0 (Authorization Code + PKCE)** through Tesla's auth server, with refresh tokens (`offline_access`).
- **Read-only scopes** we request (all granular and optional):
  `openid`, `offline_access`, `user_data`, `vehicle_device_data`, `vehicle_location` *(no `vehicle_cmds` or virtual key pairing; `vehicle_charging_cmds` only for the opt-in Supercharger receipt sync)*.

> [!NOTE]
> **Bring-your-own-app model.** Every self-hoster registers **their own Tesla developer app**, so they get their own monthly credit and their own data relationship with Tesla. The project ships a guided setup wizard for this (§6.1). There is no shared project-wide client ID.

### 5.2 Data channels

| Channel | What it is | Pricing (Tesla, pay-per-use) | Use in product |
|---|---|---|---|
| **Fleet API: `vehicle_data`** | REST snapshot of charge, climate, drive, vehicle state, location, config | ~$1 per 500 requests | Poll mode (default on Cloudflare) |
| **Fleet API: `wake_up`** | Wakes a sleeping vehicle | ~$1 per 50 requests (most expensive) | Not used (read-only product) |
| **Fleet API: `vehicles` / list** | Online/asleep state, metadata | Cheap/free tier of calls | Sleep-aware scheduler heartbeat |
| **Fleet API: commands** | Charge, climate, locks, trunk, sentry, windows, navigation share, etc. | ~$1 per 1,000 | Not used (read-only product) |
| **Fleet Telemetry (streaming)** | Car pushes chosen signals over **mTLS WebSocket** to your server at configurable intervals | ~$1 per 150,000 signals | Stream mode (Pi/VPS, or Cloudflare with a bridge), planned |
| **Other endpoints** | Charging history (Supercharger invoices), nearby charging sites, release notes, service data, warranty, options, fleet status, `fleet_telemetry_errors` | Varies | Enrichment |
| **Energy endpoints** | Powerwall / Solar `live_status`, history, backup reserve, operation mode | Varies | Phase 3: home-energy correlation |

Tesla gives each developer account a **monthly usage credit (~$10)**. Accounts default to a **$0 billing limit**, and if the limit is hit, streaming configs are removed. The product must detect and surface this state.

> [!IMPORTANT]
> **Platform constraint.** Fleet Telemetry needs a server that terminates **mTLS at layer 4** and validates the vehicle's Tesla-issued client certificate. **Cloudflare Workers, orange-cloud proxying, and Cloudflare Tunnel cannot do this.** So the Cloudflare deployment uses **Poll mode** by default. It can optionally accept streaming through a **Telemetry Bridge** (§7.4) or a third-party relay (e.g. Teslemetry webhook/SSE).

*Prices change. The cost engine reads a versioned `pricing.json` per provider rather than hard-coding values.*

---

## 6. Features

Priority uses **MoSCoW**. Phase: **MVP** → **v1** → **v2+**.

### 6.1 Onboarding & Setup
| ID | Feature | Priority | Phase |
|---|---|---|---|
| ON-1 | **Setup wizard**: pick a deployment target, create the Tesla developer app (step-by-step with screenshots), generate a keypair, auto-serve the `.well-known` public key, run partner registration, then OAuth login | Must | MVP |
| ON-2 | Region auto-detection (NA/EU/CN Fleet API base URLs) | Must | MVP |
| ON-3 | ~~Virtual key pairing flow~~ Dropped: not needed for read-only access | Won't | n/a |
| ON-4 | Scope selection with plain-language explanations ("Location: needed for drive maps") | Should | MVP |
| ON-5 | One-click deploy: "Deploy to Cloudflare" button, `docker compose up`, Pi image / install script | Must | MVP |
| ON-6 | Import from **TeslaMate** (Postgres dump) and TeslaFi CSV | Should | v1 |

### 6.2 Live Vehicle Dashboard
| ID | Feature | Priority | Phase |
|---|---|---|---|
| LV-1 | Vehicle card: state (driving / charging / parked / asleep / offline), SoC, range, odometer, location, inside/outside temp, lock and sentry state, last-seen | Must | MVP |
| LV-2 | Live map with current position and heading | Must | MVP |
| LV-3 | Tire pressure (TPMS), door/window/trunk/frunk open state, software version, pending update | Should | MVP |
| LV-4 | Real-time updates through WebSocket/SSE (Durable Object on CF, native WS on Node) | Should | v1 |
| LV-5 | Multi-vehicle overview grid, mixed brands | Must | v1 |
| LV-6 | Data freshness indicator plus a "refresh now" button (never wakes the car) | Must | MVP |

### 6.3 Drive Logging
| ID | Feature | Priority | Phase |
|---|---|---|---|
| DR-1 | Automatic drive detection (shift state / speed), start/end address, distance, duration, energy used, efficiency (Wh/km) | Must | MVP |
| DR-2 | Route map per drive (GPS track; density depends on mode, sparse in poll mode and dense in stream mode) | Must | MVP |
| DR-3 | Speed, power, elevation, and SoC charts per drive | Should | v1 |
| DR-4 | Reverse geocoding (pluggable: Nominatim / OSM default, self-hosted optional) | Should | MVP |
| DR-5 | Tagging and **business/private trip logbook** with CSV export, **matched against logged charging costs & receipts** to calculate the **actual tax-relevant energy cost** per business trip (`drive.energyUsedKwh × weighted €/kWh from charging sessions`), with downloadable tax summary CSV | Must | MVP |
| DR-6 | Efficiency vs. temperature / speed analytics | Could | v2 |

### 6.4 Charging
| ID | Feature | Priority | Phase |
|---|---|---|---|
| CH-1 | Automatic charge session detection: start/end SoC, kWh added, max power, AC/DC, duration, location | Must | MVP |
| CH-2 | **Cost tracking & Tax Receipts**: per-location tariffs, time-of-use tariffs, manual cost entry/override, **business/private tax tagging**, **receipt attachment** (image/PDF upload or receipt link + invoice number & notes), and **CSV tax/reimbursement export**; Supercharger cost pulled from Tesla charging history | Must | MVP |
| CH-3 | Charge curve chart (kW vs. SoC) for DC sessions | Should | v1 |
| CH-4 | Charging efficiency (wall kWh vs. battery kWh) when wall meter data is available (MQTT / HA) | Could | v2 |
| CH-5 | ~~Dynamic-tariff smart charging~~ Dropped: starting or stopping a charge needs write access | Won't | n/a |
| CH-6 | ~~Solar surplus charging control~~ Dropped: setting charging amps needs write access. The solar share of a session can be recorded instead. | Won't | n/a |

### 6.5 Battery & Vehicle Health
| ID | Feature | Priority | Phase |
|---|---|---|---|
| BH-1 | Estimated battery capacity / degradation over time (from rated range at 100% and charge data) | Must | v1 |
| BH-2 | Vampire drain report (SoC lost while parked per day, plus the share caused by sentry or cabin overheat protection) | Should | v1 |
| BH-3 | Software update history and release notes | Should | v1 |
| BH-4 | Mileage statistics (monthly/yearly), lifetime totals | Must | MVP |
| BH-5 | Service / warranty info where the API provides it | Could | v2 |

### 6.6 Remote Commands (Out of Scope — Read-Only Product)
OpenTelematics is **read-only** and does not send write/control commands to vehicles. The provider contract keeps `execute?` optional so the core remains strictly read-only in the UI and API.

### 6.7 Alerts & Automations
| ID | Feature | Priority | Phase |
|---|---|---|---|
| AL-1 | Notification channels: Web Push, email, Telegram, ntfy, Pushover, generic webhook | Must (Push + 1 other) | v1 |
| AL-2 | Built-in alerts: car left unlocked, window/trunk open while parked, charging stopped unexpectedly, charge complete, SoC below threshold, TPMS warning, software update available, sentry event | Must | v1 |
| AL-3 | Geofences (home, work) with enter/exit triggers; label charge and drive locations | Should | v1 |
| AL-4 | Simple rule engine: *if* [event/condition] *then* notify, e.g. "If arriving home and SoC < 50% → remind me to plug in" | Could | v2 |
| AL-5 | **API budget alerts**: projected monthly cost > X, approaching billing limit, streaming config removed by Tesla | Must | MVP |

### 6.8 API Budget & Cost Governor (key differentiator)
| ID | Feature | Priority | Phase |
|---|---|---|---|
| BG-1 | Meter every outbound provider call by type (data / wake / command / signal) | Must | MVP |
| BG-2 | Month-to-date spend, end-of-month forecast, comparison with the monthly credit | Must | MVP |
| BG-3 | **Polling profiles**: *Frugal* (default, stays within credit), *Balanced*, *Detailed*, or *Custom* intervals for driving, charging and parked, each showing its estimated monthly cost. Set as a default for all cars or per car. | Must | MVP |
| BG-4 | Hard budget cap: auto-degrade polling frequency, then pause, before the user's cap is exceeded | Must | MVP |
| BG-5 | Streaming signal designer: choose signals and intervals, and see the estimated signals/month and $ | Should | v1 |

### 6.9 Data, Integrations & API
| ID | Feature | Priority | Phase |
|---|---|---|---|
| DI-1 | Public REST API (OpenAPI spec) with personal access tokens | Must | v1 |
| DI-2 | **MQTT publisher** (TeslaMate-compatible topic layout for drop-in Home Assistant use) on Pi/VPS | Should | v1 |
| DI-3 | Home Assistant integration (MQTT discovery first, native integration later) | Should | v1 |
| DI-4 | Full export (JSON/CSV/GPX for drives, SQLite file download) and import | Must | v1 |
| DI-5 | Prometheus `/metrics` and documented SQL schema for Grafana users | Could | v2 |
| DI-6 | Outbound webhooks for every domain event | Should | v1 |

### 6.10 Security, Users & Admin
| ID | Feature | Priority | Phase |
|---|---|---|---|
| SE-1 | **All-API Auth, Authorization & Mandatory MFA**: Every API route (outside login/OAuth bootstrap, `/api/health`, and Tesla `.well-known` key) is gated by authentication, **mandatory MFA** (TOTP RFC 6238 with QR setup & hashed recovery codes), and authorization middleware. Supports **Google OAuth**, **GitHub OAuth**, or local owner account behind a pluggable `IdentityProvider` interface (extensible to OIDC & **SAML 2.0**). A passkey that checks the user (face, fingerprint or PIN) counts as both factors and signs in directly. | Must | MVP |
| SE-2 | Provider tokens and private keys **encrypted at rest** (AES-GCM, key from Worker secret / env var) | Must | MVP |
| SE-3 | **Simple RBAC** (deferred to v2): Owner / Viewer roles with per-vehicle grants for family or small-fleet sharing | Could | v2 |
| SE-4 | Location privacy: data retention policy, home-zone fuzzing on shared views, "pause location logging" | Should | v1 |
| SE-5 | Audit log for logins, MFA events, and settings changes | Must | MVP |

### 6.11 Energy (Tesla Powerwall / Solar)
| ID | Feature | Priority | Phase |
|---|---|---|---|
| EN-1 | Powerwall/solar live status and history, correlated with car charging | Could | v2 |

---

## 7. Architecture Requirements

### 7.1 Principles
- **One codebase, many runtimes.** TypeScript, built on Web-standard APIs (`fetch`, `crypto.subtle`, `WebSocket`). Core code imports **no** runtime-specific modules.
- **Ports & adapters (hexagonal).** Core domain logic depends on interfaces for *Provider*, *Storage*, *Scheduler*, *KV/Cache*, *Realtime*, *Notifier*, *Secrets*.
- **Canonical data model.** Providers translate their payloads into a brand-neutral model. The UI and analytics only ever see that model.

```mermaid
flowchart LR
  subgraph Providers
    T["Tesla Fleet API"]
    TT["Tesla Fleet Telemetry"]
    X["Other providers: Volvo / BMW / Hyundai, Kia, Genesis ..."]
  end
  subgraph Core["Core (runtime-agnostic)"]
    PI["Provider Interface + Capabilities"]
    SM["Vehicle State Machine (drive / charge / park / sleep)"]
    SCH["Sleep-aware Scheduler + Cost Governor"]
    EV["Domain Events"]
    AN["Analytics (drives, charges, health)"]
  end
  subgraph Adapters
    ST["Storage: D1 | DO-SQLite | SQLite | Postgres"]
    RT["Realtime: Durable Object WS | Node WS"]
    NO["Notifiers / MQTT / Webhooks"]
  end
  T --> PI
  TT --> PI
  X --> PI
  PI --> SM --> EV --> AN
  SCH --> PI
  EV --> NO
  AN --> ST
  SM --> RT
  UI["Web UI / PWA + REST API"] --> Core
```

### 7.2 Provider Abstraction (multi-brand contract)

```ts
interface VehicleProvider {
  id: string;                       // "tesla-fleet", "smartcar", "bmw-cardata"
  auth: AuthStrategy;               // oauth2-pkce | api-key | username-password(flagged)
  capabilities(v: VehicleRef): Capability[];   // e.g. "location", "charge.control", "stream", "climate"
  listVehicles(): Promise<VehicleInfo[]>;
  getOnlineState(v): Promise<"online" | "asleep" | "offline">;   // must NOT wake
  getSnapshot(v, opts): Promise<CanonicalSnapshot>;
  wake?(v): Promise<void>;
  execute?(v, cmd: CanonicalCommand): Promise<CommandResult>;
  stream?: StreamingSupport;        // push ingestion (webhook, WS, MQTT, bridge)
  pricing?: PricingModel;           // feeds the cost governor
}
```

- **Capabilities are explicit.** The UI renders features based on capabilities, never on brand.
- **Canonical entities:** `Vehicle`, `Snapshot` (battery, charging, climate, location, closures, tires, software), `Position`, `Drive`, `ChargeSession`, `ParkingSession`, `Command`, `Event`, `ApiUsage`.
- Brand-specific extras live in a typed `extensions` bag so no data is lost.
- **Candidate future providers:** Smartcar (covers ~40 brands with one integration), Mercedes-Benz, Ford, VW Group, Polestar, Rivian, plus a generic **OBD-II / ABRP-style MQTT** provider for cars without APIs. BMW/MINI and Hyundai/Kia/Genesis were on this list and are now connected (see [Providers](#providers)).

### 7.3 Deployment Targets

| Capability | ☁️ Cloudflare (Free) | 🍓 Raspberry Pi | 🖥️ VPS |
|---|---|---|---|
| Runtime | Workers (Hono app) | Node.js 24+ in Docker | Node.js 24+ in Docker |
| Primary DB | **D1** (SQLite) | SQLite (WAL) | SQLite (WAL); Postgres planned |
| Live state / realtime | **Durable Object (SQLite-backed)** per vehicle: holds the state machine, WebSocket fan-out, and alarms | In-process | In-process |
| Config / token cache | **KV** (read-heavy only) | SQLite table | SQLite / Redis optional |
| Scheduling | Cron Triggers + DO alarms | In-process scheduler | In-process scheduler |
| Data mode | **Poll**; Stream via bridge or relay planned | **Poll**; Stream planned (bundled fleet-telemetry container) | **Poll**; Stream planned |
| MQTT | ✗ (webhooks instead) | Planned | Planned |
| Infra cost | $0 | Electricity | ~$4–6/mo |

### 7.4 Telemetry Bridge (optional, for Cloudflare users who want streaming)
A small container (Tesla's `fleet-telemetry` plus a forwarder) on any Pi or VPS. It terminates mTLS and **batches** signals before POSTing them to the Worker, e.g. every 30–60 s. Batching protects the Workers request limit and D1 write quota. Third-party relays (Teslemetry) are a supported alternative provider.

### 7.5 Cloudflare Free-Tier Budget (design constraints)

| Resource | Free limit (approx.) | Design rule |
|---|---|---|
| Worker requests | 100k/day, 10 ms CPU/request | Batch ingestion. Keep heavy analytics in incremental aggregation, not request-time computation. |
| D1 | 500 MB/DB, 5 GB/account; ~100k rows written/day, ~5M rows read/day | Downsample positions (e.g. keep 1 point per 15 s or per 50 m while driving). Store aggregates. Retention policy for raw points. Shard per-year DBs if needed. |
| KV | 100k reads/day, **1k writes/day** | **Never write telemetry to KV.** Use it only for config and caching. |
| Durable Objects (SQLite) | 100k requests/day, 5 GB | One DO per vehicle. Hibernatable WebSockets. |
| Cron Triggers | A few per account, 1-minute granularity | One dispatcher cron. Per-vehicle cadence through DO alarms. |

**Target:** 1–3 vehicles comfortably within free limits for **≥ 5 years of history** at default downsampling.

### 7.6 Sleep-Aware State Machine (core logic)
States: `asleep → online/parked → driving → parked`, and `parked ↔ charging`.
- While **asleep/offline**: check only the non-waking vehicle list (cheap). **Never** call `vehicle_data` or `wake_up`.
- While **parked & online**: back off data requests (1, 2, 5, then 10 minutes), then **stop requesting data** for a quiet window (20 minutes by default, configurable from 15 minutes to 2 hours) so the car can fall asleep. During that window, only the free status check that doesn't wake the car runs. One data request follows, and the window starts again. This is the lesson learned from TeslaMate's vampire-drain issues.
- **Activity missed during a quiet window** is rebuilt from the change in odometer and battery level, and marked as approximate.
- While **driving / charging**: poll according to the selected profile, or rely on the stream.
- Every polling decision goes through the **Cost Governor** first.

---

## 8. Cost Model (illustrative, single Tesla, poll mode)

| Profile | Driving | Charging | Parked/online | Est. `vehicle_data` calls/mo | Est. Tesla cost/mo |
|---|---|---|---|---|---|
| **Frugal** (default) | every 2 min | every 5 min | backoff, then every 20 min while awake | ~2,700 | ~$5.50 (within the ~$10 credit) |
| **Balanced** | every 1 min | every 2 min | same | ~5,200 | ~$10.30 |
| **Detailed** | every 30 s | every 1 min | same | ~9,700 | ~$19.30 |
| **Custom** | 10 s–10 min | 10 s–1 h | backoff, then every 15 min–2 h | shown in the app | shown in the app |

On Cloudflare, cron runs at most once a minute, so 1 minute is the shortest interval there and *Detailed* checks a driving car every minute instead of every 30 seconds.

The stream-mode estimate assumes ~15 signals at 10–30 s intervals while driving and charging, and is typically **cheaper and more detailed** than aggressive polling. *Assumptions per day: 1.5 h driving, 2 h charging, 4 parking stops and 2 h parked but awake. The in-app estimator replaces this table.*

---

## 9. Non-Functional Requirements

| Area | Requirement |
|---|---|
| **Performance** | Dashboard TTI < 2 s on 4G. Live updates < 5 s from ingestion (stream mode). |
| **Footprint** | Pi image runs on a Pi 4 / 2 GB (Pi 3B+ best-effort) with < 300 MB RAM excluding the optional fleet-telemetry container. |
| **Reliability** | Token refresh with retry and backoff. Idempotent ingestion. No data loss across Worker restarts (DO durable storage). |
| **Security** | OWASP ASVS L2 for the web app. Secrets never logged. CSP headers. Dependency scanning. Signed releases and SBOM. |
| **Privacy** | No analytics or telemetry sent to the project. Location data never leaves the user's deployment except to the geocoder they configured. GDPR-friendly export and delete. |
| **Accessibility** | WCAG 2.1 AA. |
| **i18n** | English first. Metric/imperial units. Locale-aware formats. Community translations. |
| **Compatibility** | Tesla Models S/3/X/Y/Cybertruck. Fleet Telemetry needs firmware that supports it. |
| **Testability** | Provider **simulator/mock** (replays recorded drives) so contributors can develop without a car or API cost. Conformance test suite every provider must pass. |

---

## 10. Success Metrics

| Metric | Target (12 months after v1) |
|---|---|
| Median time-to-first-data (fresh install) | < 15 min |
| % of installs on Frugal profile staying within the Tesla credit | > 90% |
| Vampire drain caused by the app | ≈ 0 (car sleeps normally on > 95% of parked nights) |
| GitHub stars / active installs (opt-in ping only) | 2k / 1k |
| Non-Tesla providers merged | ≥ 2 (e.g. Smartcar + one OEM) |
| External contributors | ≥ 25 |

---

## 11. Release Plan

| Milestone | Scope | State |
|---|---|---|
| **M0** | Core model, provider interface, storage adapters, simulator | Built |
| **MVP** | Tesla poll mode, Cloudflare and Docker, dashboard, drives, charges, cost governor | Built, apart from the gaps listed under [Implementation status](#implementation-status) |
| **v1** | Alerts, geofences, battery health, sharing; streaming, MQTT/Home Assistant and full TeslaMate import | Streaming and MQTT/Home Assistant not started, the rest shipped or partly done |
| **v2+** | Second brand, trip analytics; rule engine, energy data, Postgres | Volvo, BMW and Hyundai/Kia/Genesis are connected and trip analytics shipped, the rest not started |

**Next up (proposed):** place names for drives (DR-4), arrival and departure alerts, then streaming. Smartcar is on hold.

Exit criteria (the MVP one has not been confirmed yet):

| Milestone | Exit criteria |
|---|---|
| **M0** | Simulator drives a full day. Same tests pass on Workers (Miniflare) and Node. |
| **MVP** | Real Tesla logs drives and charges for 2 weeks on both CF and Pi with no vampire-drain regressions, staying within the credit. |
| **v1** | Stream mode is stable. HA users can replace TeslaMate MQTT 1:1. |
| **v2** | A non-Tesla provider ships without core changes (validates G3). |

---

## 12. Risks & Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Tesla changes pricing or terms, or revokes access for open-source apps | High | BYO developer app per user. Versioned pricing config. Support third-party relays as alternative providers. |
| Fleet Telemetry can't run on Workers (mTLS/L4) | Medium | Poll mode default on CF. Optional bridge. Clear docs. |
| Cloudflare free-tier limits change | Medium | Storage adapter abstraction. Downsampling knobs. Paid plan ($5) documented as an upgrade path. |
| D1 write quota exhausted by streaming | Medium | Batching in the bridge. Downsampling. Per-vehicle DO buffers flushed in bulk. |
| Users accidentally overspend | High (trust) | Cost governor hard caps (BG-4). Conservative defaults. |
| Location data leak | High | Encryption, auth by default, security review before v1. Share links expire and blur the position near saved places. The public demo has simulated cars only. |
| Multi-brand abstraction leaks Tesla-isms | Medium | Design the canonical model against 2–3 OEM API docs now. Build the second provider early (v2). |

---

## 13. Decisions Locked

1. **License:** **AGPL-3.0** (protects against closed-source SaaS forks, matching TeslaMate).
2. **UI stack:** **React + Vite + Tailwind CSS** SPA served as static assets from Workers and Node, with built-in charts/maps.
3. **Storage (v1):** **SQLite / Cloudflare D1 / Durable Objects SQLite** only for MVP & v1; Postgres deferred to v2+ based on demand.
4. **Third-party relays:** Deferred to v2+; MVP focuses on direct Tesla Fleet API (poll mode) + Simulator.
5. **Small-fleet scope:** Committed for v1 (business/private trip logbooks, charging reimbursement exports).
6. **Public demo:** A [static demo](https://moghaffari.github.io/opentelematics/) runs the real app with simulated cars entirely in the visitor's browser. Changes are gone on reload. Self-hosters can also use `DEMO_MODE=true`.
7. **Name:** `OpenTelematics` (package scope `@opentelematics/*`).

---

## Appendix A: Tech Stack
- **Language:** TypeScript (strict), npm workspaces
- **HTTP framework:** Hono (runs on Workers, Node.js and in the browser demo)
- **Storage:** Drizzle schema on SQLite: Cloudflare D1, Durable Object SQLite, Node's built-in `node:sqlite`, and sql.js in the browser demo
- **Packages:** `core`, `storage`, `server`, `provider-tesla`, `provider-volvo`, `provider-bmw`, `provider-hyundai`, `provider-smartcar`, `provider-simulator`, `provider-conformance`
- **Apps:** `cloudflare`, `node`, `web`, `demo`
- **Testing:** Vitest and the provider conformance suite
- **Distribution:** Docker image built from the repository, Raspberry Pi install script, Cloudflare guide, GitHub Pages demo

## Appendix B: Canonical Signal Mapping (Tesla, excerpt)

| Canonical field | Tesla `vehicle_data` | Tesla Fleet Telemetry signal |
|---|---|---|
| `battery.soc` | `charge_state.battery_level` | `Soc` / `BatteryLevel` |
| `battery.rangeKm` | `charge_state.battery_range` (mi) | `EstBatteryRange` / `RatedRange` |
| `charging.powerKw` | `charge_state.charger_power` | `ACChargingPower` / `DCChargingPower` |
| `charging.state` | `charge_state.charging_state` | `DetailedChargeState` |
| `drive.speed` | `drive_state.speed` | `VehicleSpeed` |
| `drive.gear` | `drive_state.shift_state` | `Gear` |
| `location` | `drive_state.latitude/longitude/heading` | `Location`, `GpsHeading` |
| `odometerKm` | `vehicle_state.odometer` (mi) | `Odometer` |
| `climate.insideTemp` | `climate_state.inside_temp` | `InsideTemp` |
| `closures.locked` | `vehicle_state.locked` | `Locked` |
| `tires.pressure.*` | `vehicle_state.tpms_pressure_*` | `TpmsPressureFl/Fr/Rl/Rr` |
| `software.version` | `vehicle_state.car_version` | `Version` |

*Exact signal names must be validated against Tesla's current `vehicle_data.proto` during M0.*
