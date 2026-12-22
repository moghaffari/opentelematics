import {
  CostGovernor,
  IdentityProviderRegistry,
  ProviderRegistry,
  generateTotpCode,
  type IdentityProvider,
} from '@opentelematics/core';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { EventHub } from '../src/events.js';

const START = 1_750_000_000_000;
const drivers: NodeSqliteSqlDriver[] = [];
afterEach(() => {
  vi.useRealTimers();
  while (drivers.length > 0) drivers.pop()!.close();
});

async function harness(options: { identityProviders?: IdentityProvider[]; trustProxy?: boolean; publicOrigin?: string } = {}) {
  const driver = new NodeSqliteSqlDriver(':memory:');
  drivers.push(driver);
  await runMigrations(driver);
  const storage = new SqliteStorageAdapter(driver);
  const clock = { now: START };
  const identityProviders = new IdentityProviderRegistry();
  options.identityProviders?.forEach((p) => identityProviders.register(p));
  const eventHub = new EventHub();
  const app = createApp({
    storage,
    providers: new ProviderRegistry(),
    identityProviders,
    costGovernor: new CostGovernor(),
    encryptionKey: 'test-encryption-key-32-bytes-minimum!!',
    sessionSecret: 'test-session-secret-32-bytes-minimum!!',
    runtime: 'test',
    now: () => clock.now,
    trustProxy: options.trustProxy,
    publicOrigin: options.publicOrigin,
    authRateLimit: { maxAttempts: 100 },
    allowedOAuthEmails: ['x@example.com'],
    eventHub,
  });
  const post = async (path: string, token: string | null, body: unknown = {}) => {
    const res = await app.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  const code = (secret: string) => generateTotpCode(secret, clock.now);
  const login = () => post('/api/auth/login', null, { email: 'o@example.com', password: 'correct-horse' });

  async function owner() {
    const setup = await post('/api/auth/setup', null, { email: 'o@example.com', password: 'correct-horse' });
    const enroll = await post('/api/auth/mfa/enroll', setup.body.token);
    const secret = enroll.body.secret as string;
    const verify = await post('/api/auth/mfa/verify', setup.body.token, { code: await code(secret) });
    expect(verify.status).toBe(200);
    clock.now += 60_000;
    return { token: verify.body.token as string, secret, recoveryCodes: enroll.body.recoveryCodes as string[] };
  }
  return { app, storage, clock, post, code, login, owner, eventHub };
}

const auth = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

describe('replacing the MFA device', () => {
  it('needs a current code', async () => {
    const h = await harness();
    const { token, secret } = await h.owner();
    expect((await h.post('/api/auth/mfa/enroll', token)).status).toBe(401);
    expect((await h.post('/api/auth/mfa/enroll', token, { code: '000000' })).status).toBe(401);
    expect((await h.post('/api/auth/mfa/enroll', token, { code: await h.code(secret) })).status).toBe(200);
  });

  it('keeps the old device working until the new one is confirmed', async () => {
    const h = await harness();
    const { token, secret } = await h.owner();
    await h.post('/api/auth/mfa/enroll', token, { code: await h.code(secret) });
    h.clock.now += 60_000;

    const again = (await h.login()).body.token as string;
    expect((await h.post('/api/auth/mfa/verify', again, { code: await h.code(secret) })).status).toBe(200);
  });

  it('does not let a password-only session confirm the new device', async () => {
    const h = await harness();
    const { token, secret } = await h.owner();
    const enroll = await h.post('/api/auth/mfa/enroll', token, { code: await h.code(secret) });
    const pre = (await h.login()).body.token as string;
    const res = await h.post('/api/auth/mfa/verify', pre, { code: await h.code(enroll.body.secret) });
    expect(res.status).toBe(401);
  });

  it('switches to the new device and signs out other sessions once confirmed', async () => {
    const h = await harness();
    const { token, secret, recoveryCodes } = await h.owner();
    const pre = (await h.login()).body.token as string;
    const other = (await h.post('/api/auth/mfa/verify', pre, { code: await h.code(secret) })).body.token as string;
    h.clock.now += 60_000;
    const enroll = await h.post('/api/auth/mfa/enroll', token, { code: await h.code(secret) });
    expect((await h.app.request('/api/vehicles', auth(other))).status).toBe(200);

    const confirmed = await h.post('/api/auth/mfa/verify', token, { code: await h.code(enroll.body.secret) });
    expect(confirmed.status).toBe(200);
    expect((await h.app.request('/api/vehicles', auth(other))).status).toBe(401);
    expect((await h.app.request('/api/vehicles', auth(confirmed.body.token))).status).toBe(200);

    h.clock.now += 60_000;
    const fresh = (await h.login()).body.token as string;
    expect((await h.post('/api/auth/mfa/verify', fresh, { code: await h.code(secret) })).status).toBe(401);
    expect((await h.post('/api/auth/mfa/verify', fresh, { code: recoveryCodes[0] })).status).toBe(401);
    expect((await h.post('/api/auth/mfa/verify', fresh, { code: await h.code(enroll.body.secret) })).status).toBe(200);
  });
});

describe('single sign-on', () => {
  it('sends a PKCE challenge and returns its verifier only from the browser cookie', async () => {
    const seen: { challenge?: string; verifier?: string } = {};
    const provider: IdentityProvider = {
      id: 'fake',
      displayName: 'Fake',
      protocol: 'oidc',
      buildAuthorizeUrl: (state, _redirect, pkce) => {
        seen.challenge = pkce?.codeChallenge;
        return `https://idp.example/auth?state=${encodeURIComponent(state)}`;
      },
      exchangeCode: async (_code, _redirect, pkce) => {
        seen.verifier = pkce?.codeVerifier;
        return { providerId: 'fake', subject: '1', email: 'x@example.com', emailVerified: true };
      },
    };
    const h = await harness({ identityProviders: [provider] });
    const start = await h.app.request('/api/auth/oauth/fake/start');
    const location = start.headers.get('Location')!;
    const cookie = start.headers.get('Set-Cookie')!.split(';')[0]!;
    const state = new URL(location).searchParams.get('state')!;
    const done = await h.app.request(`/api/auth/oauth/fake/callback?code=c&state=${encodeURIComponent(state)}`, {
      headers: { Cookie: cookie },
    });
    expect(done.status).toBe(302);

    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seen.verifier));
    expect(Buffer.from(digest).toString('base64url')).toBe(seen.challenge);
    // State travels through the provider and the address bar, so it must not give the verifier away
    expect(Buffer.from(state.split('.')[1]!, 'base64url').toString()).not.toContain(seen.verifier);
  });
});

describe('live event stream', () => {
  it('ends after an hour so a revoked token cannot keep listening', async () => {
    const h = await harness();
    const { token } = await h.owner();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const res = await h.app.request('/api/events/stream', auth(token));
    const reader = res.body!.getReader();
    expect((await reader.read()).done).toBe(false);
    expect(h.eventHub.listenerCount).toBe(1);
    vi.advanceTimersByTime(3_600_000);
    expect((await reader.read()).done).toBe(true);
    expect(h.eventHub.listenerCount).toBe(0);
  });
});

describe('request limits and headers', () => {
  it('ignores X-Real-IP, which a proxy may pass through from the client', async () => {
    const h = await harness({ trustProxy: true });
    await h.app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': '6.6.6.6' },
      body: JSON.stringify({ email: 'o@example.com', password: 'correct-horse' }),
    });
    const [log] = await h.storage.listAuditLogs({ limit: 1 });
    expect(log!.ip).not.toBe('6.6.6.6');
  });

  it('only lets the page connect to its own server', async () => {
    const h = await harness();
    const csp = (await h.app.request('/api/health')).headers.get('Content-Security-Policy')!;
    expect(csp).toContain("connect-src 'self';");
    for (const rule of ["object-src 'none'", "base-uri 'self'", "form-action 'self'"]) expect(csp).toContain(rule);
  });

  it('accepts the bearer scheme in any case', async () => {
    const h = await harness();
    const { token } = await h.owner();
    const res = await h.app.request('/api/vehicles', { headers: { Authorization: `bearer ${token}` } });
    expect(res.status).toBe(200);
  });

  it('works with a public address written without its scheme or with a trailing slash', async () => {
    const redirects: string[] = [];
    const provider: IdentityProvider = {
      id: 'fake',
      displayName: 'Fake',
      protocol: 'oidc',
      buildAuthorizeUrl: (_s, redirect) => {
        redirects.push(redirect);
        return 'https://idp.example/';
      },
      exchangeCode: async () => {
        throw new Error('unused');
      },
    };
    for (const publicOrigin of ['car.example.com', 'https://car.example.com/']) {
      const h = await harness({ identityProviders: [provider], publicOrigin });
      await h.app.request('/api/auth/oauth/fake/start');
    }
    const want = 'https://car.example.com/api/auth/oauth/fake/callback';
    expect(redirects).toEqual([want, want]);
  });

  it('refuses notes, tariff names and invoice numbers that are far too long', async () => {
    const h = await harness();
    const { token } = await h.owner();
    const base = { id: 'x', vehicleId: 'v' };
    vi.spyOn(h.storage, 'getDrive').mockResolvedValue(base as never);
    vi.spyOn(h.storage, 'getChargeSession').mockResolvedValue(base as never);
    const patch = (path: string, body: unknown) =>
      h.app.request(path, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const long = 'x'.repeat(5000);
    expect((await patch('/api/drives/x', { notes: long })).status).toBe(400);
    for (const field of ['notes', 'tariffName', 'invoiceNumber']) {
      expect((await patch('/api/charges/x', { [field]: long })).status, field).toBe(400);
    }
  });
});
