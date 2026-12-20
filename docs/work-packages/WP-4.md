# WP-4: Read-Only Tesla Provider, Vehicle Simulator & Conformance Suite

| Field | Value |
|---|---|
| **Status** | **DONE** |
| **Owner Role** | Automotive Protocol Engineer |
| **Date Completed** | 2026-12-19 |

---

## Scope & Goals
- Build `@opentelematics/provider-tesla` implementing the strictly **read-only** `VehicleProvider` contract:
  - GET-only Fleet API client (`listVehicles`, sleep-safe `getOnlineState`, `getSnapshot`), intentionally omitting `wake` and `execute`.
  - OAuth 2.0 + PKCE (`S256`) helpers strictly scoped to read-only scopes (`openid`, `offline_access`, `user_data`, `vehicle_device_data`, `vehicle_location`) plus partner account registration.
  - Web Crypto ECDSA P-256 keypair generator for `/.well-known/appspecific/com.tesla.3p.public-key.pem`.
  - Regional endpoint routing (`na`, `eu`, `cn`), canonical snapshot mapper (`mapper.ts`), and versioned `pricing.json`.
- Build `@opentelematics/provider-simulator` providing a deterministic multi-brand simulator (**Tesla Model Y** + **Hyundai Ioniq 5**) supporting `drive`, `charge_ac`, `charge_dc`, `park`, `sleep`, and `tick` transitions over a realistic GPS route—enabling local dev and public demo mode at $0 API cost.
- Build `@opentelematics/provider-conformance` exposing `runProviderConformanceSuite()` to validate any provider's metadata, read-only guarantee (`execute === undefined`, `wake === undefined`), non-waking `getOnlineState`, and bounded `CanonicalSnapshot` output.

## Key Files
- [`packages/provider-tesla/src/tesla-provider.ts`](../../packages/provider-tesla/src/tesla-provider.ts)
- [`packages/provider-tesla/src/oauth.ts`](../../packages/provider-tesla/src/oauth.ts), [`packages/provider-tesla/src/keys.ts`](../../packages/provider-tesla/src/keys.ts)
- [`packages/provider-tesla/src/mapper.ts`](../../packages/provider-tesla/src/mapper.ts), [`packages/provider-tesla/src/regions.ts`](../../packages/provider-tesla/src/regions.ts), [`packages/provider-tesla/src/pricing.json`](../../packages/provider-tesla/src/pricing.json)
- [`packages/provider-simulator/src/simulator-provider.ts`](../../packages/provider-simulator/src/simulator-provider.ts), [`packages/provider-simulator/src/route.ts`](../../packages/provider-simulator/src/route.ts)
- [`packages/provider-conformance/src/conformance.ts`](../../packages/provider-conformance/src/conformance.ts)
- [`packages/provider-tesla/tests/tesla-provider.test.ts`](../../packages/provider-tesla/tests/tesla-provider.test.ts)
- [`packages/provider-simulator/tests/simulator-provider.test.ts`](../../packages/provider-simulator/tests/simulator-provider.test.ts)

## Verification Results
- `packages/provider-tesla/tests/tesla-provider.test.ts`: **14/14 tests PASS** (including full conformance suite).
- `packages/provider-simulator/tests/simulator-provider.test.ts`: **9/9 tests PASS** (including full conformance suite).
- Runtime isolation check: **0 `node:` imports** across all three provider packages.

## Next / Follow-Up Notes (v1 / v2)
- Add Tesla Fleet Telemetry mTLS WebSocket stream ingestion (`stream.ingest`) via the optional Pi/VPS Telemetry Bridge in v1.
- Add automatic Tesla Supercharger invoice/charging history import (`charging.history` capability) in v1.
- Add second real OEM/aggregator provider (e.g., Smartcar, BMW CarData, or Hyundai/Kia) in v2 to validate zero-core-change extensibility in production.
