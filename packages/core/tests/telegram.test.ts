import { describe, expect, it, vi } from 'vitest';
import { TelegramNotifier, isTelegramBotToken, isTelegramChatId, listTelegramChats } from '../src/index.js';

// Built from parts so secret scanners don't mistake it for a real token
const TOKEN = ['123456789', 'A'.repeat(35)].join(':');
const reply = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('Telegram settings', () => {
  it('accepts only values shaped like a bot token', () => {
    expect(isTelegramBotToken(TOKEN)).toBe(true);
    for (const bad of ['', 'abc', `${TOKEN}/../x`, `${TOKEN}?a=1`, ` ${TOKEN}`, `${TOKEN}\n`]) {
      expect(isTelegramBotToken(bad)).toBe(false);
    }
  });

  it('accepts personal, group and public channel chat IDs', () => {
    for (const ok of ['42', '-1001234567890', '@my_channel']) expect(isTelegramChatId(ok)).toBe(true);
    for (const bad of ['', 'me', '4 2', '--1', '@a', '42\n']) expect(isTelegramChatId(bad)).toBe(false);
  });
});

describe('TelegramNotifier', () => {
  const payload = { title: 'Low <Battery>', body: 'My_Car: 15% & falling', severity: 'warning' as const };

  it('sends an icon, a bold title and the text to the chat', async () => {
    const fetchImpl = reply({ ok: true });
    await new TelegramNotifier({ botToken: TOKEN, chatId: '42', fetchImpl }).send(payload);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    // No parse_mode: a car name with "_" or "<" must not break or format the message
    expect(JSON.parse(String(init?.body))).toEqual({
      chat_id: '42',
      text: '⚠️ Low <Battery>\nMy_Car: 15% & falling',
      entities: [{ type: 'bold', offset: 3, length: 13 }],
    });
  });

  it.each([
    ['low_soc', '🪫'],
    ['charge_complete', '🔋'],
    ['charge_stopped', '🔌'],
    ['telemetry_digest', '📊'],
    ['something_new', '⚠️'],
  ])('marks %s with %s and bolds exactly the title', async (code, icon) => {
    const fetchImpl = reply({ ok: true });
    await new TelegramNotifier({ botToken: TOKEN, chatId: '42', fetchImpl }).send({ ...payload, code });
    const { text, entities } = JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body));
    expect(text.startsWith(`${icon} `)).toBe(true);
    expect(text.substr(entities[0].offset, entities[0].length)).toBe('Low <Battery>');
  });

  it("shortens a text over Telegram's limit", async () => {
    const fetchImpl = reply({ ok: true });
    await new TelegramNotifier({ botToken: TOKEN, chatId: '42', fetchImpl }).send({
      ...payload,
      body: 'x'.repeat(9000),
    });
    const { text } = JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body)) as { text: string };
    expect(text).toHaveLength(4096);
    expect(text.endsWith('…')).toBe(true);
  });

  it('fails without revealing the token', async () => {
    const send = new TelegramNotifier({ botToken: TOKEN, chatId: '42', fetchImpl: reply({}, 403) }).send(payload);
    await expect(send).rejects.toThrow('HTTP 403');
    await expect(send).rejects.not.toThrow(TOKEN);
    expect(() => new TelegramNotifier({ botToken: 'secret-typo', chatId: '42' })).toThrow(
      /^(?!.*secret-typo)/,
    );
  });
});

describe('listTelegramChats', () => {
  it('returns each chat that wrote to the bot once, newest first', async () => {
    const fetchImpl = reply({
      ok: true,
      result: [
        { update_id: 1, message: { chat: { id: 42, type: 'private', first_name: 'Sam', last_name: 'Lee' } } },
        { update_id: 2, my_chat_member: { chat: { id: -100, type: 'group', title: 'Family' } } },
        { update_id: 3, message: { chat: { id: 42, type: 'private', first_name: 'Sam', last_name: 'Lee' } } },
        { update_id: 4, poll: {} },
      ],
    });
    expect(await listTelegramChats(TOKEN, fetchImpl)).toEqual([
      { id: '42', name: 'Sam Lee', type: 'private' },
      { id: '-100', name: 'Family', type: 'group' },
    ]);
  });

  it.each([
    [401, 'token'],
    [404, 'token'],
    [409, 'another program'],
    [500, 'HTTP 500'],
  ])('explains HTTP %i', async (status, text) => {
    await expect(listTelegramChats(TOKEN, reply({ ok: false }, status))).rejects.toThrow(text);
  });
});
