import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Bot, Check, Copy, Plus } from 'lucide-react';
import { api, ApiError } from '../api/client';
import type { McpConfig, PersonalAccessTokenMeta } from '../types';
import { copyText } from '../utils/clipboard';

export const AI_BASIC_SCOPES: { scope: string; label: string }[] = [
  { scope: 'read:vehicles', label: 'Cars and live status' },
  { scope: 'read:drives', label: 'Drives' },
  { scope: 'read:charges', label: 'Charging sessions' },
  { scope: 'read:health', label: 'Battery health' },
  { scope: 'read:tax', label: 'Spending by logbook tag' },
];

export const AI_SHARING_SCOPES: { scope: string; label: string; detail: string }[] = [
  {
    scope: 'read:location',
    label: 'Locations',
    detail: 'Coordinates and street addresses, next to place names.',
  },
  { scope: 'read:notes', label: 'Notes', detail: 'Your own notes on drives and charging sessions.' },
  {
    scope: 'read:receipts',
    label: 'Receipts',
    detail: 'Invoice numbers and receipt file names, never the files.',
  },
  {
    scope: 'share:times',
    label: 'Exact times',
    detail: 'Without this, the AI sees only the date and the part of the day, such as "morning".',
  },
];

type Preset = 'cloud' | 'local';
const PRESETS = [
  ['cloud', 'Cloud AI', 'Basic data only'],
  ['local', 'Local AI', 'Everything, for a model on your own computer'],
] as const;

function presetScopes(preset: Preset): string[] {
  const shared = preset === 'local' ? AI_SHARING_SCOPES : [];
  return [...AI_BASIC_SCOPES, ...shared].map((s) => s.scope);
}

/**
 * MCP on/off, its limits, and AI assistant tokens. Hidden when the user cannot read the
 * MCP settings (only the owner can).
 */
export function AiAssistantsCard({
  onTokenCreated,
  onOpenSetup,
}: {
  onTokenCreated: (token: PersonalAccessTokenMeta) => void;
  onOpenSetup?: () => void;
}) {
  const [config, setConfig] = useState<McpConfig | null>(null);
  const [perMinute, setPerMinute] = useState('');
  const [perDay, setPerDay] = useState('');
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<Set<string>>(new Set(AI_BASIC_SCOPES.map((s) => s.scope)));
  const [expiryDays, setExpiryDays] = useState('90');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [rawToken, setRawToken] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    api
      .getMcpConfig()
      .then(({ config: c }) => {
        setConfig(c);
        setPerMinute(String(c.perMinute));
        setPerDay(String(c.perDay));
      })
      .catch(() => setConfig(null));
  }, []);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 3000);
    return () => clearTimeout(timer);
  }, [message]);

  if (config === null) return null;

  async function saveConfig(patch: Partial<McpConfig>) {
    const before = config;
    // Show the change at once; put it back if the save fails.
    if (before && patch.enabled !== undefined) setConfig({ ...before, enabled: patch.enabled });
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const { config: saved } = await api.setMcpConfig(patch);
      setConfig(saved);
      setPerMinute(String(saved.perMinute));
      setPerDay(String(saved.perDay));
      setMessage('Saved');
    } catch (err) {
      setConfig(before);
      setError(err instanceof ApiError ? err.message : 'Could not save the MCP settings');
    } finally {
      setBusy(false);
    }
  }

  function applyPreset(next: Preset) {
    setScopes(new Set(presetScopes(next)));
  }

  function toggle(scope: string) {
    setScopes((prev) => {
      const next = new Set(prev);
      if (next.has(scope)) next.delete(scope);
      else next.add(scope);
      return next;
    });
  }

  async function createToken(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setRawToken(null);
    try {
      const res = await api.createApiToken({
        name: name.trim(),
        kind: 'ai',
        scopes: [...AI_BASIC_SCOPES, ...AI_SHARING_SCOPES]
          .map((s) => s.scope)
          .filter((s) => scopes.has(s)),
        expiresInDays: Number(expiryDays),
      });
      onTokenCreated(res.token);
      setRawToken(res.rawToken);
      setName('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the AI token');
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!rawToken) return;
    setCopyState((await copyText(rawToken)) ? 'copied' : 'failed');
    setTimeout(() => setCopyState('idle'), 2500);
  }

  const hasBasic = AI_BASIC_SCOPES.some((s) => scopes.has(s.scope));
  // The preset whose boxes are ticked right now; none after changing them by hand
  const preset =
    PRESETS.map(([id]) => id).find((id) => {
      const wanted = presetScopes(id);
      return wanted.length === scopes.size && wanted.every((s) => scopes.has(s));
    }) ?? null;
  const expiresInDays = Number(expiryDays);
  const expiryValid = Number.isInteger(expiresInDays) && expiresInDays >= 1 && expiresInDays <= 365;
  const sharing = AI_SHARING_SCOPES.filter((s) => scopes.has(s.scope));

  return (
    <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <Bot className="w-4 h-4 text-violet-400" />
            AI Assistants (MCP)
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Let Claude, Gemini or a local model answer questions about your cars. Read only. AI
            answers never contain VINs or internal IDs, and use place names instead of
            coordinates unless you share locations.
          </p>
        </div>
        {onOpenSetup && (
          <button
            type="button"
            onClick={onOpenSetup}
            className="text-xs font-semibold text-violet-300 hover:text-violet-200 cursor-pointer shrink-0"
          >
            Setup instructions →
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-3 bg-zinc-950/60 border border-zinc-800/80 rounded-xl p-3.5">
        <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
          <input
            type="checkbox"
            checked={config.enabled}
            disabled={busy}
            onChange={(e) => void saveConfig({ enabled: e.target.checked })}
          />
          MCP endpoint on
        </label>
        <label className="text-[11px] text-zinc-400 space-y-1">
          <span className="block">Tool calls per minute</span>
          <input
            type="number"
            min={1}
            max={600}
            value={perMinute}
            onChange={(e) => setPerMinute(e.target.value)}
            className="w-24 px-2 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-100"
          />
        </label>
        <label className="text-[11px] text-zinc-400 space-y-1">
          <span className="block">Tool calls per day</span>
          <input
            type="number"
            min={1}
            max={100000}
            value={perDay}
            onChange={(e) => setPerDay(e.target.value)}
            className="w-28 px-2 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-100"
          />
        </label>
        <button
          type="button"
          disabled={busy}
          onClick={() => void saveConfig({ perMinute: Number(perMinute), perDay: Number(perDay) })}
          className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-zinc-100 cursor-pointer disabled:opacity-50"
        >
          Save limits
        </button>
        {message && <span className="text-[11px] text-emerald-400">{message}</span>}
      </div>

      <form
        onSubmit={createToken}
        className="space-y-3 bg-zinc-950/60 border border-zinc-800/80 rounded-xl p-3.5"
      >
        <div className="text-xs font-semibold text-zinc-200">New AI assistant token</div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Preset">
          {PRESETS.map(([id, label, hint]) => (
            <button
              key={id}
              type="button"
              aria-pressed={preset === id}
              onClick={() => applyPreset(id)}
              className={`px-3 py-1.5 rounded-lg border text-xs cursor-pointer ${
                preset === id
                  ? 'bg-violet-500/15 border-violet-500/40 text-violet-200'
                  : 'bg-zinc-900 border-zinc-800 text-zinc-300'
              }`}
            >
              <span className="font-semibold">{label}</span>
              <span className="text-zinc-500"> · {hint}</span>
            </button>
          ))}
        </div>
        {sharing.length > 0 && (
          <p className="flex items-start gap-1.5 text-[11px] text-amber-300">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden />
            Only for a model running on your own computer. Some chat apps still send your
            questions and the answers to a cloud model; check yours.
          </p>
        )}

        <fieldset className="space-y-1.5">
          <legend className="text-[11px] uppercase tracking-wider text-zinc-500">Data</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {AI_BASIC_SCOPES.map((s) => (
              <label key={s.scope} className="inline-flex items-center gap-1.5 text-xs text-zinc-300">
                <input type="checkbox" checked={scopes.has(s.scope)} onChange={() => toggle(s.scope)} />
                {s.label}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-1.5">
          <legend className="text-[11px] uppercase tracking-wider text-zinc-500">
            Sharing (off by default)
          </legend>
          {AI_SHARING_SCOPES.map((s) => (
            <label key={s.scope} className="flex items-start gap-1.5 text-xs text-zinc-300">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={scopes.has(s.scope)}
                onChange={() => toggle(s.scope)}
              />
              <span>
                <span className="font-medium text-zinc-200">{s.label}:</span> {s.detail}
              </span>
            </label>
          ))}
          <p className="text-[11px] text-zinc-500">
            Place names are your own text and may hold an address. Give a place an AI name, or
            hide it from AI, under Places &amp; Tariffs.
          </p>
        </fieldset>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Token label (e.g., Claude Desktop)"
            aria-label="Token label"
            maxLength={80}
            className="flex-1 px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-violet-500"
          />
          <label className="inline-flex items-center gap-2 text-[11px] text-zinc-400">
            Expires in
            <input
              type="number"
              min={1}
              max={365}
              value={expiryDays}
              onChange={(e) => setExpiryDays(e.target.value)}
              className="w-20 px-2 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100"
            />
            days
            {!expiryValid && <span className="text-rose-400">Enter 1 to 365</span>}
          </label>
          <button
            type="submit"
            disabled={busy || !name.trim() || !hasBasic || !expiryValid}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Create AI token
          </button>
        </div>
        <p className="text-[11px] text-zinc-500">
          {sharing.length === 0
            ? 'Shares no locations, notes, receipts or exact times.'
            : `Also shares: ${sharing.map((s) => s.label.toLowerCase()).join(', ')}.`}
        </p>
      </form>

      {rawToken && (
        <div className="bg-violet-500/10 border border-violet-500/35 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-violet-200">
              AI token created. Copy it now; it is shown once.
            </span>
            <button
              type="button"
              onClick={() => void copy()}
              className="inline-flex items-center gap-1 text-xs font-semibold text-violet-200 cursor-pointer"
            >
              {copyState === 'copied' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copyState === 'copied'
                ? 'Copied'
                : copyState === 'failed'
                  ? 'Select and copy by hand'
                  : 'Copy token'}
            </button>
          </div>
          <code className="block text-xs font-mono bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-violet-100 break-all select-all">
            {rawToken}
          </code>
          {!config.enabled && (
            <p className="text-[11px] text-amber-300">
              The MCP endpoint is off. Turn it on above before connecting an assistant.
            </p>
          )}
        </div>
      )}
      {error && <p className="text-xs text-rose-400">{error}</p>}
    </div>
  );
}
