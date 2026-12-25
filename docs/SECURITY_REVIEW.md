# OpenTelematics Security & Privacy Review

> **About this report:** This is an AI-generated source-code review (the "auditor" roles below are AI agents), not an independent third-party penetration test. It records findings at the time of writing; code references may be out of date.

> **Audit Date:** 2026-12-19  
> **Scope:** `@opentelematics/core`, `@opentelematics/storage`, `@opentelematics/provider-tesla`, `@opentelematics/provider-simulator`, `@opentelematics/provider-conformance`, `@opentelematics/server`, `@opentelematics/web`, `@opentelematics/cloudflare`, `@opentelematics/node`  
> **License:** AGPL-3.0-or-later  
> **Status:** PASS (MVP + v1 Security Hardening verified; remaining production deployment checklist included below)

---

## 1. Executive Summary

OpenTelematics was audited against the security, privacy, and read-only guarantees defined in [PRD.md](./PRD.md). All core security controls are implemented using Web-standard cryptography (`crypto.subtle` and `crypto.getRandomValues`) with zero Node-specific dependencies in shared or Cloudflare Workers packages.

| Control Area | Requirement | Verification Result | Primary Code Locations |
|---|---|---|---|
| **Read-Only Telemetry** | No remote vehicle commands, no `wake_up`, read-only OAuth scopes | **PASS** | `packages/provider-tesla/src/tesla-provider.ts`, `packages/provider-tesla/src/oauth.ts`, `packages/provider-conformance/src/conformance.ts` |
| **Default-Deny API Auth + Mandatory MFA** | All `/api/*` routes require valid session + `mfaVerified === true` | **PASS** | `packages/server/src/app.ts` |
| **Authorization & Pluggable IdP** | `requireAuthorized` guard + Google/GitHub OAuth (OIDC/SAML-ready) | **PASS** | `packages/server/src/app.ts`, `packages/core/src/security/identity-provider.ts` |
| **Encryption at Rest & Hashing** | AES-256-GCM for secrets, PBKDF2-SHA256 for passwords, HMAC-SHA256 sessions | **PASS** | `packages/core/src/security/crypto.ts`, `packages/core/src/security/totp.ts` |
| **Privacy & Zero Telemetry** | No external analytics; free OpenStreetMap tiles; zero secret logging | **PASS** | `apps/web/src/components/LeafletMap.tsx`, `apps/node/src/index.ts` |
| **Runtime Isolation** | Zero `node:` imports in core, providers, server, or Cloudflare worker | **PASS** | `packages/*/src/`, `apps/cloudflare/src/` |
| **Security Headers & Rate Limiting** | CSP/nosniff/DENY headers + sliding-window auth/MFA rate limiter | **IMPLEMENTED & VERIFIED** | `packages/server/src/app.ts` |
| **Persistent Security Audit Log** | Auth, MFA, OAuth & config mutations recorded to `audit_logs` | **IMPLEMENTED & VERIFIED** | `packages/server/src/app.ts`, `packages/storage/src/sqlite-storage.ts` |
| **Receipt Upload Limits & OAuth Email Guard** | Receipt MIME/size validation + `emailVerified === true` OAuth linking | **IMPLEMENTED & VERIFIED** | `packages/server/src/app.ts` |
| **Read-Only Personal Access Tokens** | SHA-256 hashed `ot_pat_*` tokens restricted to read-only `GET` API routes | **IMPLEMENTED & VERIFIED** | `packages/core/src/security/crypto.ts`, `packages/server/src/app.ts` |
| **Cloudflare Worker Secret & WS Guards** | Fail-closed `500 MISSING_SECRETS` in prod + `/api/vehicles/:id/ws` Auth+MFA/PAT gate | **IMPLEMENTED & VERIFIED** | `apps/cloudflare/src/index.ts`, `apps/cloudflare/tests/worker.test.ts` |

---

## 2. Verified Security Controls

### 2.1 Strictly Read-Only Vehicle Telemetry
- **No Write Commands or Wake Calls:** `TeslaFleetProvider` (`packages/provider-tesla/src/tesla-provider.ts`) restricts HTTP requests to `method: 'GET'` (`requestJson<T>(method: 'GET', path: string)`) and intentionally omits `execute` and `wake`.
- **Conformance Enforcement:** `runProviderConformanceSuite` (`packages/provider-conformance/src/conformance.ts`) asserts `expect(provider.execute).toBeUndefined()`, `expect(provider.wake).toBeUndefined()`, and verifies every capability belongs to `READ_ONLY_CAPABILITIES`.
- **Read-Only Tesla OAuth Scopes:** `DEFAULT_TESLA_SCOPES` (`packages/provider-tesla/src/oauth.ts`) is strictly limited to `openid`, `offline_access`, `user_data`, `vehicle_device_data`, and `vehicle_location`. `vehicle_cmds` is never requested. `vehicle_charging_cmds` is requested only if the owner opts in to Supercharger receipt sync, and is used solely for `GET` billing requests. Virtual key pairing is unnecessary.
- **PKCE S256 & Encrypted OAuth State:** Tesla onboarding uses RFC 7636 PKCE (`S256`) and stores the `codeVerifier` and `clientSecret` encrypted via AES-256-GCM in settings, deleting the state record immediately after token exchange.
- **Non-Waking Heartbeat:** `getOnlineState()` calls `GET /api/1/vehicles/{id}` only, and the Sleep-Aware State Machine stops polling parked vehicles after backoff so they enter deep sleep without vampire drain.

### 2.2 Default-Deny Authentication, Mandatory TOTP MFA & Authorization
- **Global `/api/*` Middleware Gate (`packages/server/src/app.ts`):**
  - **Public Allowlist (strictly minimal):** `GET /api/health`, `GET /api/auth/providers`, `POST /api/auth/setup`, `POST /api/auth/login`, `POST /api/auth/demo-login`, `GET /api/auth/oauth/:providerId/(start|callback)`, and the public Tesla PEM endpoint `GET /.well-known/appspecific/com.tesla.3p.public-key.pem`.
  - **Pre-MFA Session Scope:** Newly authenticated sessions (local password or external OAuth) are issued with `mfaVerified: false` and a short 15-minute TTL (`900s`). They can only access `/api/auth/me`, `/api/auth/logout`, `/api/auth/mfa/enroll`, and `/api/auth/mfa/verify`.
  - **Mandatory MFA Enforcement:** Every other `/api/*` endpoint rejects requests where `claims.mfaVerified !== true` with `403 MFA_REQUIRED`.
  - **Authorization Middleware (`requireAuthorized`):** Enforces role checks (`owner`, `driver`, `viewer`). All state-mutating endpoints (`POST`/`PATCH`/`DELETE`) and all `/api/onboarding/*` endpoints require `owner`. `requireAuthorized` provides the drop-in hook for v2 per-vehicle RBAC.
- **RFC 6238 TOTP & Recovery Codes (`packages/core/src/security/totp.ts`):**
  - 160-bit cryptographically random Base32 TOTP secret (`crypto.getRandomValues`).
  - Constant-time string comparison across `[-window, +window]` (default `±1` 30-second step).
  - 8 single-use recovery codes (unambiguous alphabet), stored only as SHA-256 hashes and atomically removed upon use.
  - TOTP secrets are encrypted at rest with AES-256-GCM before storage.
- **Passkeys (`packages/server/src/passkey-routes.ts`, verified with `@simplewebauthn/server`):**
  - User verification (face, fingerprint or PIN) is required, so a passkey sign-in issues a full `mfaVerified: true` session.
  - Challenges are random, stored server-side, valid for 5 minutes, bound to signing in or to one user adding a passkey, and used up by the first answer.
  - The host name and origin come from `PUBLIC_BASE_URL`, or are limited to `localhost`; a request header cannot choose another host.
  - Adding or removing a passkey needs a fresh authenticator or recovery code. Removing one ends all other sessions of that user.
  - Only public keys are stored. A use counter that goes back is refused. API and AI tokens cannot reach these routes.

### 2.3 Pluggable Identity Provider Architecture
- **`IdentityProvider` & `IdentityProviderRegistry` (`packages/core/src/security/identity-provider.ts`):**
  - Built-in `GoogleOAuthProvider` (OIDC, `openid email profile`) and `GitHubOAuthProvider` (OAuth 2.0, `read:user user:email`, prefers primary verified email).
  - Stateless CSRF protection via HMAC-SHA256 signed `state` tokens (`purpose: 'oauth_state'`, `providerId`, random `nonce`, 10-minute TTL).
  - Designed with `protocol: 'oauth2' | 'oidc' | 'saml'` and optional `parseAssertion?(samlResponse, relayState)` hook for future enterprise OIDC & SAML 2.0 integrations without modifying core auth flows.
  - External OAuth logins still transition into mandatory TOTP MFA (`mfaVerified: false`) before granting vehicle data access.

### 2.4 Cryptographic Controls (`packages/core/src/security/crypto.ts`)
- **Encryption at Rest (`encryptAesGcm` / `decryptAesGcm`):**
  - Algorithm: AES-256-GCM with SHA-256 key derivation from `ENCRYPTION_KEY` and a fresh random 96-bit IV per encryption (`v1.<iv>.<ciphertext+tag>`).
  - Protects: Tesla OAuth access/refresh tokens, Tesla private keypair, Tesla OAuth PKCE state, and user TOTP secrets.
- **Password Hashing (`hashPassword` / `verifyPassword`):**
  - PBKDF2-HMAC-SHA256 with 100,000 iterations, random 128-bit salt, 256-bit derived key, and constant-time comparison (`constantTimeEqual`).
- **Session Tokens (`signSessionToken` / `verifySessionToken`):**
  - Compact JWT-compatible HS256 (HMAC-SHA256) signed with `SESSION_SECRET`, verified via `crypto.subtle.verify`, with strict `exp` claim validation.

### 2.5 Privacy, Secret Hygiene & Runtime Isolation
- **Zero External Analytics:** Audited `apps/web/src/` and `packages/` — no Google Analytics, Sentry, PostHog, Plausible, or telemetry phone-home calls exist.
- **Free OpenStreetMap Maps:** `apps/web/src/components/LeafletMap.tsx` loads standard `https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png` tiles via Leaflet with zero third-party map API keys.
- **No Secret Logging:** Audited all `console.*` calls across the repository (only 4 operational log statements in `apps/node/src/index.ts` for startup warnings, poller errors, and graceful shutdown; zero tokens, keys, passwords, or TOTP secrets are logged).
- **Runtime Isolation Verified:** `grep -rn "node:" packages/core/src/ packages/provider-tesla/src/ packages/provider-simulator/src/ packages/server/src/ apps/cloudflare/src/` returned zero matches. Only `packages/storage/src/node-driver.ts` and `apps/node/src/index.ts` import Node built-ins.

---

## 3. Observations & Production Hardening Recommendations

While the MVP security posture is solid for single-owner self-hosting, deployers and future v1/v2 releases should apply the following hardening measures:

1. **TLS / HTTPS & HSTS (Mandatory in Production):**
   - Always terminate TLS in front of Node/Docker deployments (e.g., Caddy, Nginx, or Cloudflare Tunnel) and enable `Strict-Transport-Security: max-age=31536000; includeSubDomains`. Cloudflare Workers provides HTTPS automatically.
2. **High-Entropy Secrets & Demo Mode Guard — ✅ Enforced Fail-Closed on Cloudflare Workers (WP-16):**
   - Generate independent 32-byte random values (`openssl rand -hex 32`) for `ENCRYPTION_KEY` and `SESSION_SECRET`.
   - `apps/cloudflare/wrangler.toml` defaults to `DEMO_MODE = "false"` (with demo isolated in `[env.demo]`), and `apps/cloudflare/src/index.ts` fails closed with `500 MISSING_SECRETS` whenever production secrets are absent, while gating `/api/vehicles/:id/ws` upgrades with full Auth+MFA or read-only PAT verification.
   - Set `DEMO_MODE=false` on Node/Docker deployments as well so `/api/auth/demo-login` and `/api/demo/*` return `403 DEMO_MODE_DISABLED`.
3. **Security Response Headers & CSP — ✅ Implemented & Verified (WP-9):**
   - Hono middleware in `packages/server/src/app.ts` attaches `Content-Security-Policy` (allowing `'self'` and `https://*.tile.openstreetmap.org`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Permissions-Policy`. Verified in automated tests and live E2E checks.
4. **Rate Limiting & Brute-Force Protection — ✅ Implemented & Verified (WP-9):**
   - Sliding-window rate limiter in `packages/server/src/app.ts` protects `/api/auth/login`, `/api/auth/setup`, and `/api/auth/mfa/verify` (returning `429 RATE_LIMITED`). For multi-POP Cloudflare deployments, complement with Cloudflare WAF Rate Limiting rules, and consider tracking the last accepted TOTP time-step per user in v2 to prevent single-window replay.
5. **Session Transport & CSV/GPX Download Tokens:**
   - Currently, bearer tokens are stored client-side and `GET *.csv` / `*.gpx` endpoints accept an optional `?token=` query parameter for direct browser file downloads. In v2, prefer `HttpOnly; Secure; SameSite=Lax` cookies or short-lived single-use download tokens so session JWTs never appear in server access logs or browser history.
6. **Persistent Security Audit Log & Secret Rotation — ✅ Audit Log Implemented & Verified (WP-8 / WP-9):**
   - Persistent `audit_logs` table records logins, failed logins, MFA enrollment/verification, OAuth callbacks, and sensitive settings/data changes, queryable via `GET /api/audit-logs` and visible in `SettingsView`.
   - Remaining v2 enhancement: support versioned encryption key IDs (`v1.<kid>.<iv>.<ct>`) in `crypto.ts` to enable zero-downtime `ENCRYPTION_KEY` rotation.
7. **Receipt Attachment Limits — ✅ Implemented & Verified (WP-13):**
   - `PATCH /api/charges/:chargeId` enforces maximum payload size limits and a strict MIME-type allowlist (`image/png`, `image/jpeg`, `image/webp`, `application/pdf`) to protect D1/SQLite storage quotas and prevent arbitrary file storage. Verified in automated server tests and live E2E checks.
8. **OAuth Email Auto-Linking — ✅ Implemented & Verified (WP-13):**
   - `/api/auth/oauth/:providerId/callback` verifies `identity.emailVerified === true` before linking an external OAuth identity to an existing account by email address, preventing account takeover via unverified external email claims. Verified in automated server tests.
