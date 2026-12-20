import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import type { TeslaOAuthCallbackParams, TeslaOnboardingStatus, TeslaRegion } from '../types';

interface TeslaOnboardingViewProps {
  pendingCallback?: TeslaOAuthCallbackParams | null;
  onClearCallback?: () => void;
  onVehiclesSynced?: () => Promise<void>;
}

function detectDefaultTeslaRegion(): TeslaRegion {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && tz.startsWith('Europe/')) {
      return 'eu';
    }
  } catch {
    // ignore
  }
  return 'na';
}

function isTrustedTeslaAuthorizeUrl(rawUrl: string | null): rawUrl is string {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      parsed.port === '' &&
      !parsed.username &&
      !parsed.password &&
      (parsed.hostname === 'auth.tesla.com' || parsed.hostname === 'auth.tesla.cn') &&
      parsed.pathname === '/oauth2/v3/authorize'
    );
  } catch {
    return false;
  }
}

export function TeslaOnboardingView({
  pendingCallback,
  onClearCallback,
  onVehiclesSynced,
}: TeslaOnboardingViewProps) {
  const [status, setStatus] = useState<TeslaOnboardingStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncingReceipts, setSyncingReceipts] = useState(false);
  const [completingRedirect, setCompletingRedirect] = useState(false);
  const [copiedPem, setCopiedPem] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [partnerWarning, setPartnerWarning] = useState<string | null>(null);

  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [region, setRegion] = useState<TeslaRegion>(() => detectDefaultTeslaRegion());
  const [domain, setDomain] = useState(() => window.location.host);
  const [redirectUri, setRedirectUri] = useState(
    () => `${window.location.origin}/oauth/tesla/callback`,
  );
  const [includeChargingBilling, setIncludeChargingBilling] = useState(false);

  const [authorizeUrl, setAuthorizeUrl] = useState<string | null>(null);
  const [oauthState, setOauthState] = useState('');
  const [oauthCode, setOauthCode] = useState('');
  const [connectedMsg, setConnectedMsg] = useState<string | null>(null);
  const handledCallbackRef = useRef<string | null>(null);

  async function loadStatus() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getTeslaOnboardingStatus();
      setStatus(res);
      if (res.connected || res.clientIdConfigured) {
        setRegion(res.region);
      }
      if (res.domain) setDomain(res.domain);
      if (res.chargingBillingEnabled) setIncludeChargingBilling(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load Tesla onboarding status');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadStatus();
  }, []);

  // Auto-complete Tesla OAuth redirect callback
  useEffect(() => {
    if (!pendingCallback) return;
    const key = `${pendingCallback.code ?? ''}:${pendingCallback.state ?? ''}:${pendingCallback.error ?? ''}`;
    if (handledCallbackRef.current === key) return;
    handledCallbackRef.current = key;

    if (pendingCallback.error || pendingCallback.errorDescription) {
      setError(
        `Tesla OAuth error: ${pendingCallback.errorDescription ?? pendingCallback.error ?? 'Authorization failed'}`,
      );
      onClearCallback?.();
      return;
    }

    if (pendingCallback.code && pendingCallback.state) {
      setCompletingRedirect(true);
      setError(null);
      setPartnerWarning(null);
      api
        .completeTeslaOAuth({
          code: pendingCallback.code,
          state: pendingCallback.state,
        })
        .then(async (res) => {
          const syncedCount = res.vehiclesSynced ?? 0;
          setConnectedMsg(
            `Connected to Tesla Fleet API (${res.region.toUpperCase()}) — synced ${syncedCount} vehicle${syncedCount === 1 ? '' : 's'}!`,
          );
          if (res.partnerWarning) {
            setPartnerWarning(res.partnerWarning);
          }
          await loadStatus();
          await onVehiclesSynced?.();
        })
        .catch((err) => {
          setError(err instanceof ApiError ? err.message : 'Tesla OAuth token exchange failed');
        })
        .finally(() => {
          setCompletingRedirect(false);
          onClearCallback?.();
        });
    } else {
      onClearCallback?.();
    }
  }, [pendingCallback]);

  async function handleGenerateKeys() {
    setBusy(true);
    setError(null);
    try {
      await api.generateTeslaKeys();
      await loadStatus();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to generate ECDSA P-256 keypair');
    } finally {
      setBusy(false);
    }
  }

  async function handleStartOAuth(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setAuthorizeUrl(null);
    try {
      const res = await api.startTeslaOAuth({
        clientId: clientId.trim(),
        clientSecret: clientSecret.trim() || undefined,
        redirectUri: redirectUri.trim(),
        region,
        domain: domain.trim() || undefined,
        includeChargingBilling,
      });
      if (!isTrustedTeslaAuthorizeUrl(res.authorizeUrl)) {
        setError('Server returned an untrusted Tesla OAuth URL. Refusing to open.');
        return;
      }
      setAuthorizeUrl(res.authorizeUrl);
      setOauthState(res.state);
      // [L-2] Clear secret from browser memory once stored encrypted server-side
      setClientSecret('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to start Tesla OAuth');
    } finally {
      setBusy(false);
    }
  }

  async function handleCompleteOAuth(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setPartnerWarning(null);
    try {
      const res = await api.completeTeslaOAuth({
        code: oauthCode.trim(),
        state: oauthState.trim(),
      });
      const syncedCount = res.vehiclesSynced ?? 0;
      setConnectedMsg(
        `Connected to Tesla Fleet API (${res.region.toUpperCase()}) — synced ${syncedCount} vehicle${syncedCount === 1 ? '' : 's'}!`,
      );
      if (res.partnerWarning) {
        setPartnerWarning(res.partnerWarning);
      }
      setOauthCode('');
      await loadStatus();
      await onVehiclesSynced?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'OAuth token exchange failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncVehicles() {
    setSyncing(true);
    setError(null);
    try {
      const res = await api.syncTeslaVehicles();
      const count = res.vehiclesSynced ?? res.synced ?? res.vehicles?.length ?? 0;
      setConnectedMsg(`Synced ${count} Tesla vehicle${count === 1 ? '' : 's'} from Fleet API.`);
      await onVehiclesSynced?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to sync Tesla vehicles');
    } finally {
      setSyncing(false);
    }
  }

  async function handleSyncReceipts() {
    setSyncingReceipts(true);
    setError(null);
    try {
      const res = await api.syncTeslaReceipts({ days: 90 });
      setConnectedMsg(
        `Supercharger receipt sync complete: ${res.matchedSessions} matched, ${res.createdSessions} imported, ${res.receiptsAttached} PDF receipt${res.receiptsAttached === 1 ? '' : 's'} attached.`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to sync Supercharger receipts');
    } finally {
      setSyncingReceipts(false);
    }
  }

  async function copyPem() {
    if (!status?.publicKeyPem) return;
    try {
      await navigator.clipboard.writeText(status.publicKeyPem);
      setCopiedPem(true);
      setTimeout(() => setCopiedPem(false), 2000);
    } catch {
      // ignore
    }
  }

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-zinc-100">
          Read-Only Tesla Fleet API Setup
        </h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Connect your own Tesla Developer App for strictly read-only telemetry polling.
        </p>
      </div>

      {/* Read-Only Security Callout */}
      <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
        <div className="space-y-1 text-xs">
          <div className="font-semibold text-emerald-300">
            Strictly Read-Only Scopes • No Virtual Key Pairing Required
          </div>
          <p className="text-zinc-300 leading-relaxed">
            OpenTelematics only requests read-only telemetry scopes (
            <code className="text-emerald-200">
              {status?.scopes.join(', ') ?? 'openid, offline_access, vehicle_device_data, vehicle_location'}
            </code>
            ). Because zero remote commands are ever sent, you do <strong>not</strong> need to pair a
            virtual key in the Tesla mobile app or run a Vehicle Command Proxy.
          </p>
        </div>
      </div>

      {completingRedirect && (
        <div className="text-xs text-cyan-200 bg-cyan-500/10 border border-cyan-500/30 rounded-xl px-4 py-3 flex items-center gap-2.5">
          <Loader2 className="w-4 h-4 text-cyan-400 animate-spin shrink-0" />
          <span>Completing Tesla OAuth &amp; syncing your vehicles…</span>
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

      {partnerWarning && (
        <div className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-2.5 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>{partnerWarning}</span>
        </div>
      )}

      {loading && !status ? (
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-xs text-zinc-400">
          Loading onboarding status…
        </div>
      ) : (
        <div className="space-y-4">
          {/* Step 1: ECDSA P-256 Keypair & .well-known */}
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold flex items-center justify-center">
                  1
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Generate ECDSA P-256 Domain Public Key
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Tesla Fleet API requires your domain to serve a public key at{' '}
                    <code className="text-zinc-300">
                      {status?.wellKnownPath ?? '/.well-known/appspecific/com.tesla.3p.public-key.pem'}
                    </code>
                    .
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleGenerateKeys}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer shrink-0"
              >
                <KeyRound className="w-4 h-4 text-emerald-400" />
                {status?.hasKeyPair ? 'Rotate Keypair' : 'Generate ECDSA P-256 Keys'}
              </button>
            </div>

            {status?.publicKeyPem && (
              <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-emerald-400 font-medium inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Public key active at {status.wellKnownPath}
                  </span>
                  <div className="flex items-center gap-3">
                    <a
                      href={status.wellKnownPath}
                      target="_blank"
                      rel="noreferrer"
                      className="text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1"
                    >
                      Verify URL <ExternalLink className="w-3 h-3" />
                    </a>
                    <button
                      type="button"
                      onClick={copyPem}
                      className="text-zinc-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedPem ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedPem ? 'Copied' : 'Copy PEM'}
                    </button>
                  </div>
                </div>
                <pre className="text-[11px] font-mono text-zinc-300 overflow-x-auto leading-relaxed">
                  {status.publicKeyPem}
                </pre>
              </div>
            )}
          </div>

          {/* Step 2: Tesla App Credentials & OAuth Launch */}
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold flex items-center justify-center">
                  2
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Configure Tesla Developer App &amp; Launch Read-Only OAuth
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Enter your credentials from{' '}
                    <a
                      href="https://developer.tesla.com"
                      target="_blank"
                      rel="noreferrer"
                      className="text-emerald-400 hover:underline"
                    >
                      developer.tesla.com
                    </a>
                    .
                  </p>
                </div>
              </div>
              {status?.connected && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
                    Connected ({status.region.toUpperCase()})
                  </span>
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={handleSyncVehicles}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${syncing ? 'animate-spin' : ''}`} />
                    {syncing ? 'Syncing…' : 'Sync Vehicles Now'}
                  </button>
                  {status.chargingBillingEnabled && (
                    <button
                      type="button"
                      disabled={syncingReceipts}
                      onClick={handleSyncReceipts}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 text-cyan-400 ${syncingReceipts ? 'animate-spin' : ''}`}
                      />
                      {syncingReceipts ? 'Syncing Receipts…' : 'Sync Supercharger Receipts'}
                    </button>
                  )}
                </div>
              )}
            </div>

            <form onSubmit={handleStartOAuth} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Tesla Client ID
                  </label>
                  <input
                    type="text"
                    required
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    placeholder="your-tesla-client-id"
                    className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Tesla Client Secret (Optional for PKCE)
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">Region</label>
                  <select
                    value={region}
                    onChange={(e) => setRegion(e.target.value as TeslaRegion)}
                    className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
                  >
                    <option value="na">North America / APAC (na)</option>
                    <option value="eu">Europe / Middle East / Africa (eu)</option>
                    <option value="cn">China (cn)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Public Domain
                  </label>
                  <input
                    type="text"
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    placeholder="telemetry.example.com"
                    className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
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

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-zinc-950/70 border border-zinc-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeChargingBilling}
                  onChange={(e) => setIncludeChargingBilling(e.target.checked)}
                  className="mt-0.5 rounded border-zinc-700 bg-zinc-900 text-emerald-500 focus:ring-emerald-500"
                />
                <span className="text-xs text-zinc-300 leading-relaxed">
                  <strong className="text-zinc-100">
                    Opt-in: Include Tesla Supercharger billing history &amp; PDF receipts
                  </strong>{' '}
                  — adds Tesla’s <code className="text-amber-300">vehicle_charging_cmds</code> scope
                  (required by Tesla for <code>/charging/history</code> &amp;{' '}
                  <code>/charging/invoice</code>). OpenTelematics still only makes strictly read-only{' '}
                  <code>GET</code> requests and never sends commands.
                </span>
              </label>

              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
              >
                <Link2 className="w-4 h-4" />
                {busy ? 'Generating OAuth Link…' : 'Launch Read-Only Tesla OAuth'}
              </button>
            </form>

            {isTrustedTeslaAuthorizeUrl(authorizeUrl) && (
              <div className="bg-zinc-950 border border-emerald-500/30 rounded-xl p-4 space-y-3">
                <div className="text-xs text-emerald-300 font-medium">
                  Step 2b: Authorize Read-Only Scopes on Tesla
                </div>
                <a
                  href={authorizeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-xs font-semibold text-emerald-200 transition"
                >
                  Open Tesla Authorization Page <ExternalLink className="w-3.5 h-3.5" />
                </a>

                <form onSubmit={handleCompleteOAuth} className="pt-3 border-t border-zinc-800 space-y-2.5">
                  <div className="text-xs text-zinc-400">
                    After Tesla redirects back, paste the authorization <code>code</code> below to
                    store encrypted read-only tokens:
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
        </div>
      )}
    </div>
  );
}
