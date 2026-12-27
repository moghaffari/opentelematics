import { useCallback, useEffect, useState } from 'react';
import { api, getStoredToken, setStoredToken } from './api/client';
import {
  STABLE_CONNECTION_MS,
  getTransport,
  reconnectDelayMs,
  type EventStream,
} from './api/transport';
import { AlertsView } from './components/AlertsView';
import { AuthGate } from './components/AuthGate';
import { PasskeyOffer } from './components/PasskeyOffer';
import { passkeysUsable } from './utils/passkeys';
import { BudgetView } from './components/BudgetView';
import { ChargesView } from './components/ChargesView';
import { DashboardView } from './components/DashboardView';
import { DrivesView } from './components/DrivesView';
import { HealthView } from './components/HealthView';
import { MaintenanceView } from './components/MaintenanceView';
import { PlacesView } from './components/PlacesView';
import { PublicShareView } from './components/PublicShareView';
import { SettingsView } from './components/SettingsView';
import { AiSetupView } from './components/AiSetupView';
import { Sidebar } from './components/Sidebar';
import { TaxReportView } from './components/TaxReportView';
import { TeslaOnboardingView } from './components/TeslaOnboardingView';
import { BmwOnboardingView } from './components/BmwOnboardingView';
import { HyundaiOnboardingView } from './components/HyundaiOnboardingView';
import { VolvoOnboardingView } from './components/VolvoOnboardingView';
import { YearReviewView } from './components/YearReviewView';
import type {
  AuthProvidersResponse,
  AuthUserView,
  NavTab,
  TeslaOAuthCallbackParams,
  Vehicle,
} from './types';

function parsePublicShareToken(hash: string): string | null {
  if (!hash.startsWith('#share/')) return null;
  try {
    const token = decodeURIComponent(hash.slice('#share/'.length).trim());
    return token || null;
  } catch {
    return null;
  }
}

export function App() {
  const [publicShareToken, setPublicShareToken] = useState<string | null>(() =>
    parsePublicShareToken(window.location.hash),
  );

  useEffect(() => {
    const onHashChange = () => {
      setPublicShareToken(parsePublicShareToken(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const [booting, setBooting] = useState(true);
  const [providers, setProviders] = useState<AuthProvidersResponse>({
    localEnabled: true,
    oauthProviders: [],
    demoMode: false,
    hasOwner: false,
  });
  const [user, setUser] = useState<AuthUserView | null>(null);
  const [mfaVerified, setMfaVerified] = useState(false);
  const [demoMode, setDemoMode] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [unackAlertsCount, setUnackAlertsCount] = useState(0);
  const [sseConnected, setSseConnected] = useState(false);
  const [pendingTeslaCallback, setPendingTeslaCallback] =
    useState<TeslaOAuthCallbackParams | null>(null);
  const [pendingVolvoCallback, setPendingVolvoCallback] =
    useState<TeslaOAuthCallbackParams | null>(null);

  const loadUnackAlertsCount = useCallback(async () => {
    try {
      const res = await api.listAlerts(undefined, true);
      setUnackAlertsCount(res.alerts.length);
    } catch {
      // ignore
    }
  }, []);

  const loadVehicles = useCallback(async () => {
    try {
      const res = await api.listVehicles();
      setVehicles(res.vehicles);
      setSelectedVehicleId((prev) => {
        if (prev && res.vehicles.some((v) => v.id === prev)) return prev;
        return res.vehicles[0]?.id ?? null;
      });
    } catch {
      // handled gracefully
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      // Handle Tesla OAuth redirect: /oauth/tesla/callback?code=...&state=... (or error=...)
      if (window.location.pathname === '/oauth/tesla/callback') {
        const qs = new URLSearchParams(window.location.search);
        const code = qs.get('code') ?? undefined;
        const state = qs.get('state') ?? undefined;
        const oauthError = qs.get('error') ?? undefined;
        const errorDescription = qs.get('error_description') ?? undefined;
        if (code || state || oauthError || errorDescription) {
          setPendingTeslaCallback({ code, state, error: oauthError, errorDescription });
          setActiveTab('onboarding');
        }
        window.history.replaceState({}, '', '/');
      }

      // Handle Volvo OAuth redirect: /oauth/volvo/callback?code=...&state=... (or error=...)
      if (window.location.pathname === '/oauth/volvo/callback') {
        const qs = new URLSearchParams(window.location.search);
        const code = qs.get('code') ?? undefined;
        const state = qs.get('state') ?? undefined;
        const oauthError = qs.get('error') ?? undefined;
        const errorDescription = qs.get('error_description') ?? undefined;
        if (code || state || oauthError || errorDescription) {
          setPendingVolvoCallback({ code, state, error: oauthError, errorDescription });
          setActiveTab('volvo-onboarding');
        }
        window.history.replaceState({}, '', '/');
      }

      // Handle OAuth callback hash: /#auth-callback?token=...
      const hash = window.location.hash;
      if (hash.startsWith('#auth-callback?')) {
        const params = new URLSearchParams(hash.slice('#auth-callback?'.length));
        const cbToken = params.get('token');
        if (cbToken) {
          setStoredToken(cbToken);
        }
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }

      try {
        const prov = await api.getAuthProviders();
        if (!cancelled) {
          setProviders(prov);
          setDemoMode(prov.demoMode);
        }
      } catch {
        // fallback defaults
      }

      const token = getStoredToken();
      if (token) {
        try {
          const me = await api.getMe(token);
          if (!cancelled) {
            setUser(me.user);
            setMfaVerified(Boolean(me.mfaVerified));
            if (me.demoMode !== undefined) {
              setDemoMode(me.demoMode);
            }
          }
        } catch {
          setStoredToken(null);
        }
      }

      if (!cancelled) setBooting(false);
    }

    bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (user && mfaVerified) {
      loadVehicles();
      loadUnackAlertsCount();
    }
  }, [user, mfaVerified, loadVehicles, loadUnackAlertsCount]);

  useEffect(() => {
    if (!user || !mfaVerified || typeof EventSource === 'undefined') {
      setSseConnected(false);
      return;
    }

    let cancelled = false;
    let activeEs: EventStream | null = null;
    let reconnectTimer: number | null = null;
    let wasConnected = false;
    let failures = 0;
    let connectedAt: number | null = null;

    const scheduleReconnect = () => {
      if (cancelled || reconnectTimer !== null) return;
      // Opening is not enough to start over: some connections open and drop right away
      if (connectedAt !== null && Date.now() - connectedAt >= STABLE_CONNECTION_MS) failures = 0;
      connectedAt = null;
      failures += 1;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, reconnectDelayMs(failures));
    };

    // Do not make someone who returns to the tab, or gets back online, sit out a long wait
    const retryNow = () => {
      if (reconnectTimer === null || document.visibilityState !== 'visible') return;
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
      void connect();
    };
    document.addEventListener('visibilitychange', retryNow);
    window.addEventListener('online', retryNow);

    const connect = async () => {
      if (cancelled) return;
      try {
        const { ticket, webSocketPath } = await api.createRealtimeTicket();
        if (cancelled) return;

        const es = getTransport().openEvents(
          api.getEventsUrl(ticket, webSocketPath),
          Boolean(webSocketPath),
        );
        activeEs = es;

        es.onopen = () => {
          if (cancelled) return;
          connectedAt = Date.now();
          setSseConnected(true);
          if (wasConnected) {
            // Catch up on whatever happened while the connection was down
            void loadVehicles();
            void loadUnackAlertsCount();
          }
          wasConnected = true;
        };

        es.addEventListener('connected', () => {
          if (!cancelled) setSseConnected(true);
        });

        es.addEventListener('snapshot', () => {
          if (!cancelled) void loadVehicles();
        });

        es.addEventListener('state', () => {
          if (!cancelled) void loadVehicles();
        });

        es.addEventListener('alert', () => {
          if (!cancelled) void loadUnackAlertsCount();
        });

        es.onerror = () => {
          // Close immediately so browser does not reuse an expired/consumed single-use ticket
          es.close();
          if (activeEs === es) activeEs = null;
          if (!cancelled) {
            setSseConnected(false);
            scheduleReconnect();
          }
        };
      } catch {
        if (!cancelled) {
          setSseConnected(false);
          scheduleReconnect();
        }
      }
    };

    void connect();

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', retryNow);
      window.removeEventListener('online', retryNow);
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (activeEs) {
        activeEs.close();
        activeEs = null;
      }
      setSseConnected(false);
    };
  }, [user, mfaVerified, loadVehicles, loadUnackAlertsCount]);

  function handleAuthUpdated(nextUser: AuthUserView, nextMfaVerified: boolean, isDemo?: boolean) {
    setUser(nextUser);
    setMfaVerified(nextMfaVerified);
    if (isDemo !== undefined) setDemoMode(isDemo);
  }

  async function handleSignOut() {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setStoredToken(null);
    setUser(null);
    setMfaVerified(false);
    setVehicles([]);
    setSelectedVehicleId(null);
    setUnackAlertsCount(0);
    setSseConnected(false);
    setPendingTeslaCallback(null);
    setPendingVolvoCallback(null);
    setActiveTab('dashboard');
    // Refresh providers so hasOwner stays accurate
    api
      .getAuthProviders()
      .then((prov) => {
        setProviders(prov);
        setDemoMode(prov.demoMode);
      })
      .catch(() => {});
  }

  if (publicShareToken) {
    return <PublicShareView token={publicShareToken} />;
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-400 flex items-center justify-center text-sm">
        Initializing OpenTelematics…
      </div>
    );
  }

  if (!user || !mfaVerified) {
    return (
      <AuthGate
        providers={providers}
        user={user}
        mfaVerified={mfaVerified}
        onAuthUpdated={handleAuthUpdated}
        onSignOut={handleSignOut}
      />
    );
  }

  const selectedVehicle = vehicles.find((v) => v.id === selectedVehicleId) ?? vehicles[0] ?? null;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col lg:flex-row">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        vehicles={vehicles}
        selectedVehicleId={selectedVehicle?.id ?? null}
        onSelectVehicle={setSelectedVehicleId}
        user={user}
        demoMode={demoMode}
        unacknowledgedAlertsCount={unackAlertsCount}
        sseConnected={sseConnected}
        onSignOut={handleSignOut}
      />

      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full">
        {!demoMode && activeTab === 'dashboard' && passkeysUsable(providers) && (
          <PasskeyOffer userId={user.id} onSetUp={() => setActiveTab('settings')} />
        )}
        {activeTab === 'dashboard' && (
          <DashboardView
            vehicle={selectedVehicle}
            demoMode={demoMode}
            onRefreshVehicles={loadVehicles}
            onVehicleUpdated={loadVehicles}
          />
        )}
        {activeTab === 'drives' && <DrivesView vehicle={selectedVehicle} />}
        {activeTab === 'charges' && <ChargesView vehicle={selectedVehicle} />}
        {activeTab === 'tax-report' && <TaxReportView vehicle={selectedVehicle} />}
        {activeTab === 'health' && <HealthView vehicle={selectedVehicle} />}
        {activeTab === 'maintenance' && <MaintenanceView vehicle={selectedVehicle} />}
        {activeTab === 'places' && (
          <PlacesView vehicle={selectedVehicle} isOwner={user.role === 'owner'} />
        )}
        {activeTab === 'year-share' && <YearReviewView vehicle={selectedVehicle} />}
        {activeTab === 'alerts' && <AlertsView onAlertsChanged={loadUnackAlertsCount} />}
        {activeTab === 'budget' && (
          <BudgetView vehicle={selectedVehicle} onRefreshVehicles={loadVehicles} />
        )}
        {activeTab === 'onboarding' && (
          <TeslaOnboardingView
            pendingCallback={pendingTeslaCallback}
            onClearCallback={() => setPendingTeslaCallback(null)}
            onVehiclesSynced={loadVehicles}
          />
        )}
        {activeTab === 'volvo-onboarding' && (
          <VolvoOnboardingView
            pendingCallback={pendingVolvoCallback}
            onClearCallback={() => setPendingVolvoCallback(null)}
            onVehiclesSynced={loadVehicles}
          />
        )}
        {activeTab === 'bmw-onboarding' && <BmwOnboardingView onVehiclesSynced={loadVehicles} />}
        {activeTab === 'hyundai-onboarding' && (
          <HyundaiOnboardingView onVehiclesSynced={loadVehicles} />
        )}
        {activeTab === 'ai-setup' && <AiSetupView onOpenSettings={() => setActiveTab('settings')} />}
        {activeTab === 'settings' && (
          <SettingsView
            vehicles={vehicles}
            selectedVehicleId={selectedVehicle?.id ?? null}
            passkeysUsable={demoMode ? undefined : passkeysUsable(providers)}
            onOpenAiSetup={() => setActiveTab('ai-setup')}
          />
        )}
      </main>
    </div>
  );
}
