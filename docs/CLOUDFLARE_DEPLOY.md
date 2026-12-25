# Deploying OpenTelematics on Cloudflare Workers (Free Tier)

OpenTelematics is architected to run **100% on the Cloudflare Workers Free Tier** with zero Node.js dependencies, D1 SQLite storage for telemetry history, SQLite-backed Durable Objects for per-vehicle state/WebSockets, and static SPA assets served directly from Cloudflare's edge.

> **Security Note:** Production defaults to `DEMO_MODE = "false"` and **fails closed** (`500 MISSING_SECRETS`) if `ENCRYPTION_KEY` or `SESSION_SECRET` are not configured via `wrangler secret put`.

---

## 1. Prerequisites

- Node.js `>= 24` and npm
- A free [Cloudflare](https://dash.cloudflare.com/) account
- Authenticate Wrangler CLI:
  ```bash
  npx wrangler login
  ```

---

## 2. Create D1 Database & KV Namespace

Run from `apps/cloudflare`:

```bash
cd apps/cloudflare
cp wrangler.toml.example wrangler.toml
npx wrangler d1 create opentelematics
npx wrangler kv namespace create CONFIG_KV
```

Copy the returned `database_id`, KV `id`, and your custom domain into `apps/cloudflare/wrangler.toml` (which is gitignored so your personal resource IDs are never committed):

```toml
[[d1_databases]]
binding = "DB"
database_name = "opentelematics"
database_id = "<your-d1-database-id>"
migrations_dir = "migrations"

[[kv_namespaces]]
binding = "CONFIG_KV"
id = "<your-kv-namespace-id>"
```

---

## 3. Apply D1 SQL Migrations

Apply the standard SQL migrations in `apps/cloudflare/migrations/` (`0001_initial.sql`, `0002_v1_alerts_audit_tariffs.sql`, `0003_v1_api_tokens.sql`):

```bash
# Local development D1
npm run d1:migrate:local -w @opentelematics/cloudflare

# Production remote D1
npm run d1:migrate:remote -w @opentelematics/cloudflare
```

---

## 4. Generate & Set Production Secrets

Generate two independent 256-bit cryptographic secrets:

```bash
openssl rand -hex 32   # Use for ENCRYPTION_KEY
openssl rand -hex 32   # Use for SESSION_SECRET
```

Store them securely in Cloudflare Workers Secrets (never commit them to `wrangler.toml`):

```bash
cd apps/cloudflare
npx wrangler secret put ENCRYPTION_KEY
npx wrangler secret put SESSION_SECRET
```

Until you create the owner account, anyone who finds the URL could claim it. Either finish setup right after deploying, or require a token of your choice:

```bash
npx wrangler secret put SETUP_TOKEN
```

**Passkeys** work once `PUBLIC_BASE_URL` in `wrangler.toml` is the https address you open the app at. Changing the domain means adding passkeys again; password sign-in keeps working.

Optional external OAuth providers (mandatory TOTP MFA still applies after OAuth login):

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
# Required for OAuth: comma-separated emails allowed to register. Without it nobody can.
npx wrangler secret put ALLOWED_OAUTH_EMAILS
```

---

## 5. Build SPA, Verify Bundle, & Deploy

From the repository root:

```bash
# 1. Build all TypeScript packages
npm run build

# 2. Build the React SPA into apps/web/dist
npm run build -w @opentelematics/web

# 3. Verify the Worker bundle offline (dry-run — no network deploy)
npm run check:bundle -w @opentelematics/cloudflare

# 4. Deploy to Cloudflare Workers
cd apps/cloudflare && npx wrangler deploy --env=""
```

To deploy a separate public Demo Mode sandbox, create its own database and put the ID in the `[env.demo]` section. Keep `routes = []` there: without it, the demo takes over your production domain.

```bash
cd apps/cloudflare
npx wrangler d1 create opentelematics-demo
npx wrangler deploy --env demo
```

---

## 6. Custom Domain for Tesla Fleet API `.well-known` Key

Tesla Fleet API requires hosting your generated P-256 public key at:

```
https://<your-domain>/.well-known/appspecific/com.tesla.3p.public-key.pem
```

1. In the Cloudflare Dashboard → **Workers & Pages** → `opentelematics` → **Settings** → **Domains & Routes**, attach your custom domain (e.g. `telemetry.yourdomain.com`).
2. `wrangler.toml` configures `run_worker_first = ["/api/*", "/.well-known/*"]`, guaranteeing Cloudflare Assets never intercepts the Tesla public key path.
3. Log into OpenTelematics, complete mandatory TOTP MFA setup, open **Settings → Tesla Onboarding**, and click **Generate P-256 Keys**.
4. Verify your public key is live:
   ```bash
   curl -i https://telemetry.yourdomain.com/.well-known/appspecific/com.tesla.3p.public-key.pem
   ```

---

## 7. Cloudflare Free-Tier Quota Summary

| Resource | Free Tier Limit | How OpenTelematics Stays Within Limits |
|---|---|---|
| **Workers Requests** | 100,000 / day | Single Worker serves API + SPA assets; sleep-aware polling avoids idle requests |
| **Workers CPU Time** | 10 ms / request | Pure Web Crypto (`crypto.subtle`) + lightweight Hono router |
| **Worker Bundle Size** | 3 MB compressed | Zero Node.js polyfills; ~391 KiB raw / ~84 KiB gzipped (~2.7% of limit) |
| **D1 Storage** | 500 MB (5M reads, 100k writes/day) | Downsampled GPS positions (`minPositionIntervalSec` / `minPositionDistanceM`) + optional Data Retention pruning |
| **KV Namespace** | 100k reads, 1k writes/day | Used **only** for low-churn config cache — **never** for telemetry writes |
| **Durable Objects** | SQLite-backed DO (`new_sqlite_classes`) | Free-tier eligible `VehicleDurableObject` with Hibernatable WebSockets & alarms |
