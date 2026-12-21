import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CostGovernor, IdentityProviderRegistry, ProviderRegistry } from '@opentelematics/core';
import { SimulatorProvider } from '@opentelematics/provider-simulator';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';

const drivers: NodeSqliteSqlDriver[] = [];
const BASIC = ['read:vehicles', 'read:drives', 'read:charges', 'read:health', 'read:tax'];

async function harness(options: { publicOrigin?: string; limits?: Record<string, number> } = {}) {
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
    ...(options.publicOrigin ? { publicOrigin: options.publicOrigin } : {}),
  });
  const login = await app.request('/api/auth/demo-login', { method: 'POST' });
  const { token } = (await login.json()) as { token: string };
  const owner = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const enable = await app.request('/api/mcp/config', {
    method: 'PATCH',
    headers: owner,
    body: JSON.stringify({ enabled: true, ...options.limits }),
  });
  expect(enable.status).toBe(200);

  const created = await app.request('/api/tokens', {
    method: 'POST',
    headers: owner,
    body: JSON.stringify({ name: 'Claude desktop', kind: 'ai', scopes: BASIC }),
  });
  expect(created.status).toBe(201);
  const { rawToken } = (await created.json()) as { rawToken: string };
  const ai = {
    Authorization: `Bearer ${rawToken}`,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };

  const post = (body: string, headers: Record<string, string> = {}) =>
    app.request('/api/mcp', { method: 'POST', headers: { ...ai, ...headers }, body });
  const rpc = (method: string, params: unknown = {}, id = 1) =>
    post(JSON.stringify({ jsonrpc: '2.0', id, method, params }));

  return { app, storage, simulator, owner, ai, post, rpc };
}

afterEach(() => {
  while (drivers.length > 0) drivers.pop()!.close();
  vi.restoreAllMocks();
});

describe('POST /api/mcp', () => {
  it('works with the official MCP SDK client', async () => {
    const { app, ai } = await harness();
    const transport = new StreamableHTTPClientTransport(new URL('http://localhost/api/mcp'), {
      fetch: (url, init) => Promise.resolve(app.request(String(url), init)),
      requestInit: { headers: { Authorization: ai.Authorization } },
    });
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(transport);

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      'list_cars',
      'get_drives',
      'get_charging',
      'get_battery',
      'get_spending',
    ]);

    const result = await client.callTool({ name: 'list_cars', arguments: {} });
    expect(result.isError).toBe(false);
    const [block] = result.content as { type: string; text: string }[];
    expect((JSON.parse(block!.text) as { cars: unknown[] }).cars).toHaveLength(2);
    await client.close();
  });

  it('rate-limits tool calls per token, but not tools/list', async () => {
    const { rpc } = await harness({ limits: { perMinute: 2 } });
    for (let i = 0; i < 3; i++) expect((await rpc('tools/list')).status).toBe(200);
    expect((await rpc('tools/call', { name: 'list_cars' })).status).toBe(200);
    expect((await rpc('tools/call', { name: 'list_cars' })).status).toBe(200);
    const limited = await rpc('tools/call', { name: 'list_cars' }, 7);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
    const body = (await limited.json()) as { jsonrpc: string; id: number; error: { code: number; message: string } };
    expect(body).toMatchObject({ jsonrpc: '2.0', id: 7, error: { code: -32000 } });
    expect(body.error.message).toMatch(/rate limit/i);
  });

  it('audits tool calls without the answer text', async () => {
    const { rpc, storage } = await harness();
    await rpc('tools/call', {
      name: 'get_drives',
      arguments: { car: 'Model Y', from: '2026-01-01', to: '2026-01-31' },
    });
    await rpc('tools/list');
    const entries = (await storage.listAuditLogs()).filter((e) => e.action === 'mcp.tool_call');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      resource: 'ai_token:Claude desktop',
      detail: 'get_drives car=Model Y 2026-01-01..2026-01-31',
    });
  });

  it('checks the MCP-Protocol-Version header when sent', async () => {
    const { rpc, post } = await harness();
    const ok = await post(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }), {
      'MCP-Protocol-Version': '2025-06-18',
    });
    expect(ok.status).toBe(200);
    const bad = await post(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }), {
      'MCP-Protocol-Version': '1999-01-01',
    });
    expect(bad.status).toBe(400);
    expect((await rpc('ping')).status).toBe(200);
  });

  it('refuses a foreign Origin and allows its own', async () => {
    const { post } = await harness({ publicOrigin: 'https://cars.example' });
    const ping = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
    expect((await post(ping, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await post(ping, { Origin: 'https://cars.example' })).status).toBe(200);
  });

  it('never calls the car while answering', async () => {
    const { rpc, simulator } = await harness();
    await rpc('tools/call', { name: 'list_cars' }); // seeds the demo first
    const getSnapshot = vi.spyOn(simulator, 'getSnapshot');
    const getOnlineState = vi.spyOn(simulator, 'getOnlineState');
    for (const name of ['list_cars', 'get_drives', 'get_charging', 'get_battery', 'get_spending']) {
      await rpc('tools/call', { name, arguments: { car: 'Model Y', from: '2026-01-01', to: '2026-01-31' } });
    }
    expect(getSnapshot).not.toHaveBeenCalled();
    expect(getOnlineState).not.toHaveBeenCalled();
  });

  it('answers malformed bodies with JSON-RPC errors, not 500s', async () => {
    const { post } = await harness();
    for (const body of ['{nope', '[]', 'x'.repeat(70_000)]) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: number } }).error.code).toBeLessThan(-32000);
    }
  });

  it('stops reading a streamed body without Content-Length at 64 KB', async () => {
    const { app, ai } = await harness();
    let pulled = 0;
    const chunk = new TextEncoder().encode('x'.repeat(16_384));
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 64) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: ai,
      body,
      duplex: 'half',
    } as RequestInit);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: number } }).error.code).toBe(-32600);
    expect(pulled).toBeLessThan(10);
  });

  it('refuses browser sessions and explains other methods for AI tokens', async () => {
    const { app, owner, ai } = await harness();
    const session = await app.request('/api/mcp', {
      method: 'POST',
      headers: owner,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    expect(session.status).toBe(403);
    expect(((await session.json()) as { error: string }).error).toBe('AI_TOKEN_REQUIRED');

    const del = await app.request('/api/mcp', { method: 'DELETE', headers: ai });
    expect(del.status).toBe(405);
    expect(del.headers.get('Allow')).toBe('POST');
  });
});
