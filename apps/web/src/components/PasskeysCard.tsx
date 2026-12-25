import { useEffect, useState, type FormEvent } from 'react';
import { Fingerprint, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, ApiError, setStoredToken } from '../api/client';
import type { PasskeyMeta } from '../types';
import { addPasskey, passkeyErrorMessage, suggestedPasskeyName } from '../utils/passkeys';

type Form =
  | { kind: 'add' }
  | { kind: 'rename'; passkey: PasskeyMeta }
  | { kind: 'remove'; passkey: PasskeyMeta };

const INPUT =
  'w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 focus:outline-none focus:border-emerald-500';
const formatDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { dateStyle: 'medium' });

/** The signed-in user's own passkeys. `usable` is false where the browser or address rules them out. */
export function PasskeysCard({ usable }: { usable: boolean }) {
  const [passkeys, setPasskeys] = useState<PasskeyMeta[] | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    api
      .listPasskeys()
      .then((res) => setPasskeys(res.passkeys))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load your passkeys'));
  }, []);

  function open(next: Form | null) {
    setForm(next);
    setName(next?.kind === 'add' ? suggestedPasskeyName() : (next?.passkey.name ?? ''));
    setCode('');
    setError(null);
    setMessage(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      if (form.kind === 'add') {
        const added = await addPasskey(code.trim(), name.trim());
        setPasskeys((prev) => [...(prev ?? []), added]);
        open(null);
        setMessage(`Added "${added.name}". You can sign in with it from now on.`);
        return;
      }
      const { id } = form.passkey;
      if (form.kind === 'rename') {
        const saved = await api.renamePasskey(id, name.trim());
        setPasskeys((prev) => (prev ?? []).map((p) => (p.id === id ? { ...p, name: saved.name } : p)));
        open(null);
        return;
      }
      const { token } = await api.removePasskey(id, code.trim());
      setStoredToken(token);
      setPasskeys((prev) => (prev ?? []).filter((p) => p.id !== id));
      open(null);
      setMessage(
        `Removed "${form.passkey.name}" and signed out your other devices. You can now also delete it from that device's password settings.`,
      );
    } catch (err) {
      setError(passkeyErrorMessage(err, 'Something went wrong. Please try again.'));
      // Each authenticator code works once, so the next try needs a new one
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  const needsCode = form !== null && form.kind !== 'rename';
  const needsName = form !== null && form.kind !== 'remove';
  const submitLabel = { add: 'Add passkey', rename: 'Save name', remove: 'Remove passkey' };

  return (
    <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <Fingerprint className="w-4 h-4 text-emerald-400" />
            Passkeys
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Sign in with your face, fingerprint, device PIN or a security key, without a password or
            code. Your password and authenticator app keep working.
          </p>
        </div>
        {usable && form === null && (
          <button
            type="button"
            onClick={() => open({ kind: 'add' })}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add a passkey
          </button>
        )}
      </div>

      {!usable && (
        <p className="text-xs text-amber-300">
          You can't add a passkey here. Passkeys need a browser that supports them, and the https
          address set as <code>PUBLIC_BASE_URL</code> on the server.
        </p>
      )}

      {passkeys?.length === 0 && form === null && (
        <p className="text-xs text-zinc-500">You have no passkeys yet.</p>
      )}
      {passkeys && passkeys.length > 0 && (
        <ul className="divide-y divide-zinc-800 border border-zinc-800 rounded-xl">
          {passkeys.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="text-sm text-zinc-100 truncate">{p.name}</div>
                <div className="text-xs text-zinc-500">
                  Added {formatDate(p.createdAt)} ·{' '}
                  {p.lastUsedAt ? `last used ${formatDate(p.lastUsedAt)}` : 'not used yet'}
                </div>
              </div>
              <div className="flex gap-1 shrink-0">
                <button
                  type="button"
                  aria-label={`Rename ${p.name}`}
                  onClick={() => open({ kind: 'rename', passkey: p })}
                  className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
                >
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${p.name}`}
                  onClick={() => open({ kind: 'remove', passkey: p })}
                  className="p-2 rounded-lg text-zinc-400 hover:text-rose-300 hover:bg-zinc-800 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {form && (
        <form
          onSubmit={submit}
          className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-4 space-y-3 max-w-md"
        >
          {form.kind === 'remove' && (
            <p className="text-xs text-zinc-300">
              Remove <strong>{form.passkey.name}</strong>? It will no longer sign you in, and all your
              other devices will be signed out.
            </p>
          )}
          {needsName && (
            <div>
              <label htmlFor="passkey-name" className="block text-xs font-medium text-zinc-300 mb-1">
                Name
              </label>
              <input
                id="passkey-name"
                required
                maxLength={64}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={INPUT}
              />
            </div>
          )}
          {needsCode && (
            <div>
              <label htmlFor="passkey-code" className="block text-xs font-medium text-zinc-300 mb-1">
                Authenticator or recovery code
              </label>
              <input
                id="passkey-code"
                required
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className={INPUT}
              />
              <p className="text-[11px] text-zinc-500 mt-1">
                Use a new code. The one you just signed in with won't work again.
              </p>
            </div>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy || (needsCode && !code.trim()) || (needsName && !name.trim())}
              className="px-4 py-2 rounded-xl bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
            >
              {busy ? 'Please wait…' : submitLabel[form.kind]}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => open(null)}
              className="px-4 py-2 rounded-xl border border-zinc-800 text-zinc-300 hover:bg-zinc-800 text-xs transition cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {error && (
        <div role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
          {error}
        </div>
      )}
      {message && (
        <div role="status" className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-3 py-2">
          {message}
        </div>
      )}
    </div>
  );
}
