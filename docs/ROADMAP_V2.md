# OpenTelematics — v2 Product Roadmap (WP-20 → WP-25)

> **Date:** 2026-12-20 · **Owner:** Product Owner / PM
> **Design Principles:** Strictly read-only, Cloudflare Workers Free-Tier safe (10 ms CPU / 128 MB RAM / D1), multi-brand capability-driven, privacy-first.

---

## Sequenced Work Packages

### WP-20 — Auto-Tagging Rules & Time-of-Use (TOU) Tariffs
- **Goal:** Eliminate manual trip tagging and make home charging cost calculation accurate across peak/off-peak electricity rates.
- **Core & Storage:**
  - `AutoTagRule` (`id`, `name`, `tag: 'business' | 'private'`, `startGeofenceId?`, `endGeofenceId?`, `daysOfWeek?: number[]`, `startHour?`, `endHour?`, `priority`, `enabled`).
  - `evaluateAutoTagRules(drive, geofences, rules)` in `packages/core/src/engine/auto-tagger.ts`.
  - Extend `Tariff` with optional `touSchedule?: TouSlot[]` (`{ startHour, endHour, costPerKwh, daysOfWeek? }`) and upgrade `calculateChargeCost` to support TOU time-weighted pricing.
  - Migration `0005_v2_autotag_tou` (`auto_tag_rules` table + `tariffs.tou_schedule_json`).
- **Server & UI:**
  - `GET/POST/DELETE /api/auto-tag-rules` (owner-only), TOU support in `POST /api/tariffs`, automatic execution in `poller.ts` when drives/charges close, plus `POST /api/vehicles/:id/drives/retag` to retroactively apply rules to untagged drives.
  - UI inside `PlacesView.tsx` for managing Auto-Tag Rules and Peak/Off-Peak TOU slots on tariffs.

### WP-21 — Road-Trip Grouping, Weather/Speed Efficiency Matrix & Sentry Cost Report
- **Goal:** Turn raw drives, charges, and parking sessions into actionable EV intelligence with zero extra DB storage.
- **Core:** `packages/core/src/engine/trip-analytics.ts`:
  - `groupRoadTrips(drives, charges, { maxGapHours })`: stitches multi-leg journeys + DC fast-charge stops into Road Trip summaries.
  - `computeEfficiencyMatrix(drives)`: real-world `Wh/km` across outside temperature bands (`<0°C`, `0–10°C`, `10–20°C`, `>20°C`) and average speed bands (`<60`, `60–90`, `90–115`, `>115 km/h`).
  - `computeSentryCostReport(parkingSessions, geofences, weightedCostPerKwh, currency)`: calculates kWh & monetary cost of Sentry Mode per parked location.
- **Server & UI:** `GET /api/vehicles/:id/analytics/advanced` + interactive Road Trips, Efficiency Heatmap, and Sentry Cost cards in `HealthView.tsx`.

### WP-22 — Odometer Maintenance Tracker, TCO & Printable PDF Tax Report
- **Goal:** Track full vehicle ownership costs, automate odometer service reminders, and give accountants a clean printable PDF tax logbook.
- **Core & Storage:** Migration `0006_v2_maintenance_tco` (`maintenance_records`, `maintenance_reminders`). TCO & ICE gas-savings calculator (`packages/core/src/engine/tco.ts`).
- **Server & UI:**
  - `GET/POST/DELETE /api/vehicles/:id/maintenance` & `/reminders`, `GET /api/vehicles/:id/tco`.
  - Dedicated **Maintenance & TCO** tab (`MaintenanceView.tsx`) + **Print / Save PDF** accountant-ready tax report view (`@media print` layout with odometer continuity, business/private split, and receipt appendix) in `TaxReportView.tsx`.

### WP-23 — Expiring "On My Way" Share Links, Driving Heatmap & Year in Review
- **Goal:** Safe live trip sharing for family/friends plus annual EV highlights and route heatmap.
- **Core & Storage:** Migration `0007_v2_share_links` (`share_links` with hashed token, expiry, `fuzzHomeRadiusM`, `revokedAt`).
- **Server & UI:**
  - `GET/POST/DELETE /api/vehicles/:id/share-links` (owner) and public `GET /api/share/:token` (strictly scoped: live masked location + state + SoC only, home-zone fuzzing enforced!).
  - Minimal `/#share/<token>` OpenStreetMap live tracking page.
  - `GET /api/vehicles/:id/year-review?year=` + OpenStreetMap route heatmap & **"Year in Review"** card.

### WP-24 — Weekly/Monthly Digest Notifications & Read-Only Solar Charging Correlation
- **Goal:** Proactive owner summaries and rooftop solar charging attribution.
- **Core & Storage:** `packages/core/src/engine/digest.ts` (weekly/monthly summary formatter) + optional `solar_share_pct` / solar correlation metadata on charging sessions.
- **Server & UI:** `GET/PATCH /api/digests/config`, `POST /api/digests/send`, scheduled cron dispatch, and solar % badge/summary on Charging & Health views.

### WP-25 — Direct EU Data Act OEM Provider (`@opentelematics/provider-volvo`)
- **Goal:** Prove 3rd-brand extensibility with a native European OEM direct API (Volvo Cars Connected Vehicle API — strictly read-only OAuth 2.0).
- **Package:** `packages/provider-volvo` implementing `VehicleProvider` (0 `node:` imports) passing `runProviderConformanceSuite`.
