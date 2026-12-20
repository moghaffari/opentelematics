# WP-6: React + Vite + Tailwind + OpenStreetMap Web UI

| Field | Value |
|---|---|
| **Status** | **DONE** |
| **Owner Role** | Frontend & UX Engineer |
| **Date Completed** | 2026-12-19 |

---

## Scope & Goals
- Build `@opentelematics/web`, a responsive React 19 + Vite 6 + Tailwind CSS 4 SPA served statically by both Cloudflare Workers (`[assets]`) and Node.js.
- Implement **AuthGate** (`AuthGate.tsx`) supporting:
  - First-run owner setup, local email/password login, Google & GitHub OAuth buttons, and one-click Simulator Demo login.
  - Mandatory **TOTP MFA** enrollment (with rendered QR code via `qrcode` and downloadable recovery codes) and 6-digit verification gate.
- Implement **Capability-Driven Live Dashboard** (`DashboardView.tsx`) with multi-brand vehicle switcher (`Sidebar.tsx`), read-only telemetry cards (battery, charging, climate, closures/locks, TPMS, software), and Simulator Demo action bar (`Drive`, `AC Charge`, `DC Charge`, `Park`, `Sleep`, `Tick`).
- Integrate free **OpenStreetMap** maps via Leaflet (`LeafletMap.tsx`) for live vehicle markers and drive GPS polylines—requiring zero API keys.
- Implement **Drives Logbook** (`DrivesView.tsx`), **Charging & Tax Receipts** (`ChargesView.tsx` with manual cost override, invoice number, notes, and image/PDF receipt attachment), **Business Trip Tax Cost Report** (`TaxReportView.tsx` with CSV download), **API Cost Governor** (`BudgetView.tsx`), and **Read-Only Tesla Setup Wizard** (`TeslaOnboardingView.tsx`).

## Key Files
- [`apps/web/index.html`](../../apps/web/index.html), [`apps/web/vite.config.ts`](../../apps/web/vite.config.ts), [`apps/web/src/App.tsx`](../../apps/web/src/App.tsx)
- [`apps/web/src/api/client.ts`](../../apps/web/src/api/client.ts), [`apps/web/src/types.ts`](../../apps/web/src/types.ts), [`apps/web/src/utils/format.ts`](../../apps/web/src/utils/format.ts)
- [`apps/web/src/components/AuthGate.tsx`](../../apps/web/src/components/AuthGate.tsx), [`apps/web/src/components/Sidebar.tsx`](../../apps/web/src/components/Sidebar.tsx)
- [`apps/web/src/components/DashboardView.tsx`](../../apps/web/src/components/DashboardView.tsx), [`apps/web/src/components/LeafletMap.tsx`](../../apps/web/src/components/LeafletMap.tsx)
- [`apps/web/src/components/DrivesView.tsx`](../../apps/web/src/components/DrivesView.tsx), [`apps/web/src/components/ChargesView.tsx`](../../apps/web/src/components/ChargesView.tsx)
- [`apps/web/src/components/TaxReportView.tsx`](../../apps/web/src/components/TaxReportView.tsx), [`apps/web/src/components/BudgetView.tsx`](../../apps/web/src/components/BudgetView.tsx), [`apps/web/src/components/TeslaOnboardingView.tsx`](../../apps/web/src/components/TeslaOnboardingView.tsx)

## Verification Results
- `npm run build -w @opentelematics/web` (`tsc --noEmit && vite build`): **PASS** (1,692 modules transformed, production bundle emitted to `apps/web/dist/`).
- Verified zero external analytics scripts and free OpenStreetMap tile URL (`https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png`).

## Next / Follow-Up Notes (v1 / v2)
- Add code-splitting (`manualChunks` for `leaflet` / `lucide-react`) to bring main JS chunk under 500 kB.
- Add PWA manifest + service worker and Web Push notification subscription UI (`AL-1`) in v1.
- Add interactive speed/power/SoC drive charts (`DR-3`) and DC charge curve charts (`CH-3`) in v1.
- Add Playwright E2E browser test suite in CI.
