import {
  generatePersonalAccessToken,
  signSessionToken,
  type SessionPayload,
} from '@opentelematics/core';
import { WELL_KNOWN_PUBLIC_KEY_PATH } from '@opentelematics/provider-tesla';
import {
  D1SqlDriver,
  SqliteStorageAdapter,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { describe, expect, it } from 'vitest';
import worker, { type CloudflareEnv } from '../src/index.js';

const TEST_ENC_KEY = 'cf-test-encryption-key-32-bytes-minimum!!';
const TEST_SESS_SECRET = 'cf-test-session-secret-32-bytes-minimum!!';

/**
 * Tiny in-memory D1DatabaseLike shim backed by Node 24's built-in node:sqlite
 * so we can test the real Cloudflare Worker `fetch` handler offline.
 */
function createMockD1(): { db: D1Database; close: () => void } {
  const driver = new NodeSqliteSqlDriver(':memory:');

  const makeStmt = (sql: string, bound: unknown[] = []): D1PreparedStatementLike => ({
    bind(...values: unknown[]) {
      return makeStmt(sql, values);
    },
    async all<T = Record<string, unknown>>() {
      const results = await driver.query<Record<string, unknown>>(sql, bound as never[]);
      return { results: results as T[] };
    },
    async run() {
      const res = await driver.execute(sql, bound as never[]);
      return { meta: { changes: res.changes, last_row_id: Number(res.lastInsertRowid ?? 0) } };
    },
  });

  const d1Like: D1DatabaseLike = {
    prepare(query: string) {
      return makeStmt(query);
    },
    async batch(statements: readonly D1PreparedStatementLike[]) {
      const results: Array<{ results?: unknown[]; meta?: { changes?: number } }> = [];
      for (const s of statements) {
        results.push(await s.run());
      }
      return results;
    },
  };

  return {
    db: d1Like as unknown as D1Database,
    close: () => driver.close(),
  };
}

const dummyCtx = {} as ExecutionContext;

describe('@opentelematics/cloudflare Worker', () => {
  it('fails closed when production secrets are publicly known placeholders', async () => {
    const { db, close } = createMockD1();
    const env: CloudflareEnv = {
      DB: db,
      DEMO_MODE: 'false',
      ENCRYPTION_KEY: 'change-this-32-byte-encryption-key',
      SESSION_SECRET: 'change-this-32-byte-session-secret',
    };
    const res = await worker.fetch(new Request('https://ot.example/api/health'), env, dummyCtx);
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe('MISSING_SECRETS');
    close();
  });

  it('fails closed with 500 MISSING_SECRETS when DEMO_MODE is not true and secrets are unset', async () => {
    const { db, close } = createMockD1();
    const env: CloudflareEnv = {
      DB: db,
      DEMO_MODE: 'false',
    };

    const res = await worker.fetch(new Request('https://ot.example/api/health'), env, dummyCtx);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe('MISSING_SECRETS');
    expect(body.message).toContain('wrangler secret put');

    const wsRes = await worker.fetch(
      new Request('https://ot.example/api/vehicles/sim-model-y/ws'),
      env,
      dummyCtx,
    );
    expect(wsRes.status).toBe(500);
    expect(((await wsRes.json()) as { error: string }).error).toBe('MISSING_SECRETS');

    close();
  });

  it('gates /api/vehicles/:id/ws with Auth + MFA (401 unauth, 403 pre-MFA, forwards on verified/PAT)', async () => {
    const { db, close } = createMockD1();
    let doForwardedUrl: string | null = null;

    const mockDoNamespace = {
      idFromName(name: string) {
        return name as unknown as DurableObjectId;
      },
      get() {
        return {
          async fetch(req: Request) {
            doForwardedUrl = req.url;
            return new Response('do-ws-ok', { status: 200 });
          },
        };
      },
    } as unknown as DurableObjectNamespace;

    const env: CloudflareEnv = {
      DB: db,
      VEHICLE_DO: mockDoNamespace,
      DEMO_MODE: 'false',
      ENCRYPTION_KEY: TEST_ENC_KEY,
      SESSION_SECRET: TEST_SESS_SECRET,
    };

    // 1. Unauthenticated -> 401
    const unauthRes = await worker.fetch(
      new Request('https://ot.example/api/vehicles/sim-model-y/ws'),
      env,
      dummyCtx,
    );
    expect(unauthRes.status).toBe(401);

    // 2. Pre-MFA session token -> 403 MFA_REQUIRED
    const preMfaToken = await signSessionToken<SessionPayload>(
      { sub: 'u1', email: 'owner@example.com', role: 'owner', mfaVerified: false },
      TEST_SESS_SECRET,
    );
    const preMfaRes = await worker.fetch(
      new Request('https://ot.example/api/vehicles/sim-model-y/ws', {
        headers: { Authorization: `Bearer ${preMfaToken}` },
      }),
      env,
      dummyCtx,
    );
    expect(preMfaRes.status).toBe(403);
    expect(((await preMfaRes.json()) as { error: string }).error).toBe('MFA_REQUIRED');

    // 3. MFA-verified session token via Authorization: Bearer on non-existent vehicle -> 404 ([HIGH-11])
    const verifiedToken = await signSessionToken<SessionPayload>(
      { sub: 'u1', email: 'owner@example.com', role: 'owner', mfaVerified: true },
      TEST_SESS_SECRET,
    );
    const notFoundRes = await worker.fetch(
      new Request('https://ot.example/api/vehicles/does-not-exist/ws', {
        headers: { Authorization: `Bearer ${verifiedToken}` },
      }),
      env,
      dummyCtx,
    );
    expect(notFoundRes.status).toBe(404);
    expect(doForwardedUrl).toBeNull();

    // 4. Seed vehicle in D1 -> single-use ?ticket= forwards to VEHICLE_DO with X-OT-Auth-Exp, replay -> 401
    await db
      .prepare(
        `INSERT INTO vehicles (
          id, provider_id, external_id, display_name, make, capabilities_json,
          online_state, state, polling_profile, polling_enabled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        'sim-model-y',
        'simulator',
        'sim-model-y',
        'Model Y',
        'Tesla',
        '["battery"]',
        'online',
        'parked',
        'frugal',
        1,
        Date.now(),
        Date.now(),
      )
      .run();

    const ticketRes = await worker.fetch(
      new Request('https://ot.example/api/realtime/ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${verifiedToken}` },
      }),
      env,
      dummyCtx,
    );
    expect(ticketRes.status).toBe(200);
    const { ticket } = (await ticketRes.json()) as { ticket: string };

    const okRes = await worker.fetch(
      new Request(
        `https://ot.example/api/vehicles/sim-model-y/ws?ticket=${encodeURIComponent(ticket)}`,
      ),
      env,
      dummyCtx,
    );
    expect(okRes.status).toBe(200);
    expect(doForwardedUrl).toBe('https://vehicle-do/ws');

    // Replaying consumed ticket -> 401
    const replayRes = await worker.fetch(
      new Request(
        `https://ot.example/api/vehicles/sim-model-y/ws?ticket=${encodeURIComponent(ticket)}`,
      ),
      env,
      dummyCtx,
    );
    expect(replayRes.status).toBe(401);

    // 5. Invalid PAT -> 401
    const fakePat = await generatePersonalAccessToken();
    const badPatRes = await worker.fetch(
      new Request('https://ot.example/api/vehicles/sim-model-y/ws', {
        headers: { Authorization: `Bearer ${fakePat.rawToken}` },
      }),
      env,
      dummyCtx,
    );
    expect(badPatRes.status).toBe(401);

    close();
  });

  it('relays scheduled updates to the live feed that dashboards connect to', async () => {
    const { db, close } = createMockD1();
    const calls: Array<{ name: string; path: string; body: string; exp: string | null }> = [];
    const pending: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => pending.push(p),
    } as unknown as ExecutionContext;
    const env: CloudflareEnv = {
      DB: db,
      VEHICLE_DO: {
        idFromName: (name: string) => name as unknown as DurableObjectId,
        get: (name: unknown) => ({
          async fetch(input: RequestInfo, init?: RequestInit) {
            const req = new Request(input as string, init as never);
            calls.push({
              name: String(name),
              path: new URL(req.url).pathname,
              body: await req.text(),
              exp: req.headers.get('X-OT-Auth-Exp'),
            });
            return new Response('ok');
          },
        }),
      } as unknown as DurableObjectNamespace,
      DEMO_MODE: 'true',
      ENCRYPTION_KEY: TEST_ENC_KEY,
      SESSION_SECRET: TEST_SESS_SECRET,
    };

    await worker.scheduled({} as ScheduledController, env, ctx);
    await Promise.all(pending);
    const relayed = calls.filter((c) => c.name === ':live-feed' && c.path === '/relay');
    expect(relayed.map((c) => JSON.parse(c.body).type)).toContain('snapshot');

    const request = (path: string, init?: RequestInit) =>
      worker.fetch(new Request(`https://ot.example${path}`, init as never), env, ctx);
    expect((await request('/api/events/ws')).status).toBe(401);
    expect(calls.some((c) => c.path === '/ws')).toBe(false);

    const login = await request('/api/auth/demo-login', { method: 'POST' });
    const { token } = (await login.json()) as { token: string };
    const ticketRes = await request('/api/realtime/ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const { ticket, webSocketPath } = (await ticketRes.json()) as Record<string, string>;
    expect(webSocketPath).toBe('/api/events/ws');
    const url = `${webSocketPath}?ticket=${encodeURIComponent(ticket!)}`;
    // A client must not be able to choose its own expiry
    expect((await request(url, { headers: { 'X-OT-Auth-Exp': '99999999999' } })).status).toBe(200);
    const ws = calls.find((c) => c.path === '/ws')!;
    expect(ws.name).toBe(':live-feed');
    expect(Number(ws.exp)).toBeLessThan(Date.now() / 1000 + 3700);
    expect((await request(url)).status).toBe(401);

    // AI assistant tokens only work on /api/mcp, so they can't open the live stream either.
    const created = await request('/api/tokens', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'assistant', kind: 'ai', scopes: ['read:vehicles'] }),
    });
    const { rawToken } = (await created.json()) as { rawToken: string };
    const aiWs = await request('/api/events/ws', { headers: { Authorization: `Bearer ${rawToken}` } });
    expect(aiWs.status).toBe(403);
    expect(((await aiWs.json()) as { error: string }).error).toBe('PAT_WRONG_KIND');

    close();
  });

  it('refuses the event stream without using up a ticket or touching the database', async () => {
    const db = {
      prepare: () => {
        throw new Error('database used');
      },
    } as unknown as D1Database;
    const res = await worker.fetch(
      new Request('https://ot.example/api/events/stream?ticket=x'),
      { DB: db, ENCRYPTION_KEY: TEST_ENC_KEY, SESSION_SECRET: TEST_SESS_SECRET },
      dummyCtx,
    );
    expect(res.status).toBe(410);
    expect(((await res.json()) as { message: string }).message).toContain('/api/events/ws');
  });

  it('answers MCP tools/list on the Workers runtime', async () => {
    const { db, close } = createMockD1();
    const env: CloudflareEnv = {
      DB: db,
      DEMO_MODE: 'false',
      ENCRYPTION_KEY: TEST_ENC_KEY,
      SESSION_SECRET: TEST_SESS_SECRET,
    };
    // The first request runs the migrations.
    expect((await worker.fetch(new Request('https://ot.example/api/health'), env, dummyCtx)).status).toBe(200);

    const storage = new SqliteStorageAdapter(new D1SqlDriver(db as unknown as D1DatabaseLike));
    const now = Date.now();
    await storage.setSetting('mcp.config', JSON.stringify({ enabled: true, perMinute: 30, perDay: 1000 }), now);
    await storage.createUser({
      id: 'user-1',
      email: 'owner@example.com',
      displayName: 'Owner',
      role: 'owner',
      authProvider: 'local',
      authSubject: null,
      mfaEnabled: false,
      mfaSecretEncrypted: null,
      mfaRecoveryHashesJson: null,
      createdAt: now,
      updatedAt: now,
    });
    const pat = await generatePersonalAccessToken();
    await storage.insertApiToken({
      id: 'tok-ai',
      userId: 'user-1',
      name: 'assistant',
      kind: 'ai',
      tokenPrefix: pat.tokenPrefix,
      tokenHash: pat.tokenHash,
      scopes: ['read:vehicles', 'read:drives', 'read:charges', 'read:health', 'read:tax'],
      lastUsedAt: null,
      expiresAt: now + 86_400_000,
      createdAt: now,
      revokedAt: null,
    });

    const res = await worker.fetch(
      new Request('https://ot.example/api/mcp', {
        method: 'POST',
        headers: { Authorization: `Bearer ${pat.rawToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
      env,
      dummyCtx,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { tools: { name: string }[] } };
    expect(body.result.tools.map((t) => t.name)).toEqual([
      'list_cars',
      'get_drives',
      'get_charging',
      'get_battery',
      'get_spending',
    ]);
    close();
  });

  it('routes /api/health, /.well-known public key, and falls back to env.ASSETS for SPA routes', async () => {
    const { db, close } = createMockD1();
    let assetRequestedPath: string | null = null;

    const mockAssets = {
      async fetch(req: Request) {
        assetRequestedPath = new URL(req.url).pathname;
        return new Response('<html>SPA</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      },
    } as unknown as Fetcher;

    const env: CloudflareEnv = {
      DB: db,
      ASSETS: mockAssets,
      DEMO_MODE: 'false',
      ENCRYPTION_KEY: TEST_ENC_KEY,
      SESSION_SECRET: TEST_SESS_SECRET,
    };

    // 1. /api/health
    const healthRes = await worker.fetch(new Request('https://ot.example/api/health'), env, dummyCtx);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; runtime: string; readOnly: boolean };
    expect(health).toMatchObject({ ok: true, runtime: 'cloudflare', readOnly: true });

    // 2. /.well-known/appspecific/com.tesla.3p.public-key.pem (404 before keys generated)
    const wkRes = await worker.fetch(
      new Request(`https://ot.example${WELL_KNOWN_PUBLIC_KEY_PATH}`),
      env,
      dummyCtx,
    );
    expect(wkRes.status).toBe(404);

    // 3. Non-API SPA route falls back to env.ASSETS.fetch
    const spaRes = await worker.fetch(new Request('https://ot.example/dashboard'), env, dummyCtx);
    expect(spaRes.status).toBe(200);
    expect(assetRequestedPath).toBe('/dashboard');
    expect(await spaRes.text()).toContain('SPA');

    close();
  });
});
