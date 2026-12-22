import { describe, expect, it } from 'vitest';
import { runProviderConformanceSuite } from '@opentelematics/provider-conformance';
import {
  buildSmartcarAuthorizeUrl,
  DEFAULT_SMARTCAR_SCOPES,
  exchangeSmartcarCode,
  getSmartcarCallCostUsd,
  kpaToBar,
  mapSmartcarChargeState,
  mapSmartcarDataToSnapshot,
  refreshSmartcarToken,
  SMARTCAR_PRICING,
  smartcarPercentToSoc,
  SmartcarProvider,
} from '../src/index.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const VEHICLE_ID = 'sc-veh-ioniq5-001';

function createMockSmartcarProvider(options?: {
  offline?: boolean;
  scopes?: string[];
  tiresUnsupported?: boolean;
}) {
  const calls: string[] = [];

  const mockFetch: typeof fetch = async (input) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);

    if (url.endsWith('/v2.0/vehicles')) {
      return jsonResponse({ vehicles: [VEHICLE_ID] });
    }

    if (url.endsWith(`/v2.0/vehicles/${VEHICLE_ID}`)) {
      if (options?.offline) {
        return jsonResponse({ error: 'Vehicle unreachable' }, 409);
      }
      return jsonResponse({
        id: VEHICLE_ID,
        make: 'HYUNDAI',
        model: 'IONIQ 5',
        year: 2024,
      });
    }

    if (url.endsWith(`/v2.0/vehicles/${VEHICLE_ID}/battery`)) {
      return jsonResponse({
        range: 342.4,
        percentRemaining: 0.785,
      });
    }

    if (url.endsWith(`/v2.0/vehicles/${VEHICLE_ID}/charge`)) {
      return jsonResponse({
        isPluggedIn: true,
        state: 'CHARGING',
      });
    }

    if (url.endsWith(`/v2.0/vehicles/${VEHICLE_ID}/odometer`)) {
      return jsonResponse({
        distance: 15432.8,
      });
    }

    if (url.endsWith(`/v2.0/vehicles/${VEHICLE_ID}/location`)) {
      return jsonResponse({
        latitude: 37.7749,
        longitude: -122.4194,
      });
    }

    if (url.endsWith(`/v2.0/vehicles/${VEHICLE_ID}/tires/pressure`)) {
      if (options?.tiresUnsupported) {
        return jsonResponse({ error: 'Not implemented for vehicle' }, 501);
      }
      return jsonResponse({
        frontLeft: 290,
        frontRight: 295,
        backLeft: 285,
        backRight: 288,
      });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  };

  const provider = new SmartcarProvider({
    accessToken: 'smartcar-test-token',
    scopes: options?.scopes,
    fetch: mockFetch,
    now: () => 1735100000000,
  });

  return { provider, calls };
}

describe('Smartcar pricing', () => {
  it('loads versioned pricing model with zero wake/command costs', () => {
    expect(SMARTCAR_PRICING.currency).toBe('USD');
    expect(getSmartcarCallCostUsd('vehicle_data')).toBeGreaterThanOrEqual(0);
    expect(getSmartcarCallCostUsd('wake_up')).toBe(0);
    expect(getSmartcarCallCostUsd('command')).toBe(0);
  });
});

describe('Smartcar OAuth 2.0 (read-only)', () => {
  it('builds Connect authorize URL with strictly read-only scopes and PKCE', () => {
    const url = new URL(
      buildSmartcarAuthorizeUrl({
        clientId: 'sc-client-1',
        redirectUri: 'https://app.example.com/api/smartcar/callback',
        state: 'state-abc',
        mode: 'test',
        singleSelect: true,
        codeChallenge: 'challenge-123',
      }),
    );

    expect(url.origin).toBe('https://connect.smartcar.com');
    expect(url.pathname).toBe('/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('sc-client-1');
    expect(url.searchParams.get('mode')).toBe('test');
    expect(url.searchParams.get('single_select')).toBe('true');
    expect(url.searchParams.get('code_challenge')).toBe('challenge-123');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');

    const scopes = (url.searchParams.get('scope') ?? '').split(' ');
    expect(scopes).toEqual([...DEFAULT_SMARTCAR_SCOPES]);
    expect(scopes.every((s) => s.startsWith('read_'))).toBe(true);
  });

  it('exchanges code and refreshes token using Basic Auth', async () => {
    let lastAuthHeader = '';
    const tokenFetch: typeof fetch = async (_url, init) => {
      const headers = init?.headers as Record<string, string>;
      lastAuthHeader = headers.Authorization ?? '';
      return jsonResponse({
        access_token: 'sc-acc-1',
        refresh_token: 'sc-ref-1',
        expires_in: 7200,
        token_type: 'Bearer',
      });
    };

    const exchanged = await exchangeSmartcarCode(
      {
        clientId: 'cid',
        clientSecret: 'csec',
        code: 'code-1',
        redirectUri: 'https://app.example.com/cb',
      },
      tokenFetch,
    );
    expect(exchanged.access_token).toBe('sc-acc-1');
    expect(lastAuthHeader).toBe(`Basic ${btoa('cid:csec')}`);

    const refreshed = await refreshSmartcarToken(
      { clientId: 'cid', clientSecret: 'csec', refreshToken: 'sc-ref-1' },
      tokenFetch,
    );
    expect(refreshed.refresh_token).toBe('sc-ref-1');
  });
});

describe('Smartcar canonical mapper', () => {
  it('converts percentRemaining (0..1) -> SoC (0..100), kPa -> bar, and charge states', () => {
    expect(smartcarPercentToSoc(0.785)).toBe(78.5);
    expect(smartcarPercentToSoc(0)).toBe(0);
    expect(smartcarPercentToSoc(1)).toBe(100);
    expect(kpaToBar(290)).toBe(2.9);
    expect(kpaToBar(285)).toBe(2.85);

    expect(mapSmartcarChargeState({ isPluggedIn: true, state: 'CHARGING' })).toBe('charging');
    expect(mapSmartcarChargeState({ isPluggedIn: true, state: 'FULLY_CHARGED' })).toBe('complete');
    expect(mapSmartcarChargeState({ isPluggedIn: true, state: 'NOT_CHARGING' })).toBe('stopped');
    expect(mapSmartcarChargeState({ isPluggedIn: false, state: 'NOT_CHARGING' })).toBe(
      'disconnected',
    );

    const snap = mapSmartcarDataToSnapshot(
      'veh-ioniq',
      {
        battery: { percentRemaining: 0.785, range: 342.4 },
        charge: { isPluggedIn: true, state: 'CHARGING' },
        odometer: { distance: 15432.8 },
        location: { latitude: 37.7749, longitude: -122.4194 },
        tires: { frontLeft: 290, frontRight: 295, backLeft: 285, backRight: 288 },
      },
      'poll',
      1735100000000,
    );

    expect(snap.battery?.soc).toBe(78.5);
    expect(snap.battery?.rangeKm).toBe(342.4);
    expect(snap.charging?.state).toBe('charging');
    expect(snap.drive?.odometerKm).toBe(15432.8);
    expect(snap.tires?.pressureBar).toEqual({ fl: 2.9, fr: 2.95, rl: 2.85, rr: 2.88 });
    expect(snap.location?.latitude).toBe(37.7749);
  });
});

describe('SmartcarProvider read-only behavior & privacy', () => {
  it('omits /location HTTP call completely when includeLocation is false', async () => {
    const { provider, calls } = createMockSmartcarProvider();
    const ref = { id: 'veh-1', providerId: 'smartcar', externalId: VEHICLE_ID };

    const snap = await provider.getSnapshot(ref, { includeLocation: false });
    expect(snap.location).toBeUndefined();
    expect(calls.some((u) => u.endsWith('/location'))).toBe(false);
    expect(snap.battery?.soc).toBe(78.5);
    expect(snap.tires?.pressureBar?.fl).toBe(2.9);
  });

  it('derives capabilities dynamically from granted scopes and tolerates 501 endpoints', async () => {
    const { provider } = createMockSmartcarProvider({
      scopes: ['read_vehicle_info', 'read_battery', 'read_tires'],
      tiresUnsupported: true,
    });
    const ref = { id: 'veh-1', providerId: 'smartcar', externalId: VEHICLE_ID };

    const caps = provider.capabilities(ref);
    expect(caps).toEqual(['battery', 'tires']);
    expect(caps).not.toContain('location');
    expect(caps).not.toContain('charging');

    const snap = await provider.getSnapshot(ref);
    expect(snap.battery?.soc).toBe(78.5);
    expect(snap.tires).toBeUndefined();
  });

  it('returns offline when vehicle status endpoint returns 409', async () => {
    const { provider } = createMockSmartcarProvider({ offline: true });
    const ref = { id: 'veh-1', providerId: 'smartcar', externalId: VEHICLE_ID };

    expect(await provider.getOnlineState(ref)).toBe('offline');
  });
});

// Run reusable Provider Conformance Suite against mocked SmartcarProvider
runProviderConformanceSuite('SmartcarProvider', () => createMockSmartcarProvider().provider);

describe('Smartcar outbound request hardening', () => {
  it('rejects base URLs that are not public HTTPS', () => {
    for (const baseUrl of ['http://api.smartcar.com', 'https://127.0.0.1', 'https://x.internal']) {
      expect(() => new SmartcarProvider({ accessToken: 't', baseUrl })).toThrow();
    }
  });

  it('refuses redirects, sets a timeout and shortens upstream errors', async () => {
    const inits: Array<RequestInit | undefined> = [];
    const failing: typeof fetch = async (_input, init) => {
      inits.push(init);
      return new Response('x'.repeat(5000), { status: 400 });
    };
    const provider = new SmartcarProvider({ accessToken: 't', fetch: failing });
    const ref = { id: 'v', externalId: 'v' } as Parameters<typeof provider.getSnapshot>[0];
    const creds = { clientId: 'c', clientSecret: 's' };
    const attempts = [
      () => provider.listVehicles(),
      () => provider.getOnlineState(ref),
      () => provider.getSnapshot(ref),
      () => exchangeSmartcarCode({ ...creds, code: 'c', redirectUri: 'https://a.example/cb' }, failing),
      () => refreshSmartcarToken({ ...creds, refreshToken: 'r' }, failing),
    ];
    for (const attempt of attempts) {
      const err = (await attempt().then(() => null, (e: unknown) => e)) as Error;
      expect(err.message.length).toBeLessThan(700);
    }
    expect(inits.length).toBeGreaterThanOrEqual(attempts.length);
    for (const init of inits) {
      expect(init?.redirect).toBe('error');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('drops scopes that are not read-only from the authorize URL', () => {
    const base = { clientId: 'c', redirectUri: 'https://a.example/cb', state: 's' };
    const url = new URL(
      buildSmartcarAuthorizeUrl({ ...base, scopes: ['read_battery', 'control_security'] as never }),
    );
    expect(url.searchParams.get('scope')).toBe('read_battery');
    expect(() => buildSmartcarAuthorizeUrl({ ...base, scopes: ['control_security'] as never })).toThrow();
  });
});
