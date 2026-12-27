import type { NotificationPayload, Notifier } from '../ports/storage.js';
import { notificationIcon } from './notification-icons.js';

const TELEGRAM_API = 'https://api.telegram.org';
const TIMEOUT_MS = 5000;
/** Telegram rejects longer messages. */
const MAX_TEXT_LENGTH = 4096;

const BOT_TOKEN_RE = /^\d{5,20}:[A-Za-z0-9_-]{30,64}$/;
/** A person or group number, or the @name of a public channel. */
const CHAT_ID_RE = /^(-?\d{1,20}|@[A-Za-z]\w{3,31})$/;

export function isTelegramBotToken(value: string): boolean {
  return BOT_TOKEN_RE.test(value);
}

export function isTelegramChatId(value: string): boolean {
  return CHAT_ID_RE.test(value);
}

/** The address contains the bot token: never log it or put it in an error message. */
function botUrl(botToken: string, method: string): string {
  if (!isTelegramBotToken(botToken)) throw new Error('Invalid Telegram bot token');
  return `${TELEGRAM_API}/bot${botToken}/${method}`;
}

export interface TelegramNotifierOptions {
  botToken: string;
  chatId: string;
  fetchImpl?: typeof fetch;
}

export class TelegramNotifier implements Notifier {
  readonly id = 'telegram';
  private readonly url: string;
  private readonly chatId: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: TelegramNotifierOptions) {
    this.url = botUrl(options.botToken, 'sendMessage');
    if (!isTelegramChatId(options.chatId)) throw new Error('Invalid Telegram chat ID');
    this.chatId = options.chatId;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async send(payload: NotificationPayload): Promise<void> {
    const icon = `${notificationIcon(payload).emoji} `;
    const text = `${icon}${payload.title}\n${payload.body}`;
    const res = await this.fetchImpl(this.url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json' },
      // Bold is set by position (no parse_mode), so car names can't break or format the message
      body: JSON.stringify({
        chat_id: this.chatId,
        text: text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH - 1)}…` : text,
        entities: [{ type: 'bold', offset: icon.length, length: payload.title.length }],
      }),
    });
    if (!res.ok) throw new Error(`TelegramNotifier failed with HTTP ${res.status}`);
  }
}

export interface TelegramChat {
  id: string;
  name: string;
  type: string;
}

interface RawChat {
  id: number;
  type: string;
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

/** A problem the owner can fix; the message is safe to show. */
export class TelegramSetupError extends Error {}

/**
 * Chats that recently wrote to the bot, newest first. Anyone can write to a bot, so the owner
 * must pick the right one.
 */
export async function listTelegramChats(
  botToken: string,
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<TelegramChat[]> {
  const res = await fetchImpl(botUrl(botToken, 'getUpdates'), {
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 401 || res.status === 404) {
    throw new TelegramSetupError('Telegram does not accept this bot token.');
  }
  if (res.status === 409) {
    throw new TelegramSetupError(
      'This bot is already used by another program. Create a new bot, or enter the chat ID yourself.',
    );
  }
  if (!res.ok) throw new TelegramSetupError(`Telegram answered with HTTP ${res.status}.`);

  const { result } = (await res.json()) as {
    result?: Array<Partial<Record<'message' | 'channel_post' | 'my_chat_member', { chat: RawChat }>>>;
  };
  const chats = new Map<string, TelegramChat>();
  for (const update of [...(result ?? [])].reverse()) {
    const chat = (update.message ?? update.channel_post ?? update.my_chat_member)?.chat;
    if (!chat || chats.has(String(chat.id))) continue;
    const person = [chat.first_name, chat.last_name].filter(Boolean).join(' ');
    chats.set(String(chat.id), {
      id: String(chat.id),
      name: chat.title || person || chat.username || String(chat.id),
      type: chat.type,
    });
  }
  return [...chats.values()];
}
