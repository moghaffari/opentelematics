import { useEffect, useState, type FormEvent } from 'react';
import { Globe } from 'lucide-react';
import { api, ApiError } from '../api/client';

function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * The owner's time zone. AI assistants use it for "yesterday", "this week" and
 * the times they show. Hidden when the user cannot read it (not the owner).
 */
export function TimeZoneCard() {
  const [current, setCurrent] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const browserZone = browserTimeZone();

  useEffect(() => {
    api
      .getTimeZone()
      .then((res) => {
        setCurrent(res.timeZone);
        setInput(res.timeZone);
      })
      .catch((err: unknown) => {
        // Only the owner may read it; any other failure is worth showing
        if (err instanceof ApiError && err.status === 403) return;
        setError(err instanceof ApiError ? err.message : 'Could not load the time zone');
      });
  }, []);

  if (current === null && !error) return null;

  async function save(timeZone: string) {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const res = await api.setTimeZone(timeZone);
      setCurrent(res.timeZone);
      setInput(res.timeZone);
      setMessage(`Time zone set to ${res.timeZone}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save the time zone');
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void save(input.trim());
  }

  return (
    <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
      <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
        <Globe className="w-4 h-4 text-emerald-400" />
        <span>Time Zone</span>
      </div>
      <p className="text-[11px] text-zinc-400 leading-relaxed">
        Used for local days and times, for example when an AI assistant answers &ldquo;how far did
        I drive yesterday?&rdquo;. {current && (
          <>
            Currently <strong className="text-zinc-200">{current}</strong>.
          </>
        )}
      </p>

      {current === 'UTC' && browserZone && browserZone !== 'UTC' && (
        <div className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
          Still set to UTC. Your browser is in {browserZone}; you probably want that.
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Europe/Berlin"
          aria-label="Time zone"
          maxLength={64}
          className="flex-1 min-w-[12rem] bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-zinc-600"
        />
        {browserZone && (
          <button
            type="button"
            disabled={busy}
            onClick={() => setInput(browserZone)}
            className="px-3 py-2 rounded-xl border border-zinc-700 hover:border-zinc-500 text-zinc-200 text-xs transition cursor-pointer disabled:opacity-50"
          >
            Use this browser&rsquo;s time zone ({browserZone})
          </button>
        )}
        <button
          type="submit"
          disabled={busy || input.trim().length === 0 || input.trim() === current}
          className="px-4 py-2 rounded-xl bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
      </form>

      {message && <div className="text-[11px] text-emerald-300">{message}</div>}
      {error && <div className="text-[11px] text-red-300">{error}</div>}
    </div>
  );
}
