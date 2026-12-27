import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../api/client';
import type { HyundaiBrand, HyundaiOnboardingStatus } from '../types';

const BRANDS: { id: HyundaiBrand; name: string }[] = [
  { id: 'hyundai', name: 'Hyundai' },
  { id: 'kia', name: 'Kia' },
  { id: 'genesis', name: 'Genesis' },
];

const messageOf = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message : fallback;

const carCount = (n: number) => `${n} ${n === 1 ? 'car' : 'cars'}`;

export function HyundaiOnboardingView({
  onVehiclesSynced,
}: {
  onVehiclesSynced: () => Promise<void>;
}) {
  const [status, setStatus] = useState<HyundaiOnboardingStatus | null>(null);
  const [brand, setBrand] = useState<HyundaiBrand>('hyundai');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function loadStatus() {
    try {
      setStatus(await api.getHyundaiOnboardingStatus());
    } catch (err) {
      setError(messageOf(err, 'Could not load the Hyundai, Kia and Genesis connection'));
    }
  }

  useEffect(() => {
    void loadStatus();
  }, []);

  function clearMessages() {
    setError(null);
    setWarning(null);
    setSuccess(null);
  }

  async function run(action: () => Promise<void>, fallback: string) {
    setBusy(true);
    clearMessages();
    try {
      await action();
    } catch (err) {
      setError(messageOf(err, fallback));
    } finally {
      setBusy(false);
    }
  }

  const brandName = BRANDS.find((b) => b.id === brand)?.name ?? '';
  const brandStatusOf = (id: HyundaiBrand) => status?.brands.find((b) => b.brand === id);
  const current = brandStatusOf(brand);
  const connected = current?.connected ?? false;
  const keyRejected = current?.keyRejected ?? false;

  const selectBrand = (next: HyundaiBrand) => {
    if (next === brand) return;
    setBrand(next);
    setClientId('');
    setClientSecret('');
    clearMessages();
  };

  const handleConnect = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const res = await api.connectHyundai(brand, clientId.trim(), clientSecret.trim());
      setClientId('');
      setClientSecret('');
      setSuccess(`Connected to ${brandName}. Found ${carCount(res.vehiclesSynced)}.`);
      setWarning(res.syncWarning ?? null);
      await Promise.all([loadStatus(), onVehiclesSynced()]);
    }, `Could not connect to ${brandName}`);
  };

  const handleSync = () =>
    run(async () => {
      try {
        const res = await api.syncHyundaiVehicles(brand);
        setSuccess(`Synced ${carCount(res.vehiclesSynced)}.`);
        setWarning(res.syncWarning ?? null);
        await onVehiclesSynced();
      } finally {
        // A failed sync can mean that the key was rejected
        await loadStatus();
      }
    }, `Could not sync your ${brandName} cars`);

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-zinc-100">
          Hyundai, Kia &amp; Genesis Setup
        </h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Connect your car through the carmaker’s official data service for owners in Europe.
        </p>
      </div>

      <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 flex items-start gap-3 text-xs">
        <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
        <p className="text-zinc-300 leading-relaxed">
          <strong className="block text-emerald-300 mb-1">Read-only</strong>
          OpenTelematics asks Hyundai Motor Group’s servers for your car’s latest data. It never
          contacts or wakes the car, and cannot send it commands.
        </p>
      </div>

      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-4 text-xs text-zinc-400 space-y-1.5">
        <strong className="text-zinc-200">What to expect</strong>
        <ul className="list-disc pl-4 space-y-1 leading-relaxed">
          <li>
            {status
              ? `The app checks about every ${status.checkIntervalMin} minutes for one car, and less often with more cars.`
              : 'The app checks regularly, and less often with more cars.'}
          </li>
          <li>Trips show the right distance, but no route or exact duration.</li>
          <li>Charges are estimated from the battery level.</li>
          <li>Past trips and charges aren’t imported.</li>
          <li>
            This works in Europe only. You need active Bluelink, Kia Connect or Genesis Connected
            Services.
          </li>
          <li>This connection is new and hasn’t been tested with a real car yet.</li>
        </ul>
      </div>

      <div role="group" aria-label="Car brand" className="grid grid-cols-3 gap-2">
        {BRANDS.map(({ id, name }) => {
          const selected = id === brand;
          const state = brandStatusOf(id);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={selected}
              disabled={busy}
              onClick={() => selectBrand(id)}
              className={`min-w-0 px-2 py-2.5 rounded-xl border text-xs transition cursor-pointer disabled:opacity-50 ${
                selected
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                  : 'bg-zinc-900/80 border-zinc-800 text-zinc-300 hover:bg-zinc-800'
              }`}
            >
              <span className="block font-semibold">{name}</span>
              {state && (
                <span
                  className={`block mt-0.5 text-[11px] ${
                    state.keyRejected
                      ? 'text-amber-300'
                      : state.connected
                        ? 'text-emerald-300'
                        : 'text-zinc-400'
                  }`}
                >
                  {state.keyRejected
                    ? 'New key needed'
                    : state.connected
                      ? 'Connected'
                      : 'Not connected'}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {error && (
        <div
          role="alert"
          className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5"
        >
          {error}
        </div>
      )}
      {success && (
        <div
          role="status"
          className="text-xs text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 rounded-xl px-4 py-2.5 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {success}
        </div>
      )}
      {warning && (
        <div
          role="status"
          className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-2.5 flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          {warning}
        </div>
      )}
      {keyRejected && (
        <div
          role="status"
          className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-2.5 flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          The key no longer works. Get a new key and enter it below.
        </div>
      )}

      {current && connected && !keyRejected && (
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <h2 className="text-sm font-semibold text-emerald-300">{brandName} is connected</h2>
            <p className="text-zinc-400 mt-0.5">{carCount(current.vehicleCount)} in OpenTelematics.</p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleSync}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 font-semibold text-zinc-100 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${busy ? 'animate-spin' : ''}`} />
            Sync cars
          </button>
        </div>
      )}

      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4 text-xs">
        <h2 className="text-sm font-semibold text-zinc-100">
          {connected ? `Replace your ${brandName} key` : `Connect your ${brandName} account`}
        </h2>
        <ol className="list-decimal pl-4 space-y-1.5 text-zinc-300 leading-relaxed">
          <li>
            Sign up at{' '}
            <a
              href="https://developers.pleos.ai"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-emerald-300 hover:text-emerald-200 underline"
            >
              Pleos Playground <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
            .
          </li>
          <li>
            Open <strong>Workspace</strong>, then <strong>My Vehicle Data API</strong>. It is shown
            only in Europe. Choose the <strong>{brandName}</strong> tab.
          </li>
          <li>
            Accept the terms, select <strong>Get API Key</strong>, and sign in with your {brandName}{' '}
            account.
          </li>
          <li>
            Copy the <strong>Client ID</strong> and <strong>Client Secret</strong> here.
          </li>
        </ol>
        <p className="text-zinc-400 leading-relaxed">
          A key covers only the cars that were in your account when you created it. After you add a
          car, create a new key and enter it here.
        </p>

        <form onSubmit={handleConnect} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="min-w-0 font-medium text-zinc-300">
              Client ID
              <input
                type="text"
                required
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                disabled={busy}
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
            </label>
            <label className="min-w-0 font-medium text-zinc-300">
              Client Secret
              <input
                type="password"
                required
                autoComplete="off"
                disabled={busy}
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={busy || !clientId.trim() || !clientSecret.trim()}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold transition cursor-pointer"
          >
            {connected ? 'Replace key' : 'Connect'}
          </button>
        </form>
      </div>
    </div>
  );
}
