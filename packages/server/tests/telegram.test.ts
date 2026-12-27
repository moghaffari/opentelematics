import {
  CostGovernor,
  IdentityProviderRegistry,
  ProviderRegistry,
  signSessionToken,
  type AlertRecord,
  type SessionPayload,
} from '@opentelematics/core';
import { SimulatorProvider } from '@opentelematics/provider-simulator';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { notifyVehicleAlerts } from '../src/notifications.js';
import { ALERT_CONFIG_SETTING_KEY, loadAlertConfig } from '../src/poller.js';
import type { ServerDeps } from '../src/types.js';

const T0 = 1_750_000_000_000;
// Built from parts so secret scanners don't mistake it for a real token
const TOKEN = ['123456789', 'B'.repeat(35)].join(':');
const drivers: NodeSqliteSqlDriver[] = [];
afterEach(() => {
  while (drivers.length > 0) drivers.pop()!.close();
});

async function setup({ demo = false } = {}) {
  const driver = new NodeSqliteSqlDriver(':memory:');
  drivers.push(driver);
  await runMigrations(driver);
  const storage = new SqliteStorageAdapter(driver);
  const providers = new ProviderRegistry();
  const simulator = new SimulatorProvider({ initialNowMs: T0 });
  providers.register(simulator);
  const sent: Array<{ url: string; body: string }> = [];
  const network = { status: 200, json: { ok: true } as unknown };
  const base: ServerDeps = {
    storage,
    providers,
    identityProviders: new IdentityProviderRegistry(),
    costGovernor: new CostGovernor(),
    encryptionKey: 'test-encryption-key-32-bytes-minimum!!',
    sessionSecret: 'test-session-secret-32-bytes-minimum!!',
    simulator,
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input), body: String(init?.body ?? '') });
      return new Response(JSON.stringify(network.json), { status: network.status });
    }) as typeof fetch,
  };
  const token = await signSessionToken<SessionPayload>(
    { sub: 'u1', email: 'owner@example.com', role: 'owner', authProvider: 'local', mfaVerified: true },
    base.sessionSecret,
    3600,
  );
  const app = createApp({ ...base, demoMode: demo, runtime: 'test' });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, text, json: JSON.parse(text) as any };
  };
  return { base, storage, sent, network, call };
}

describe('Telegram alerts', () => {
  it('stores the bot token encrypted and never returns it', async () => {
    const { storage, call } = await setup();
    const saved = await call('PATCH', '/api/alerts/config', {
      telegramBotToken: TOKEN,
      telegramChatId: '42',
    });
    expect(saved.status).toBe(200);
    expect(saved.json.config).toMatchObject({ telegramBotTokenSet: true, telegramChatId: '42' });

    const read = await call('GET', '/api/alerts/config');
    expect(read.json.config.telegramBotTokenSet).toBe(true);
    const stored = (await storage.getSetting(ALERT_CONFIG_SETTING_KEY))!.valueJson;
    for (const text of [saved.text, read.text, stored]) expect(text).not.toContain(TOKEN);
    for (const text of [saved.text, read.text]) expect(text).not.toContain('Encrypted');
  });

  it('keeps the token when other settings change, and removes it when cleared', async () => {
    const { call, sent } = await setup();
    await call('PATCH', '/api/alerts/config', { telegramBotToken: TOKEN, telegramChatId: '42' });
    const other = await call('PATCH', '/api/alerts/config', { lowSocThreshold: 30 });
    expect(other.json.config).toMatchObject({ telegramBotTokenSet: true, telegramChatId: '42' });
    const cleared = await call('PATCH', '/api/alerts/config', { telegramBotToken: null });
    expect(cleared.json.config.telegramBotTokenSet).toBe(false);
    await call('POST', '/api/alerts/test');
    expect(sent).toHaveLength(0);
  });

  it.each([{ telegramBotToken: 'nope' }, { telegramBotToken: 5 }, { telegramChatId: 'not a chat' }])(
    'refuses %o',
    async (body) => {
      const { call } = await setup();
      expect((await call('PATCH', '/api/alerts/config', body)).status).toBe(400);
    },
  );

  it('sends the test alert, and names a channel that failed', async () => {
    const { call, sent, network } = await setup();
    await call('PATCH', '/api/alerts/config', { telegramBotToken: TOKEN, telegramChatId: '42' });
    const ok = await call('POST', '/api/alerts/test');
    expect(ok.json).toMatchObject({ delivered: ['telegram'], failed: [] });
    expect(sent[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(JSON.parse(sent[0]!.body)).toMatchObject({ chat_id: '42' });
    network.status = 403;
    const failed = await call('POST', '/api/alerts/test');
    expect(failed.json).toMatchObject({ delivered: [], failed: ['telegram'] });
  });

  it('sends vehicle alerts', async () => {
    const { base, call, sent } = await setup();
    await call('PATCH', '/api/alerts/config', { telegramBotToken: TOKEN, telegramChatId: '42' });
    const alert = {
      id: 'a', vehicleId: 'v', type: 'low_soc', severity: 'warning', title: 'Low Battery',
      message: '15% left', acknowledged: false, createdAt: T0,
    } as AlertRecord;
    const config = await loadAlertConfig(base);
    await notifyVehicleAlerts(base, { id: 'v', displayName: 'Car' }, [alert], config, T0);
    expect(JSON.parse(sent[0]!.body).text).toBe('🪫 Low Battery\nCar: 15% left');
    await notifyVehicleAlerts(base, { id: 'v', displayName: 'Car' }, [alert], config, T0 + 60_000);
    expect(sent).toHaveLength(1);
  });

  it('finds chats with a new token or the saved one', async () => {
    const { call, network } = await setup();
    network.json = {
      ok: true,
      result: [{ update_id: 1, message: { chat: { id: 42, type: 'private', first_name: 'Sam' } } }],
    };
    const chats = [{ id: '42', name: 'Sam', type: 'private' }];
    expect((await call('POST', '/api/alerts/telegram/chats', {})).status).toBe(400);
    expect((await call('POST', '/api/alerts/telegram/chats', { botToken: TOKEN })).json).toEqual({ chats });
    await call('PATCH', '/api/alerts/config', { telegramBotToken: TOKEN });
    expect((await call('POST', '/api/alerts/telegram/chats', {})).json).toEqual({ chats });
    network.status = 401;
    const refused = await call('POST', '/api/alerts/telegram/chats', {});
    expect(refused.status).toBe(400);
    expect(refused.text).not.toContain(TOKEN);
  });

  it('contacts nobody in Demo Mode', async () => {
    const { call, sent } = await setup({ demo: true });
    const res = await call('POST', '/api/alerts/telegram/chats', { botToken: TOKEN });
    expect(res.status).toBe(400);
    expect(sent).toHaveLength(0);
  });
});
