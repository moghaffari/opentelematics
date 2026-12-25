import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Fingerprint,
  KeyRound,
  Lock,
  LogOut,
  Play,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import { api, ApiError, setStoredToken } from '../api/client';
import { IS_STATIC_DEMO } from '../utils/env';
import { passkeyErrorMessage, passkeysUsable, signInWithPasskey } from '../utils/passkeys';
import type { AuthProvidersResponse, AuthUserView, MfaEnrollResponse } from '../types';

interface AuthGateProps {
  providers: AuthProvidersResponse;
  user: AuthUserView | null;
  mfaVerified: boolean;
  onAuthUpdated: (user: AuthUserView, mfaVerified: boolean, demoMode?: boolean) => void;
  onSignOut: () => void;
}

export function AuthGate({
  providers,
  user,
  mfaVerified,
  onAuthUpdated,
  onSignOut,
}: AuthGateProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [enrollment, setEnrollment] = useState<MfaEnrollResponse | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needsMfaSetup = Boolean(user && !mfaVerified && !user.mfaEnabled);
  const needsMfaVerify = Boolean(user && !mfaVerified && user.mfaEnabled);

  useEffect(() => {
    if (!needsMfaSetup || enrollment) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .enrollMfa()
      .then(async (res) => {
        if (cancelled) return;
        setEnrollment(res);
        try {
          const url = await QRCode.toDataURL(res.otpauthUri, {
            width: 200,
            margin: 2,
            color: { dark: '#09090b', light: '#ffffff' },
          });
          if (!cancelled) setQrDataUrl(url);
        } catch {
          // fallback if canvas unavailable
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to initialize MFA enrollment');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [needsMfaSetup, enrollment]);

  async function handleOwnerSetup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.setupOwner({
        email: email.trim(),
        password,
        displayName: displayName.trim() || undefined,
        setupToken: setupToken.trim() || undefined,
      });
      setStoredToken(res.token);
      onAuthUpdated(res.user, false, providers.demoMode);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Setup failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.login({ email: email.trim(), password });
      setStoredToken(res.token);
      onAuthUpdated(res.user, false, providers.demoMode);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  async function handlePasskeyLogin() {
    setError(null);
    setLoading(true);
    try {
      const res = await signInWithPasskey();
      setStoredToken(res.token);
      onAuthUpdated(res.user, true, providers.demoMode);
    } catch (err) {
      setError(passkeyErrorMessage(err, 'Could not sign in with a passkey'));
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoLogin() {
    setError(null);
    setLoading(true);
    try {
      const res = await api.demoLogin();
      setStoredToken(res.token);
      onAuthUpdated(res.user, true, true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to launch demo');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyMfa(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaCode.trim()) return;
    setError(null);
    setLoading(true);
    try {
      const res = await api.verifyMfa(mfaCode.trim());
      setStoredToken(res.token);
      onAuthUpdated(res.user, true, providers.demoMode);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Invalid verification code');
    } finally {
      setLoading(false);
    }
  }

  async function copyText(text: string, which: 'secret' | 'recovery') {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'secret') {
        setCopiedSecret(true);
        setTimeout(() => setCopiedSecret(false), 2000);
      } else {
        setCopiedRecovery(true);
        setTimeout(() => setCopiedRecovery(false), 2000);
      }
    } catch {
      // ignore
    }
  }

  const googleProvider = providers.oauthProviders.find((p) => p.id === 'google');
  const githubProvider = providers.oauthProviders.find((p) => p.id === 'github');

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
            <Zap className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">OpenTelematics</h1>
          <p className="text-sm text-zinc-400">
            Strictly Read-Only EV Telemetry &amp; Tax Logbook Portal
          </p>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-xs text-emerald-400">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Zero Remote Commands • Mandatory MFA</span>
          </div>
        </div>

        {/* Mandatory MFA Enrollment or Verification */}
        {needsMfaSetup || needsMfaVerify ? (
          <div className="bg-zinc-900/90 border border-zinc-800 rounded-2xl p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold flex items-center gap-2">
                  <KeyRound className="w-5 h-5 text-emerald-400" />
                  {needsMfaSetup ? 'Set Up Mandatory MFA' : 'Two-Factor Verification'}
                </h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Signed in as <span className="text-zinc-200 font-medium">{user?.email}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="text-xs text-zinc-400 hover:text-zinc-200 flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-zinc-800 transition"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>

            {needsMfaSetup && enrollment && (
              <div className="space-y-4">
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Scan this QR code with your authenticator app (1Password, Authy, Google
                  Authenticator, or Apple Passwords), then enter the 6-digit code below.
                </p>

                {qrDataUrl && (
                  <div className="flex justify-center">
                    <div className="p-3 bg-white rounded-xl inline-block">
                      <img src={qrDataUrl} alt="TOTP MFA QR Code" className="w-44 h-44" />
                    </div>
                  </div>
                )}

                <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span>Manual TOTP Secret</span>
                    <button
                      type="button"
                      onClick={() => copyText(enrollment.secret, 'secret')}
                      className="text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1"
                    >
                      {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedSecret ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <code className="block text-xs font-mono text-zinc-200 break-all select-all">
                    {enrollment.secret}
                  </code>
                </div>

                <div className="bg-amber-500/10 border border-amber-500/25 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-amber-300">
                      8 One-Time Recovery Codes (Save Securely)
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(enrollment.recoveryCodes.join('\n'), 'recovery')}
                      className="text-xs text-amber-300 hover:text-amber-200 inline-flex items-center gap-1"
                    >
                      {copiedRecovery ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedRecovery ? 'Copied All' : 'Copy All'}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {enrollment.recoveryCodes.map((code) => (
                      <code
                        key={code}
                        className="text-xs font-mono bg-zinc-950/80 border border-zinc-800 rounded px-2 py-1 text-zinc-200 text-center"
                      >
                        {code}
                      </code>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <form onSubmit={handleVerifyMfa} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  {needsMfaSetup
                    ? 'Enter 6-digit authenticator code'
                    : 'Enter 6-digit TOTP code or recovery code'}
                </label>
                <input
                  type="text"
                  inputMode="text"
                  autoComplete="one-time-code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="123456"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100 font-mono text-center text-lg tracking-widest focus:outline-none focus:border-emerald-500"
                />
              </div>

              {error && (
                <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading || !mfaCode.trim()}
                className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-sm transition cursor-pointer"
              >
                {loading ? 'Verifying…' : 'Verify & Enter Portal'}
              </button>
            </form>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Prominent Simulator Demo Banner */}
            {providers.demoMode && (
              <div className="bg-gradient-to-br from-emerald-500/15 via-cyan-500/10 to-zinc-900 border border-emerald-500/30 rounded-2xl p-5 space-y-3">
                <div className="flex items-center gap-2 text-emerald-300 text-sm font-semibold">
                  <Sparkles className="w-4 h-4" />
                  <span>Interactive Simulator Demo Ready</span>
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Explore live telemetry, OpenStreetMap GPS routes, charging receipts, and tax
                  reimbursement reports with a simulated Tesla Model Y and Volvo EX40. The EX40 shows what the Volvo API reports, so it has no GPS.
                </p>
                <button
                  type="button"
                  onClick={handleDemoLogin}
                  disabled={loading}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer shadow-lg shadow-emerald-500/20"
                >
                  <Play className="w-4 h-4 fill-current" />
                  {loading ? 'Launching Simulator…' : 'Launch Simulator Demo'}
                </button>
              </div>
            )}

            {/* Owner Setup or Standard Login (the browser demo has no accounts) */}
            {!IS_STATIC_DEMO && <div className="bg-zinc-900/90 border border-zinc-800 rounded-2xl p-6 space-y-5 shadow-2xl">
              <div>
                <h2 className="text-lg font-semibold flex items-center gap-2">
                  <Lock className="w-4 h-4 text-emerald-400" />
                  {providers.hasOwner ? 'Sign In to Portal' : 'First-Time Owner Setup'}
                </h2>
                <p className="text-xs text-zinc-400 mt-1">
                  {providers.hasOwner
                    ? 'A passkey signs you in on its own. A password or single sign-on also needs a code.'
                    : 'Create the initial owner account. You will enroll TOTP MFA immediately after.'}
                </p>
              </div>

              {providers.hasOwner && passkeysUsable(providers) && (
                <div className="space-y-4">
                  <button
                    type="button"
                    onClick={handlePasskeyLogin}
                    disabled={loading}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-950 font-semibold text-sm transition cursor-pointer"
                  >
                    <Fingerprint className="w-4 h-4" />
                    Sign in with a passkey
                  </button>
                  <div className="flex items-center gap-3 text-[11px] text-zinc-500">
                    <span className="flex-1 border-t border-zinc-800" />
                    or use your password
                    <span className="flex-1 border-t border-zinc-800" />
                  </div>
                </div>
              )}

              <form
                onSubmit={providers.hasOwner ? handleLogin : handleOwnerSetup}
                className="space-y-3.5"
              >
                {!providers.hasOwner && (
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      Display Name
                    </label>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Fleet Owner"
                      className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                )}

                {providers.setupTokenRequired && (
                  <div>
                    <label
                      htmlFor="setup-token"
                      className="block text-xs font-medium text-zinc-300 mb-1"
                    >
                      Setup token
                    </label>
                    <input
                      id="setup-token"
                      type="password"
                      required
                      autoComplete="off"
                      value={setupToken}
                      onChange={(e) => setSetupToken(e.target.value)}
                      placeholder="SETUP_TOKEN from your server config"
                      className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@example.com"
                    className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">Password</label>
                  <input
                    type="password"
                    required
                    minLength={providers.hasOwner ? 1 : 8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={providers.hasOwner ? '••••••••' : 'Minimum 8 characters'}
                    className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {error && (
                  <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 rounded-xl bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-950 font-semibold text-sm transition cursor-pointer"
                >
                  {loading
                    ? 'Please wait…'
                    : providers.hasOwner
                      ? 'Continue to MFA'
                      : 'Create Owner Account'}
                </button>
              </form>

              {/* OAuth / SSO Section */}
              <div className="space-y-3 pt-2 border-t border-zinc-800">
                <div className="text-[11px] uppercase tracking-wider text-zinc-500 text-center">
                  Single Sign-On (OAuth 2.0 / OIDC + Mandatory MFA)
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {googleProvider ? (
                    <a
                      href="/api/auth/oauth/google/start"
                      className="flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 transition"
                    >
                      <GoogleIcon />
                      <span>Sign in with Google</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      disabled
                      title="Configure GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET on server to enable"
                      className="flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-zinc-950/60 border border-zinc-800/70 text-xs font-medium text-zinc-500 cursor-not-allowed"
                    >
                      <GoogleIcon />
                      <span>Google (SSO Ready)</span>
                    </button>
                  )}

                  {githubProvider ? (
                    <a
                      href="/api/auth/oauth/github/start"
                      className="flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 transition"
                    >
                      <GitHubIcon />
                      <span>Sign in with GitHub</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      disabled
                      title="Configure GITHUB_CLIENT_ID & GITHUB_CLIENT_SECRET on server to enable"
                      className="flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-zinc-950/60 border border-zinc-800/70 text-xs font-medium text-zinc-500 cursor-not-allowed"
                    >
                      <GitHubIcon />
                      <span>GitHub (SSO Ready)</span>
                    </button>
                  )}
                </div>

                {!googleProvider && !githubProvider && (
                  <p className="text-[11px] text-zinc-500 text-center">
                    Set <code className="text-zinc-400">GOOGLE_CLIENT_ID</code> or{' '}
                    <code className="text-zinc-400">GITHUB_CLIENT_ID</code> to enable OAuth buttons.
                  </p>
                )}
              </div>
            </div>}
            {IS_STATIC_DEMO && error && (
              <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
                {error}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.8-5.4 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.4 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12S6.8 21.5 12 21.5c6.9 0 9.1-4.8 9.1-7.3 0-.5-.1-.9-.1-1.3H12z"
      />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg className="w-4 h-4 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2z" />
    </svg>
  );
}
