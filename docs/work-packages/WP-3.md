# WP-3: Security — Web Crypto, Mandatory TOTP MFA & Pluggable OAuth

| Field | Value |
|---|---|
| **Status** | **DONE** |
| **Owner Role** | System Architect & Core Backend |
| **Date Completed** | 2026-12-19 |

---

## Scope & Goals
- Implement runtime-agnostic Web Crypto security primitives (`packages/core/src/security/crypto.ts`):
  - **AES-256-GCM** encryption at rest with random 96-bit IVs for OAuth tokens, Tesla private keys, and TOTP secrets.
  - **PBKDF2-HMAC-SHA256** (100,000 iterations, 128-bit salt, constant-time verification) for local owner passwords.
  - **HMAC-SHA256 (HS256)** compact session tokens carrying `mfaVerified` and role claims.
- Implement pure Web Crypto **RFC 6238 TOTP MFA** (`packages/core/src/security/totp.ts`):
  - 160-bit Base32 secret generation, `otpauth://totp/...` URI builder, constant-time verification with configurable clock-skew window, and 8 single-use SHA-256-hashed recovery codes.
- Implement pluggable **Identity Provider** abstraction (`packages/core/src/security/identity-provider.ts`):
  - `IdentityProvider` interface (`oauth2`, `oidc`, `saml` protocols + optional `parseAssertion` hook for future SAML 2.0).
  - Built-in `GoogleOAuthProvider` (OIDC) and `GitHubOAuthProvider` (OAuth 2.0) registered via `IdentityProviderRegistry`.

## Key Files
- [`packages/core/src/security/crypto.ts`](../../packages/core/src/security/crypto.ts)
- [`packages/core/src/security/totp.ts`](../../packages/core/src/security/totp.ts)
- [`packages/core/src/security/identity-provider.ts`](../../packages/core/src/security/identity-provider.ts)
- [`packages/core/tests/crypto.test.ts`](../../packages/core/tests/crypto.test.ts)
- [`packages/core/tests/totp.test.ts`](../../packages/core/tests/totp.test.ts)
- [`packages/core/tests/identity-provider.test.ts`](../../packages/core/tests/identity-provider.test.ts)

## Verification Results
- `packages/core/tests/crypto.test.ts`: **3/3 tests PASS**
- `packages/core/tests/totp.test.ts`: **4/4 tests PASS**
- `packages/core/tests/identity-provider.test.ts`: **3/3 tests PASS**
- Runtime isolation check: **0 `node:` imports** (100% Web Crypto `crypto.subtle`).

## Next / Follow-Up Notes (v1 / v2)
- Add generic OIDC discovery provider (Authelia, Authentik, Keycloak, Okta) and SAML 2.0 ACS assertion parser (`parseAssertion`) in v1/v2.
- Add key-ID versioning (`v1.<kid>.<iv>.<ct>`) to support zero-downtime `ENCRYPTION_KEY` rotation.
- Add WebAuthn / Passkey support as an optional second MFA factor in v1.
