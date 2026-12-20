import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import type { TeslaOAuthCallbackParams, VolvoOnboardingStatus } from '../types';

interface VolvoOnboardingViewProps {
  pendingCallback?: TeslaOAuthCallbackParams | null;
  onClearCallback?: () => void;
  onVehiclesSynced?: () => Promise<void>;
}

function isTrustedVolvoAuthorizeUrl(rawUrl: string | null): rawUrl is string {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      parsed.port === '' &&
      !parsed.username &&
      !parsed.password &&
      parsed.hostname === 'volvoid.eu.volvocars.com' &&
      parsed.pathname === '/as/authorization.oauth2'
    );
  } catch {
    return false;
  }
}

export function VolvoOnboardingView({
  pendingCallback,
  onClearCallback,
  onVehiclesSynced,
}: VolvoOnboardingViewProps) {
  const [status, setStatus] = useState<VolvoOnboardingStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [completingRedirect, setCompletingRedirect] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [connectedMsg, setConnectedMsg] = useState<string | null>(null);

  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [vccApiKey, setVccApiKey] = useState('');
  const [redirectUri, setRedirectUri] = useState(
    () => `${window.location.origin}/oauth/volvo/callback`,
  );

  const [authorizeUrl, setAuthorizeUrl] = useState<string | null>(null);
  const [oauthState, setOauthState] = useState('');
  const [oauthCode, setOauthCode] = useState('');
  const handledCallbackRef = useRef<string | null>(null);

  async function loadStatus() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getVolvoOnboardingStatus();
      setStatus(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load Volvo onboarding status');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadStatus();
  }, []);

  useEffect(() => {
    if (!pendingCallback) return;
    const key = `${pendingCallback.code ?? ''}:${pendingCallback.state ?? ''}:${pendingCallback.error ?? ''}`;
    if (handledCallbackRef.current === key) return;
    handledCallbackRef.current = key;

    if (pendingCallback.error || pendingCallback.errorDescription) {
      setError(
        `Volvo OAuth error: ${pendingCallback.errorDescription ?? pendingCallback.error ?? 'Authorization failed'}`,
      );
      onClearCallback?.();
      return;
    }

    if (pendingCallback.code && pendingCallback.state) {
      setCompletingRedirect(true);
      setError(null);
      setSyncWarning(null);
      api
        .completeVolvoOAuth({
          code: pendingCallback.code,
          state: pendingCallback.state,
        })
        .then(async (res) => {
          const count = res.vehiclesSynced ?? 0;
          setConnectedMsg(
            `Connected to Volvo Cars API — synced ${count} vehicle${count === 1 ? '' : 's'}!`,
          );
          if (res.syncWarning) setSyncWarning(res.syncWarning);
          await loadStatus();
          await onVehiclesSynced?.();
        })
        .catch((err) => {
          setError(err instanceof ApiError ? err.message : 'Volvo OAuth token exchange failed');
        })
        .finally(() => {
          setCompletingRedirect(false);
          onClearCallback?.();
        });
    } else {
      onClearCallback?.();
    }
  }, [pendingCallback]);

  async function handleStartOAuth(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setAuthorizeUrl(null);
    try {
      const res = await api.startVolvoOAuth({
        clientId: clientId.trim(),
        clientSecret: clientSecret.trim() || undefined,
        vccApiKey: vccApiKey.trim(),
        redirectUri: redirectUri.trim(),
      });
      if (!isTrustedVolvoAuthorizeUrl(res.authorizeUrl)) {
        setError('Server returned an untrusted Volvo OAuth URL. Refusing to open.');
        return;
      }
      setAuthorizeUrl(res.authorizeUrl);
      setOauthState(res.state);
      // [L-2] Clear sensitive secrets from React state once encrypted server-side
      setClientSecret('');
      setVccApiKey('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to start Volvo OAuth');
    } finally {
      setBusy(false);
    }
  }

  async function handleCompleteOAuth(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSyncWarning(null);
    try {
      const res = await api.completeVolvoOAuth({
        code: oauthCode.trim(),
        state: oauthState.trim(),
      });
      const count = res.vehiclesSynced ?? 0;
      setConnectedMsg(
        `Connected to Volvo Cars API — synced ${count} vehicle${count === 1 ? '' : 's'}!`,
      );
      if (res.syncWarning) setSyncWarning(res.syncWarning);
      setOauthCode('');
      await loadStatus();
      await onVehiclesSynced?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Volvo OAuth token exchange failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncVehicles() {
    setSyncing(true);
    setError(null);
    try {
      const res = await api.syncVolvoVehicles();
      setConnectedMsg(
        `Synced ${res.vehiclesSynced} Volvo vehicle${res.vehiclesSynced === 1 ? '' : 's'} from Volvo Cars API.`,
      );
      await onVehiclesSynced?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to sync Volvo vehicles');
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-zinc-100">
          Read-Only Volvo Cars API Setup (EU Data Act)
        </h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Connect your Volvo Developer Portal app for direct, free, read-only Connected Vehicle v2
          &amp; Energy API v2 telemetry.
        </p>
      </div>

      <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
        <div className="space-y-1 text-xs">
          <div className="font-semibold text-emerald-300">
            Strictly Read-Only Scopes • Direct OEM Integration
          </div>
          <p className="text-zinc-300 leading-relaxed">
            OpenTelematics requests only read-only Volvo scopes (
            <code className="text-emerald-200">
              {status?.scopes.join(', ') ??
                'openid, conve:vehicle_relation, conve:odometer_status, conve:doors_status, conve:windows_status, conve:lock_status, conve:tyre_status, energy:state:read, energy:capability:read'}
            </code>
            ). Zero remote commands are ever sent and no third-party aggregator is required.
          </p>
        </div>
      </div>

      {completingRedirect && (
        <div className="text-xs text-cyan-200 bg-cyan-500/10 border border-cyan-500/30 rounded-xl px-4 py-3 flex items-center gap-2.5">
          <Loader2 className="w-4 h-4 text-cyan-400 animate-spin shrink-0" />
          <span>Completing Volvo ID OAuth &amp; syncing your vehicles…</span>
        </div>
      )}

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      {connectedMsg && (
        <div className="text-xs text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 rounded-xl px-4 py-2.5 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {connectedMsg}
        </div>
      )}

      {syncWarning && (
        <div className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-2.5 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>{syncWarning}</span>
        </div>
      )}

      {loading && !status ? (
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-xs text-zinc-400">
          Loading Volvo onboarding status…
        </div>
      ) : (
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Configure Volvo Developer Portal App &amp; Launch OAuth
              </h2>
              <p className="text-xs text-zinc-400">
                Create a free application at{' '}
                <a
                  href="https://developer.volvocars.com"
                  target="_blank"
                  rel="noreferrer"
                  className="text-emerald-400 hover:underline"
                >
                  developer.volvocars.com
                </a>{' '}
                and add the Redirect URI below.
              </p>
            </div>
            {status?.connected && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
                  Connected (EU)
                </span>
                <button
                  type="button"
                  disabled={syncing}
                  onClick={handleSyncVehicles}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${syncing ? 'animate-spin' : ''}`} />
                  {syncing ? 'Syncing…' : 'Sync Volvo Vehicles'}
                </button>
              </div>
            )}
          </div>

          <form onSubmit={handleStartOAuth} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Volvo Client ID
                </label>
                <input
                  type="text"
                  required
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  placeholder="your-volvo-client-id"
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Volvo Client Secret (Optional for PKCE)
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  VCC API Key (<code className="text-zinc-400">vcc-api-key</code>)
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  required
                  value={vccApiKey}
                  onChange={(e) => setVccApiKey(e.target.value)}
                  placeholder="Primary key from Volvo Developer Portal"
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  OAuth Redirect URI
                </label>
                <input
                  type="url"
                  required
                  value={redirectUri}
                  onChange={(e) => setRedirectUri(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
            >
              <Link2 className="w-4 h-4" />
              {busy ? 'Generating OAuth Link…' : 'Launch Read-Only Volvo OAuth'}
            </button>
          </form>

          {isTrustedVolvoAuthorizeUrl(authorizeUrl) && (
            <div className="bg-zinc-950 border border-emerald-500/30 rounded-xl p-4 space-y-3">
              <div className="text-xs text-emerald-300 font-medium">
                Authorize Read-Only Scopes on Volvo ID
              </div>
              <a
                href={authorizeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-xs font-semibold text-emerald-200 transition"
              >
                Open Volvo ID Authorization Page <ExternalLink className="w-3.5 h-3.5" />
              </a>

              <form onSubmit={handleCompleteOAuth} className="pt-3 border-t border-zinc-800 space-y-2.5">
                <div className="text-xs text-zinc-400">
                  If you opened the link in another tab, paste the authorization <code>code</code>{' '}
                  from the callback URL below:
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    required
                    value={oauthCode}
                    onChange={(e) => setOauthCode(e.target.value)}
                    placeholder="Paste authorization code from callback URL"
                    className="flex-1 px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="submit"
                    disabled={busy || !oauthCode.trim()}
                    className="px-4 py-2 rounded-xl bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
                  >
                    Complete Connection
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
