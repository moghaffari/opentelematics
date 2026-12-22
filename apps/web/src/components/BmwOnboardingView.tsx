import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import type { BmwChargeImport, BmwOnboardingStatus, BmwSignIn } from '../types';
import { copyText } from '../utils/clipboard';
import { formatDateShort, formatDateTime } from '../utils/format';

const messageOf = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message : fallback;

/** The owner types their BMW password there, so only BMW's own site is ever linked. */
function isBmwUrl(raw: string): boolean {
  try {
    const { protocol, hostname } = new URL(raw);
    return protocol === 'https:' && hostname.endsWith('.bmwgroup.com');
  } catch {
    return false;
  }
}

const chargeCount = (n: number) => `${n} ${n === 1 ? 'charge' : 'charges'}`;

function importProgress(car: BmwChargeImport): string {
  if (car.importedBackTo === null) {
    return 'Past charges have not been imported yet. This starts with the next automatic update.';
  }
  return car.complete
    ? `Imported back to ${formatDateShort(car.importedBackTo)}, as far as BMW allows. New charges follow once a day.`
    : `Imported back to ${formatDateShort(car.importedBackTo)}. Older charges follow with the next updates.`;
}

const carCount = (n: number) => `${n} ${n === 1 ? 'car' : 'cars'}`;

export function BmwOnboardingView({ onVehiclesSynced }: { onVehiclesSynced: () => Promise<void> }) {
  const [status, setStatus] = useState<BmwOnboardingStatus | null>(null);
  const [clientId, setClientId] = useState('');
  const [signIn, setSignIn] = useState<BmwSignIn | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function loadStatus() {
    try {
      setStatus(await api.getBmwOnboardingStatus());
    } catch (err) {
      setError(messageOf(err, 'Could not load the BMW connection'));
    }
  }

  useEffect(() => {
    void loadStatus();
  }, []);

  // While a code is shown, ask the server whether the owner has approved it
  useEffect(() => {
    if (!signIn) return;
    let timer: number;
    let cancelled = false;
    const check = async () => {
      let nextSec = signIn.intervalSec;
      try {
        const res = await api.pollBmwSignIn();
        if (cancelled) return;
        if (res.status === 'connected') {
          setSignIn(null);
          setSuccess(`Connected to BMW. Added ${carCount(res.vehiclesSynced)}.`);
          setWarning(res.syncWarning ?? null);
          await Promise.all([loadStatus(), onVehiclesSynced()]);
          return;
        }
        nextSec = res.intervalSec;
      } catch (err) {
        if (cancelled) return;
        // A lost connection passes; an answer from the server ends this attempt
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
          setSignIn(null);
          setError(err.message);
          return;
        }
      }
      timer = window.setTimeout(check, nextSec * 1000);
    };
    timer = window.setTimeout(check, signIn.intervalSec * 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // Restarts only for a new code; the callbacks do not affect a running check
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signIn]);

  async function run(action: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError(null);
    setWarning(null);
    setSuccess(null);
    try {
      await action();
    } catch (err) {
      setError(messageOf(err, fallback));
    } finally {
      setBusy(false);
    }
  }

  const handleStart = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const next = await api.startBmwSignIn(clientId.trim());
      if (!isBmwUrl(next.verificationUrl)) {
        setError('The server returned a sign-in address that is not BMW’s, so it was not opened.');
        return;
      }
      setCopied(false);
      setSignIn(next);
    }, 'Could not start the BMW sign-in');
  };

  const handleSync = () =>
    run(async () => {
      const res = await api.syncBmwVehicles();
      setSuccess(`Synced ${carCount(res.vehiclesSynced)}.`);
      await onVehiclesSynced();
    }, 'Could not sync your BMW cars');

  const handleImport = () =>
    run(async () => {
      try {
        const res = await api.importBmwCharges();
        setSuccess(
          res.found === 0
            ? 'BMW has no charges for this period.'
            : `BMW returned ${chargeCount(res.found)}, of which ${res.stored} ${res.stored === 1 ? 'was' : 'were'} new or corrected.`,
        );
        setWarning(res.warning);
      } finally {
        await loadStatus();
      }
    }, 'Could not import your charges');

  const expired = status?.signInExpired ?? false;

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-zinc-100">BMW &amp; MINI Setup</h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Connect your car through BMW CarData, BMW’s own free data service for owners.
        </p>
      </div>

      <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 flex items-start gap-3 text-xs">
        <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
        <p className="text-zinc-300 leading-relaxed">
          <strong className="block text-emerald-300 mb-1">Read-only</strong>
          OpenTelematics asks BMW’s servers for your car’s latest data. It never contacts or wakes the
          car, and cannot send it commands.
        </p>
      </div>

      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-4 text-xs text-zinc-400 space-y-1.5">
        <strong className="text-zinc-200">What to expect</strong>
        <ul className="list-disc pl-4 space-y-1 leading-relaxed">
          <li>
            BMW allows {status?.dailyRequestLimit ?? 50} requests a day for your account, so one car
            updates about every 35 minutes, and two cars about every 70.
          </li>
          <li>
            Drives show the right distance, but no route or exact duration.
          </li>
          <li>
            Charges are approximate at first. BMW’s own records replace them within about a day, and
            charges from about the last 60 days are added on the first day. BMW gives no older ones.
          </li>
          <li>You must be the car’s main user, with an active ConnectedDrive contract.</li>
        </ul>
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

      {status?.connected && (
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <h2
              className={`text-sm font-semibold ${expired ? 'text-amber-300' : 'text-emerald-300'}`}
            >
              {expired ? 'Sign in again' : 'Connected'}
            </h2>
            <p className="text-zinc-400 mt-0.5">
              {expired
                ? 'BMW has ended the sign-in, so your car is not updating.'
                : `Renews by itself. If this server is off until ${formatDateTime(status.signInBefore)}, you must sign in again.`}
            </p>
          </div>
          {!expired && (
            <button
              type="button"
              disabled={busy}
              onClick={handleSync}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 font-semibold text-zinc-100 transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${busy ? 'animate-spin' : ''}`} />
              Sync cars
            </button>
          )}
        </div>
      )}

      {status?.connected && status.chargeImports.length > 0 && (
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-zinc-100">Past charges</h2>
            {!expired && (
              <button
                type="button"
                disabled={busy}
                onClick={handleImport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 font-semibold text-zinc-100 transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-emerald-400" />
                Import charges now
              </button>
            )}
          </div>
          {status.chargeImports.map((car) => (
            <div key={car.vehicleId} className="space-y-0.5">
              <strong className="text-zinc-200">{car.name}</strong>
              <p className="text-zinc-300">{importProgress(car)}</p>
              {car.lastRunAt !== null && (
                <p className="text-zinc-400">
                  Last import: {formatDateTime(car.lastRunAt)}
                  {car.lastError === null && car.lastFound !== null
                    ? `, ${chargeCount(car.lastFound)} found`
                    : ''}
                </p>
              )}
              {car.lastError && <p className="text-amber-300">It failed: {car.lastError}</p>}
            </div>
          ))}
          <p className="text-zinc-400 leading-relaxed">
            This runs by itself. Each import reads up to 30 days, at most 4 times a day. You find the
            charges under <strong>Charging &amp; Receipts</strong>.
          </p>
        </div>
      )}

      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4 text-xs">
        <h2 className="text-sm font-semibold text-zinc-100">
          {status?.connected ? 'Sign in again or change account' : 'Connect your account'}
        </h2>
        <ol className="list-decimal pl-4 space-y-1.5 text-zinc-300 leading-relaxed">
          <li>
            Sign in to the My BMW or My MINI website, open your car and choose{' '}
            <strong>BMW CarData</strong>.
          </li>
          <li>
            Select <strong>Create CarData client</strong>, then turn on{' '}
            <strong>CarData API</strong> for it. Do this before the next step.
          </li>
          <li>Copy the client ID and paste it here.</li>
        </ol>

        <form onSubmit={handleStart} className="flex flex-col sm:flex-row sm:items-end gap-2">
          <label className="flex-1 font-medium text-zinc-300">
            CarData client ID
            <input
              type="text"
              required
              autoComplete="off"
              spellCheck={false}
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              className="mt-1 w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
            />
          </label>
          <button
            type="submit"
            disabled={busy || !clientId.trim()}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold transition cursor-pointer"
          >
            {signIn ? 'Get a new code' : 'Get sign-in code'}
          </button>
        </form>

        {signIn && (
          <div className="bg-zinc-950 border border-emerald-500/30 rounded-xl p-4 space-y-3">
            <p className="text-zinc-300">Open BMW’s page, sign in and confirm this code:</p>
            <div className="flex flex-wrap items-center gap-3">
              <code className="text-2xl font-bold tracking-widest text-zinc-100">
                {signIn.userCode}
              </code>
              <button
                type="button"
                onClick={async () => setCopied(await copyText(signIn.userCode))}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-700 text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <a
                href={signIn.verificationUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 font-semibold text-emerald-200 transition"
              >
                Open BMW sign-in <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
            <p role="status" className="text-zinc-400 inline-flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Waiting for your approval. The code works until {formatDateTime(signIn.expiresAt)}.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
