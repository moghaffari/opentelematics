import {
  generatePersonalAccessToken,
  signSessionToken,
  type PersonalAccessToken,
  type SessionPayload,
} from '@opentelematics/core';
import { D1SqlDriver, SqliteStorageAdapter, type D1DatabaseLike } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import worker, { type CloudflareEnv } from '../src/index.js';
import { VehicleDurableObject } from '../src/vehicle-do.js';

const SECRET = 'cf-test-session-secret-32-bytes-minimum!!';
const nowSec = () => Date.now() / 1000;

function createD1() {
  const driver = new NodeSqliteSqlDriver(':memory:');
  const stmt = (sql: string, bound: unknown[] = []) => ({
    bind: (...values: unknown[]) => stmt(sql, values),
    all: async () => ({ results: await driver.query(sql, bound as never[]) }),
    run: async () => ({ meta: { changes: (await driver.execute(sql, bound as never[])).changes } }),
  });
  const db = { prepare: (sql: string) => stmt(sql), batch: async () => [] } as unknown as D1DatabaseLike;
  return { db, close: () => driver.close() };
}

describe('WebSocket upgrades', () => {
  let close = () => {};
  afterEach(() => close());

  async function setup() {
    const d1 = createD1();
    close = d1.close;
    const expiries: number[] = [];
    const env: CloudflareEnv = {
      DB: d1.db as unknown as D1Database,
      VEHICLE_DO: {
        idFromName: (n: string) => n,
        get: () => ({
          fetch: async (req: Request) => {
            expiries.push(Number(req.headers.get('X-OT-Auth-Exp')));
            return new Response('ok');
          },
        }),
      } as unknown as DurableObjectNamespace,
      DEMO_MODE: 'false',
      ENCRYPTION_KEY: 'cf-test-encryption-key-32-bytes-minimum!!',
      SESSION_SECRET: SECRET,
    };
    const connect = (token: string, headers: Record<string, string> = {}) =>
      worker.fetch(
        new Request('https://ot.example/api/events/ws', {
          headers: { Authorization: `Bearer ${token}`, ...headers },
        }),
        env,
        {} as ExecutionContext,
      );
    const session = (ttl = 86_400) =>
      signSessionToken<SessionPayload>(
        { sub: 'u1', email: 'o@example.com', role: 'owner', mfaVerified: true },
        SECRET,
        ttl,
      );
    return { connect, session, expiries, storage: new SqliteStorageAdapter(new D1SqlDriver(d1.db)) };
  }

  it('ends every connection within an hour, also for tokens that never expire', async () => {
    const { connect, session, expiries, storage } = await setup();
    expect((await connect(await session())).status).toBe(200);
    expect((await connect(await session(600))).status).toBe(200);
    expect(expiries[0]).toBeLessThanOrEqual(nowSec() + 3600);
    expect(expiries[1]).toBeLessThanOrEqual(nowSec() + 600);

    const pat = await generatePersonalAccessToken();
    const now = Date.now();
    await storage.createUser({
      id: 'u1', email: 'o@example.com', displayName: 'O', role: 'owner', authProvider: 'local',
      authSubject: null, mfaEnabled: true, mfaSecretEncrypted: null, mfaRecoveryHashesJson: null,
      createdAt: now, updatedAt: now,
    });
    vi.spyOn(SqliteStorageAdapter.prototype, 'getApiTokenByHash').mockResolvedValue({
      id: 't', userId: 'u1', kind: 'api', scopes: ['read:stream'], expiresAt: null, revokedAt: null,
      lastUsedAt: now,
    } as unknown as PersonalAccessToken);
    expect((await connect(pat.rawToken)).status).toBe(200);
    vi.restoreAllMocks();
    expect(expiries[2]).toBeGreaterThan(nowSec());
    expect(expiries[2]).toBeLessThanOrEqual(nowSec() + 3600);
  });

  it('refuses pages on other sites', async () => {
    const { connect, session } = await setup();
    const token = await session();
    expect((await connect(token, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await connect(token, { Origin: 'https://ot.example' })).status).toBe(200);
  });
});

describe('VehicleDurableObject sockets', () => {
  beforeAll(() => {
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
  });

  const socket = (exp?: number) => ({
    close: vi.fn(),
    send: vi.fn(),
    deserializeAttachment: () => (exp ? { exp } : null),
  });
  const createDo = (sockets: unknown[]) =>
    new VehicleDurableObject(
      {
        setWebSocketAutoResponse: () => {},
        blockConcurrencyWhile: (fn: () => Promise<void>) => fn(),
        storage: { sql: { exec: () => ({ toArray: () => [] }) } },
        getWebSockets: () => sockets,
      } as unknown as DurableObjectState,
      {} as never,
    );
  const upgrade = () => new Request('https://vehicle-do/ws', { headers: { Upgrade: 'websocket' } });

  it('refuses a connection when 50 are already open', async () => {
    const live = Array.from({ length: 50 }, () => socket(nowSec() + 1000));
    expect((await createDo(live).fetch(upgrade())).status).toBe(429);
  });

  it('closes expired connections before counting them', async () => {
    const old = Array.from({ length: 50 }, () => socket(nowSec() - 1));
    // Past the limit check the fake runtime has no WebSocketPair, which proves it got through
    await expect(createDo(old).fetch(upgrade())).rejects.toThrow(/WebSocketPair/);
    for (const ws of old) expect(ws.close).toHaveBeenCalledWith(4001, 'Session expired');
  });

  it('closes a connection that sends large messages', () => {
    const ws = socket();
    createDo([]).webSocketMessage(ws as unknown as WebSocket, 'x'.repeat(2000));
    expect(ws.close).toHaveBeenCalledWith(1009, 'Message too big');
  });
});

describe('static page headers', () => {
  it('only let the page connect to its own server', () => {
    const headers = readFileSync(new URL('../../web/public/_headers', import.meta.url), 'utf8');
    expect(headers).toContain("connect-src 'self';");
  });
});
