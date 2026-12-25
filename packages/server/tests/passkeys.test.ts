import {
  CostGovernor,
  IdentityProviderRegistry,
  ProviderRegistry,
  generateTotpCode,
  hashPassword,
} from '@opentelematics/core';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { SoftwarePasskey } from './software-passkey.js';

const ORIGIN = 'https://cars.example.com';
const drivers: NodeSqliteSqlDriver[] = [];
afterEach(() => {
  while (drivers.length > 0) drivers.pop()!.close();
});

async function harness(
  options: { publicOrigin?: string | null; maxAttempts?: number; demoMode?: boolean } = {},
) {
  const driver = new NodeSqliteSqlDriver(':memory:');
  drivers.push(driver);
  await runMigrations(driver);
  const storage = new SqliteStorageAdapter(driver);
  const clock = { now: 1_750_000_000_000 };
  const app = createApp({
    storage,
    providers: new ProviderRegistry(),
    identityProviders: new IdentityProviderRegistry(),
    costGovernor: new CostGovernor(),
    encryptionKey: 'test-encryption-key-32-bytes-minimum!!',
    sessionSecret: 'test-session-secret-32-bytes-minimum!!',
    runtime: 'test',
    now: () => clock.now,
    demoMode: options.demoMode,
    publicOrigin: options.publicOrigin === null ? undefined : (options.publicOrigin ?? ORIGIN),
    authRateLimit: { maxAttempts: options.maxAttempts ?? 100 },
  });
  const call = async (
    method: string,
    path: string,
    token: string | null = null,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const res = await app.request(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  const post = (path: string, token: string | null = null, body: unknown = {}) =>
    call('POST', path, token, body);

  /** A new code each time: the app accepts each one only once. */
  const code = (secret: string) => {
    clock.now += 60_000;
    return generateTotpCode(secret, clock.now);
  };

  async function enrol(preToken: string) {
    const enroll = await post('/api/auth/mfa/enroll', preToken);
    const secret = enroll.body.secret as string;
    const verify = await post('/api/auth/mfa/verify', preToken, { code: await code(secret) });
    expect(verify.status).toBe(200);
    return {
      token: verify.body.token as string,
      secret,
      recoveryCodes: enroll.body.recoveryCodes as string[],
    };
  }

  async function owner() {
    const setup = await post('/api/auth/setup', null, {
      email: 'o@example.com',
      password: 'correct-horse',
    });
    return enrol(setup.body.token);
  }

  async function viewer() {
    await storage.createUser({
      id: 'viewer-1',
      email: 'v@example.com',
      displayName: 'Viewer',
      role: 'viewer',
      passwordHash: await hashPassword('correct-horse'),
      authProvider: 'local',
      authSubject: null,
      mfaEnabled: false,
      mfaSecretEncrypted: null,
      mfaRecoveryHashesJson: null,
      createdAt: clock.now,
      updatedAt: clock.now,
    });
    const login = await post('/api/auth/login', null, {
      email: 'v@example.com',
      password: 'correct-horse',
    });
    return enrol(login.body.token);
  }

  async function addPasskey(user: { token: string; secret: string }, name = 'My phone') {
    const device = new SoftwarePasskey(ORIGIN);
    const options = await post('/api/auth/passkeys/register/options', user.token, {
      code: await code(user.secret),
    });
    expect(options.status).toBe(200);
    const added = await post('/api/auth/passkeys/register/verify', user.token, {
      name,
      response: device.create(options.body as never),
    });
    expect(added.status).toBe(201);
    return { device, id: added.body.passkey.id as string };
  }

  const challenge = async () =>
    (await post('/api/auth/passkeys/login/options')).body as { challenge: string };
  const signIn = (response: unknown) => post('/api/auth/passkeys/login/verify', null, { response });

  return { app, storage, clock, call, post, code, owner, viewer, addPasskey, challenge, signIn };
}

describe('signing in with a passkey', () => {
  it('signs in fully, without a password or code', async () => {
    const h = await harness();
    const { device } = await h.addPasskey(await h.owner());

    const res = await h.signIn(device.get(await h.challenge()));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ mfaVerified: true, user: { email: 'o@example.com' } });
    expect((await h.call('GET', '/api/vehicles', res.body.token)).status).toBe(200);
  });

  it('asks the device for a face, fingerprint or PIN, and names no accounts', async () => {
    const h = await harness();
    await h.addPasskey(await h.owner());
    const options = (await h.challenge()) as Record<string, any>;
    expect(options).toMatchObject({ rpId: 'cars.example.com', userVerification: 'required' });
    expect(options.allowCredentials ?? []).toEqual([]);
  });

  it.each([
    ['another website', { origin: 'https://evil.example' }],
    ['a passkey for another host', { rpId: 'evil.example' }],
    ['no face, fingerprint or PIN check', { userVerified: false }],
    ['another account', { userHandle: Buffer.from('someone-else').toString('base64url') }],
  ])('refuses %s', async (_name, overrides) => {
    const h = await harness();
    const { device } = await h.addPasskey(await h.owner());
    expect((await h.signIn(device.get(await h.challenge(), overrides))).status).toBe(401);
  });

  it('accepts each challenge once', async () => {
    const h = await harness();
    const { device } = await h.addPasskey(await h.owner());
    const answer = device.get(await h.challenge());
    expect((await h.signIn(answer)).status).toBe(200);
    expect((await h.signIn(answer)).status).toBe(401);
  });

  it('refuses an expired challenge and one the server never sent', async () => {
    const h = await harness();
    const { device } = await h.addPasskey(await h.owner());
    const old = await h.challenge();
    h.clock.now += 5 * 60_000 + 1;
    expect((await h.signIn(device.get(old))).status).toBe(401);
    const made = Buffer.from('made-up-challenge').toString('base64url');
    expect((await h.signIn(device.get({ challenge: made }))).status).toBe(401);
  });

  it('refuses a challenge that was meant for adding a passkey', async () => {
    const h = await harness();
    const user = await h.owner();
    const { device } = await h.addPasskey(user);
    const options = await h.post('/api/auth/passkeys/register/options', user.token, {
      code: await h.code(user.secret),
    });
    expect((await h.signIn(device.get(options.body as never))).status).toBe(401);
  });

  it('refuses a passkey nobody added, and one signed by a different key', async () => {
    const h = await harness();
    const { device } = await h.addPasskey(await h.owner());
    const stranger = new SoftwarePasskey(ORIGIN);
    expect((await h.signIn(stranger.get(await h.challenge()))).status).toBe(401);
    const forged = { ...stranger.get(await h.challenge()), id: device.id, rawId: device.id };
    expect((await h.signIn(forged)).status).toBe(401);
  });

  it('refuses a copied passkey whose use counter went back', async () => {
    const h = await harness();
    const { device } = await h.addPasskey(await h.owner());
    expect((await h.signIn(device.get(await h.challenge(), { counter: 5 }))).status).toBe(200);
    expect((await h.signIn(device.get(await h.challenge(), { counter: 5 }))).status).toBe(401);
    expect((await h.signIn(device.get(await h.challenge(), { counter: 6 }))).status).toBe(200);
  });

  it.each([[null], [{}], [{ id: 5 }], [{ id: 'x', response: { clientDataJSON: '%%%' } }]])(
    'answers malformed input %j with an error, not a crash',
    async (response) => {
      const h = await harness();
      expect((await h.signIn(response)).status).toBe(401);
    },
  );

  it('limits attempts', async () => {
    const h = await harness({ maxAttempts: 2 });
    expect((await h.signIn({})).status).toBe(401);
    expect((await h.signIn({})).status).toBe(401);
    expect((await h.signIn({})).status).toBe(429);
  });
});

describe('adding a passkey', () => {
  it('needs a full sign-in and a fresh code', async () => {
    const h = await harness();
    const user = await h.owner();
    const path = '/api/auth/passkeys/register/options';
    expect((await h.post(path)).status).toBe(401);
    const login = { email: 'o@example.com', password: 'correct-horse' };
    const pre = (await h.post('/api/auth/login', null, login)).body.token as string;
    expect((await h.post(path, pre, { code: await h.code(user.secret) })).status).toBe(403);
    expect((await h.post(path, user.token)).status).toBe(401);
    expect((await h.post(path, user.token, { code: '000000' })).status).toBe(401);
    expect((await h.post(path, user.token, { code: user.recoveryCodes[0] })).status).toBe(200);
  });

  it('works for viewers, who see and manage only their own', async () => {
    const h = await harness();
    const owner = await h.owner();
    const own = await h.addPasskey(owner, 'Owner phone');
    const viewer = await h.viewer();
    const { device } = await h.addPasskey(viewer, 'Viewer phone');

    const list = await h.call('GET', '/api/auth/passkeys', viewer.token);
    expect(list.body.passkeys.map((p: { name: string }) => p.name)).toEqual(['Viewer phone']);
    expect(JSON.stringify(list.body)).not.toContain('publicKey');

    const path = `/api/auth/passkeys/${own.id}`;
    expect((await h.call('PATCH', path, viewer.token, { name: 'Mine' })).status).toBe(404);
    const code = await h.code(viewer.secret);
    expect((await h.post(`${path}/remove`, viewer.token, { code })).status).toBe(404);

    const res = await h.signIn(device.get(await h.challenge()));
    expect(res.body.user).toMatchObject({ email: 'v@example.com', role: 'viewer' });
  });

  it('refuses a challenge given to another user', async () => {
    const h = await harness();
    const owner = await h.owner();
    const viewer = await h.viewer();
    const options = await h.post('/api/auth/passkeys/register/options', owner.token, {
      code: await h.code(owner.secret),
    });
    const res = await h.post('/api/auth/passkeys/register/verify', viewer.token, {
      response: new SoftwarePasskey(ORIGIN).create(options.body as never),
    });
    expect(res.status).toBe(400);
  });

  it('refuses a device that did not check a face, fingerprint or PIN', async () => {
    const h = await harness();
    const user = await h.owner();
    const options = await h.post('/api/auth/passkeys/register/options', user.token, {
      code: await h.code(user.secret),
    });
    const res = await h.post('/api/auth/passkeys/register/verify', user.token, {
      response: new SoftwarePasskey(ORIGIN).create(options.body as never, { userVerified: false }),
    });
    expect(res.status).toBe(400);
  });

  it('stops at 10 passkeys', async () => {
    const h = await harness();
    const user = await h.owner();
    for (let i = 0; i < 10; i++) await h.addPasskey(user, `Key ${i}`);
    const res = await h.post('/api/auth/passkeys/register/options', user.token, {
      code: await h.code(user.secret),
    });
    expect(res.status).toBe(409);
  });
});

describe('managing passkeys', () => {
  it('renames and shows when a passkey was last used', async () => {
    const h = await harness();
    const user = await h.owner();
    const { device, id } = await h.addPasskey(user);
    const path = `/api/auth/passkeys/${id}`;
    expect((await h.call('PATCH', path, user.token, { name: '  Work laptop ' })).status).toBe(200);
    expect((await h.call('PATCH', path, user.token, { name: '   ' })).status).toBe(400);
    await h.signIn(device.get(await h.challenge()));
    const list = await h.call('GET', '/api/auth/passkeys', user.token);
    expect(list.body.passkeys).toEqual([
      expect.objectContaining({ id, name: 'Work laptop', lastUsedAt: h.clock.now }),
    ]);
  });

  it('removes one with a fresh code, and signs out every other session', async () => {
    const h = await harness();
    const user = await h.owner();
    const { device, id } = await h.addPasskey(user);
    const stolen = (await h.signIn(device.get(await h.challenge()))).body.token as string;
    const path = `/api/auth/passkeys/${id}/remove`;
    expect((await h.post(path, user.token)).status).toBe(401);

    const removed = await h.post(path, user.token, { code: await h.code(user.secret) });
    expect(removed.status).toBe(200);
    expect((await h.signIn(device.get(await h.challenge()))).status).toBe(401);
    expect((await h.call('GET', '/api/vehicles', stolen)).status).toBe(401);
    expect((await h.call('GET', '/api/vehicles', removed.body.token)).status).toBe(200);
  });

  it('is closed to API tokens', async () => {
    const h = await harness();
    const user = await h.owner();
    const made = await h.post('/api/tokens', user.token, { name: 'Script' });
    const pat = made.body.rawToken as string;
    expect(pat).toMatch(/^ot_pat_/);
    expect((await h.call('GET', '/api/auth/passkeys', pat)).status).toBe(403);
    expect((await h.post('/api/auth/passkeys/register/options', pat)).status).toBe(403);
  });

  it('writes the audit log', async () => {
    const h = await harness();
    const user = await h.owner();
    const { device, id } = await h.addPasskey(user);
    await h.signIn(device.get(await h.challenge()));
    await h.post(`/api/auth/passkeys/${id}/remove`, user.token, { code: await h.code(user.secret) });
    const actions = (await h.storage.listAuditLogs()).map((entry) => entry.action);
    expect(actions).toEqual(
      expect.arrayContaining(['auth.passkey_add', 'auth.passkey_login', 'auth.passkey_remove']),
    );
  });
});

describe('where passkeys work', () => {
  const host = async (options: Parameters<typeof harness>[0], url: string) => {
    const h = await harness(options);
    return (await h.call('GET', `${url}/api/auth/providers`)).body.passkeyHost;
  };

  it('uses the public address, or localhost without one', async () => {
    expect(await host({}, 'http://10.0.0.5:3000')).toBe('cars.example.com');
    expect(await host({ publicOrigin: null }, 'http://localhost:3000')).toBe('localhost');
  });

  it('is off for plain http, IP addresses, unknown hosts and the demo', async () => {
    expect(await host({ publicOrigin: 'http://cars.example.com' }, 'http://x')).toBeNull();
    expect(await host({ publicOrigin: 'https://192.168.1.5' }, 'http://x')).toBeNull();
    expect(await host({ publicOrigin: null }, 'http://192.168.1.5:3000')).toBeNull();
    expect(await host({ publicOrigin: null }, 'https://evil.example')).toBeNull();
    expect(await host({ demoMode: true }, ORIGIN)).toBeNull();
    const h = await harness({ publicOrigin: null });
    const res = await h.call('POST', 'https://evil.example/api/auth/passkeys/login/options');
    expect(res.status).toBe(404);
  });

  it('works on localhost behind a dev server on another port', async () => {
    const h = await harness({ publicOrigin: null });
    const user = await h.owner();
    const device = new SoftwarePasskey('http://localhost:5173');
    const at = (path: string, token: string | null, body: unknown) =>
      h.call('POST', `http://localhost:3000${path}`, token, body, { Origin: 'http://localhost:5173' });
    const options = await at('/api/auth/passkeys/register/options', user.token, {
      code: await h.code(user.secret),
    });
    const response = device.create(options.body as never);
    expect((await at('/api/auth/passkeys/register/verify', user.token, { response })).status).toBe(201);
    const challenge = (await at('/api/auth/passkeys/login/options', null, {})).body as never;
    const res = await at('/api/auth/passkeys/login/verify', null, { response: device.get(challenge) });
    expect(res.status).toBe(200);
  });
});
