import {
  CostGovernor,
  IdentityProviderRegistry,
  ProviderRegistry,
} from '@opentelematics/core';
import { SimulatorProvider } from '@opentelematics/provider-simulator';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PAT_SCOPES, createApp } from '../src/app.js';
import { loadTimeZone } from '../src/time-zone.js';

const DAY_MS = 86_400_000;
const drivers: NodeSqliteSqlDriver[] = [];

async function harness() {
  const driver = new NodeSqliteSqlDriver(':memory:');
  drivers.push(driver);
  await runMigrations(driver);
  const storage = new SqliteStorageAdapter(driver);
  const providers = new ProviderRegistry();
  const simulator = new SimulatorProvider({ initialNowMs: 1_750_000_000_000 });
  providers.register(simulator);
  const app = createApp({
    storage,
    providers,
    identityProviders: new IdentityProviderRegistry(),
    costGovernor: new CostGovernor(),
    encryptionKey: 'test-encryption-key-32-bytes-minimum!!',
    sessionSecret: 'test-session-secret-32-bytes-minimum!!',
    demoMode: true,
    simulator,
    runtime: 'test',
  });
  const login = await app.request('/api/auth/demo-login', { method: 'POST' });
  const { token } = (await login.json()) as { token: string };
  const owner = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const createToken = (body: Record<string, unknown>) =>
    app.request('/api/tokens', { method: 'POST', headers: owner, body: JSON.stringify(body) });

  const createRaw = async (body: Record<string, unknown>) => {
    const res = await createToken(body);
    expect(res.status).toBe(201);
    const json = (await res.json()) as { rawToken: string };
    return { Authorization: `Bearer ${json.rawToken}`, 'Content-Type': 'application/json' };
  };

  return { app, storage, owner, createToken, createRaw };
}

afterEach(() => {
  while (drivers.length > 0) drivers.pop()!.close();
});

describe('AI token kind', () => {
  it('creates api tokens with the 7 default scopes when none are given', async () => {
    const { createToken } = await harness();
    const res = await createToken({ name: 'script' });
    expect(res.status).toBe(201);
    const { token } = (await res.json()) as { token: { scopes: string[]; kind: string } };
    expect(token.kind).toBe('api');
    expect(token.scopes).toEqual([...DEFAULT_PAT_SCOPES]);
    expect(DEFAULT_PAT_SCOPES).toEqual([
      'read:vehicles',
      'read:drives',
      'read:charges',
      'read:health',
      'read:tax',
      'read:alerts',
      'read:stream',
    ]);
  });

  it('refuses sharing scopes on api tokens', async () => {
    const { createToken } = await harness();
    const res = await createToken({ name: 'script', kind: 'api', scopes: ['read:notes'] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('INVALID_SCOPE');
  });

  it('requires explicit, AI-allowed scopes for ai tokens', async () => {
    const { createToken } = await harness();
    const none = await createToken({ name: 'assistant', kind: 'ai' });
    expect(none.status).toBe(400);
    expect(((await none.json()) as { error: string }).error).toBe('INVALID_SCOPE');

    const alerts = await createToken({ name: 'assistant', kind: 'ai', scopes: ['read:alerts'] });
    expect(alerts.status).toBe(400);
    expect(((await alerts.json()) as { error: string }).error).toBe('INVALID_SCOPE');

    const ok = await createToken({
      name: 'assistant',
      kind: 'ai',
      scopes: ['read:vehicles', 'read:notes', 'share:times'],
    });
    expect(ok.status).toBe(201);
  });

  it('gives ai tokens a 90-day expiry by default', async () => {
    const { createToken } = await harness();
    const res = await createToken({ name: 'assistant', kind: 'ai', scopes: ['read:vehicles'] });
    const { token } = (await res.json()) as {
      token: { kind: string; expiresAt: number; createdAt: number };
    };
    expect(token.kind).toBe('ai');
    expect(token.expiresAt - token.createdAt).toBe(90 * DAY_MS);
  });

  it('confines ai tokens to /api/mcp', async () => {
    const { app, createRaw } = await harness();
    const ai = await createRaw({ name: 'assistant', kind: 'ai', scopes: ['read:vehicles'] });

    const list = await app.request('/api/vehicles', { headers: ai });
    expect(list.status).toBe(403);
    expect(((await list.json()) as { error: string }).error).toBe('PAT_WRONG_KIND');

    const poll = await app.request('/api/vehicles/veh-sim-model-y/poll', {
      method: 'POST',
      headers: ai,
    });
    expect(poll.status).toBe(403);
    expect(((await poll.json()) as { error: string }).error).toBe('PAT_WRONG_KIND');

    const mcp = await app.request('/api/mcp', { method: 'POST', headers: ai, body: '{}' });
    expect(mcp.status).not.toBe(403);
  });

  it('refuses api tokens on /api/mcp', async () => {
    const { app, createRaw } = await harness();
    const api = await createRaw({ name: 'script' });
    const res = await app.request('/api/mcp', { method: 'POST', headers: api, body: '{}' });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe('PAT_WRONG_KIND');
  });

  it('refuses a non-expiring ai token', async () => {
    const { createToken } = await harness();
    const res = await createToken({
      name: 'assistant',
      kind: 'ai',
      scopes: ['read:vehicles'],
      expiresInDays: null,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('INVALID_TTL');
  });

  it('reads tokens stored before kinds existed as api tokens', async () => {
    const { storage } = await harness();
    const users = await storage.listUsers();
    // A row written without the kind column, as rows from before migration 0007 are.
    await drivers.at(-1)!.execute(
      `INSERT INTO api_tokens (id, user_id, name, token_prefix, token_hash, scopes_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ['legacy', users[0]!.id, 'legacy', 'ot_pat_legacy00', 'legacy-hash', '["read:vehicles"]', 1],
    );
    const stored = await storage.getApiTokenByHash('legacy-hash');
    expect(stored?.kind).toBe('api');
  });
});

describe('MCP on/off setting', () => {
  it('returns 404 on /api/mcp while MCP is off', async () => {
    const { app, createRaw } = await harness();
    const ai = await createRaw({ name: 'assistant', kind: 'ai', scopes: ['read:vehicles'] });
    const post = await app.request('/api/mcp', { method: 'POST', headers: ai, body: '{}' });
    expect(post.status).toBe(404);
    const get = await app.request('/api/mcp', { headers: ai });
    expect(get.status).toBe(404);
  });

  it('lets the owner turn MCP on, and then answers GET with 405', async () => {
    const { app, owner, createRaw } = await harness();
    const before = await app.request('/api/mcp/config', { headers: owner });
    expect(await before.json()).toEqual({
      config: { enabled: false, perMinute: 30, perDay: 1000 },
    });

    const patch = await app.request('/api/mcp/config', {
      method: 'PATCH',
      headers: owner,
      body: JSON.stringify({ enabled: true }),
    });
    expect(patch.status).toBe(200);
    const after = await app.request('/api/mcp/config', { headers: owner });
    expect(((await after.json()) as { config: { enabled: boolean } }).config.enabled).toBe(true);

    const ai = await createRaw({ name: 'assistant', kind: 'ai', scopes: ['read:vehicles'] });
    const get = await app.request('/api/mcp', { headers: ai });
    expect(get.status).toBe(405);
    const head = await app.request('/api/mcp', { method: 'HEAD', headers: ai });
    expect(head.status).toBe(405);
  });

  it('rejects limits outside 1–600 per minute and 1–100000 per day', async () => {
    const { app, owner } = await harness();
    for (const body of [{ perMinute: 0 }, { perMinute: 601 }, { perDay: 0 }, { perDay: 100_001 }]) {
      const res = await app.request('/api/mcp/config', {
        method: 'PATCH',
        headers: owner,
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(400);
    }
  });

  it('keeps the MCP settings away from tokens', async () => {
    const { app, createRaw } = await harness();
    const api = await createRaw({ name: 'script' });
    const res = await app.request('/api/mcp/config', { headers: api });
    expect(res.status).toBe(403);
  });
});

describe('time zone', () => {
  const patch = (app: Awaited<ReturnType<typeof harness>>['app'], headers: Record<string, string>, timeZone: unknown) =>
    app.request('/api/settings/time-zone', { method: 'PATCH', headers, body: JSON.stringify({ timeZone }) });

  it('defaults to UTC', async () => {
    const { app, owner } = await harness();
    const res = await app.request('/api/settings/time-zone', { headers: owner });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ timeZone: 'UTC' });
  });

  it('saves Europe/Berlin', async () => {
    const { app, owner, storage } = await harness();
    const res = await patch(app, owner, 'Europe/Berlin');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ timeZone: 'Europe/Berlin' });
    const again = await app.request('/api/settings/time-zone', { headers: owner });
    expect(await again.json()).toEqual({ timeZone: 'Europe/Berlin' });
    expect(await loadTimeZone(storage)).toBe('Europe/Berlin');
  });

  it('stores the usual spelling and audits the change', async () => {
    const { app, owner, storage } = await harness();
    expect(await (await patch(app, owner, 'europe/berlin')).json()).toEqual({ timeZone: 'Europe/Berlin' });
    const [log] = await storage.listAuditLogs({ limit: 1 });
    expect(log).toMatchObject({ action: 'settings.time_zone', detail: 'Time zone Europe/Berlin' });
    expect((await patch(app, owner, '+01:00')).status).toBe(400);
  });

  it('cannot be changed by a token', async () => {
    const { app, createRaw } = await harness();
    expect((await patch(app, await createRaw({ name: 'script' }), 'UTC')).status).toBe(403);
  });

  it('rejects Mars/Base with 400 INVALID_TIME_ZONE', async () => {
    const { app, owner } = await harness();
    for (const bad of ['Mars/Base', '', 42, null]) {
      const res = await patch(app, owner, bad);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe('INVALID_TIME_ZONE');
    }
  });

  it('is blocked for tokens', async () => {
    const { app, createRaw } = await harness();
    const api = await createRaw({ name: 'script' });
    const res = await app.request('/api/settings/time-zone', { headers: api });
    expect(res.status).toBe(403);
  });
});

describe('token input checks', () => {
  it('refuses bad names, scopes and expiry with 400, not 500', async () => {
    const { createToken } = await harness();
    const ai = { kind: 'ai', scopes: ['read:vehicles'] };
    for (const body of [
      { ...ai, name: 123 },
      { ...ai, name: 'x'.repeat(81) },
      { ...ai, name: '   ' },
      { name: 'ok', kind: 'ai', scopes: [{ toString: 1 }] },
      { name: 'ok', kind: 'ai', scopes: 'read:vehicles' },
      { ...ai, name: 'ok', expiresInDays: 0.5 },
      { ...ai, name: 'ok', expiresInDays: '30' },
    ]) {
      const res = await createToken(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await createToken({ ...ai, name: 'x'.repeat(80), expiresInDays: 30 })).status).toBe(201);
  });
});
