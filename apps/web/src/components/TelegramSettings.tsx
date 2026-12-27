import { useState } from 'react';
import { api, ApiError } from '../api/client';
import type { TelegramChat } from '../types';

const INPUT =
  'w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500';
const BUTTON =
  'px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-xs text-zinc-100 transition cursor-pointer';

interface TelegramSettingsProps {
  token: string;
  tokenSaved: boolean;
  chatId: string;
  onToken: (value: string) => void;
  onChatId: (value: string) => void;
  onRemove: () => void;
}

export function TelegramSettings({
  token,
  tokenSaved,
  chatId,
  onToken,
  onChatId,
  onRemove,
}: TelegramSettingsProps) {
  const [chats, setChats] = useState<TelegramChat[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function findChats() {
    setSearching(true);
    setError(null);
    setChats(null);
    try {
      setChats((await api.findTelegramChats(token.trim() || undefined)).chats);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not look up chats');
    } finally {
      setSearching(false);
    }
  }

  return (
    <fieldset className="space-y-2.5 pt-3 border-t border-zinc-800">
      <legend className="sr-only">Telegram</legend>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-zinc-300">Telegram</span>
        {tokenSaved && (
          <button
            type="button"
            onClick={onRemove}
            className="text-xs text-rose-300 hover:text-rose-200 cursor-pointer"
          >
            Remove Telegram
          </button>
        )}
      </div>
      <ol className="list-decimal pl-4 space-y-1 text-[11px] text-zinc-400 leading-relaxed">
        <li>
          In Telegram, open{' '}
          <a
            href="https://t.me/BotFather"
            target="_blank"
            rel="noreferrer"
            className="text-emerald-300 hover:underline"
          >
            @BotFather
          </a>
          , send <code>/newbot</code> and copy the token here.
        </li>
        <li>Open your new bot and send it any message.</li>
        <li>Press “Find my chat”, choose yourself, then save.</li>
      </ol>
      <div>
        <label htmlFor="telegram-token" className="block text-xs text-zinc-300 mb-1">
          Bot token
        </label>
        <input
          id="telegram-token"
          type="password"
          autoComplete="off"
          value={token}
          onChange={(e) => onToken(e.target.value)}
          placeholder={tokenSaved ? 'Saved. Leave empty to keep it' : 'Paste the token'}
          className={INPUT}
        />
      </div>
      <div>
        <label htmlFor="telegram-chat" className="block text-xs text-zinc-300 mb-1">
          Chat ID
        </label>
        <div className="flex gap-2">
          <input
            id="telegram-chat"
            type="text"
            value={chatId}
            onChange={(e) => onChatId(e.target.value)}
            placeholder="123456789"
            className={INPUT}
          />
          <button
            type="button"
            disabled={searching || (!token.trim() && !tokenSaved)}
            onClick={findChats}
            className={`${BUTTON} shrink-0`}
          >
            {searching ? 'Searching…' : 'Find my chat'}
          </button>
        </div>
      </div>
      <div aria-live="polite" className="space-y-1.5 text-xs">
        {error && <p className="text-rose-300">{error}</p>}
        {chats?.length === 0 && (
          <p className="text-amber-300">No chats found. Send your bot a message, then try again.</p>
        )}
        {chats && chats.length > 0 && (
          <>
            <p className="text-zinc-400">
              Anyone can write to a bot, so choose only a chat you recognise:
            </p>
            <div className="flex flex-wrap gap-2">
              {chats.map((chat) => (
                <button
                  key={chat.id}
                  type="button"
                  onClick={() => {
                    onChatId(chat.id);
                    setChats(null);
                  }}
                  className={BUTTON}
                >
                  {chat.name}
                  {chat.type !== 'private' && ` (${chat.type})`}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <p className="text-[11px] text-zinc-500 leading-relaxed">
        Alerts and digests, including car names, pass through Telegram’s servers. Bot chats are not
        end-to-end encrypted.
      </p>
    </fieldset>
  );
}
