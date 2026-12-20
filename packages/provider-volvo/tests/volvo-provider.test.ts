import { describe, expect, it } from 'vitest';
import { runProviderConformanceSuite } from '@opentelematics/provider-conformance';
import {
  buildVolvoAuthorizeUrl,
  DEFAULT_VOLVO_SCOPES,
  exchangeVolvoCode,
  getVolvoCallCostUsd,
  mapVolvoChargingStatus,
  mapVolvoDataToSnapshot,
  refreshVolvoToken,
  VOLVO_PRICING,
  VolvoConnectedProvider,
} from '../src/index.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const VIN = 'YV4062JE1R1000001';

function createMockVolvoProvider(options?: {
  offline?: boolean;
  scopes?: string[];
  tyresUnsupported?: boolean;
  windowsNotFound?: boolean;
}) {
  const calls: Array<{ url: string; vccApiKey: string | null; auth: string | null }> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      vccApiKey: headers.get('vcc-api-key'),
      auth: headers.get('authorization'),
    });

    if (url.endsWith('/connected-vehicle/v2/vehicles')) {
      return jsonResponse({ data: [{ vin: VIN }] });
    }

    if (url.endsWith(`/connected-vehicle/v2/vehicles/${VIN}`)) {
      if (options?.offline) {
        return jsonResponse({ error: { message: 'Vehicle offline' } }, 503);
      }
      return jsonResponse({
        data: {
          vin: VIN,
          modelYear: 2025,
          descriptions: { model: 'EX30' },
          externalColour: 'Cloud Blue',
          fuelType: 'ELECTRIC',
          batteryCapacityKWH: 69,
        },
      });
    }

    if (url.endsWith(`/energy/v2/vehicles/${VIN}/state`)) {
      return jsonResponse({
        batteryChargeLevel: { value: 82, unit: 'PERCENTAGE', timestamp: '2025-12-20T01:00:00Z' },
        electricRange: { value: 386, unit: 'KILOMETERS', timestamp: '2025-12-20T01:00:00Z' },
        chargingStatus: { value: 'CHARGING', timestamp: '2025-12-20T01:00:00Z' },
        chargingConnectionStatus: { value: 'CONNECTED_AC', timestamp: '2025-12-20T01:00:00Z' },
        chargingPower: { value: 11000, unit: 'W', timestamp: '2025-12-20T01:00:00Z' },
        targetBatteryChargeLevel: { value: 90, unit: 'PERCENTAGE' },
        estimatedChargingTimeToTargetBatteryChargeLevel: { value: 38, unit: 'MINUTES' },
        chargingCurrentLimit: { value: 16, unit: 'AMPERES' },
      });
    }

    if (url.endsWith(`/connected-vehicle/v2/vehicles/${VIN}/odometer`)) {
      return jsonResponse({
        data: {
          odometer: { value: 14250, unit: 'km', timestamp: '2025-12-20T01:00:05Z' },
        },
      });
    }

    if (url.endsWith(`/connected-vehicle/v2/vehicles/${VIN}/doors`)) {
      return jsonResponse({
        data: {
          centralLock: { value: 'LOCKED', timestamp: '2025-12-20T01:00:02Z' },
          frontLeftDoor: { value: 'CLOSED' },
          frontRightDoor: { value: 'CLOSED' },
          rearLeftDoor: { value: 'CLOSED' },
          rearRightDoor: { value: 'CLOSED' },
          hood: { value: 'CLOSED' },
          tailgate: { value: 'OPEN' },
        },
      });
    }

    if (url.endsWith(`/connected-vehicle/v2/vehicles/${VIN}/windows`)) {
      if (options?.windowsNotFound) {
        return jsonResponse({ error: { message: 'Not found' } }, 404);
      }
      return jsonResponse({
        data: {
          frontLeftWindow: { value: 'CLOSED' },
          frontRightWindow: { value: 'AJAR' },
          rearLeftWindow: { value: 'CLOSED' },
          rearRightWindow: { value: 'CLOSED' },
        },
      });
    }

    if (url.endsWith(`/connected-vehicle/v2/vehicles/${VIN}/tyres`)) {
      if (options?.tyresUnsupported) {
        return jsonResponse({ error: { message: 'Not implemented' } }, 501);
      }
      return jsonResponse({
        data: {
          frontLeft: { value: 260, unit: 'kPa', timestamp: '2025-12-20T01:00:01Z' },
          frontRight: { value: 262, unit: 'kPa' },
          rearLeft: { value: 255, unit: 'kPa' },
          rearRight: { value: 258, unit: 'kPa' },
        },
      });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  };

  const provider = new VolvoConnectedProvider({
    vccApiKey: 'test-vcc-api-key',
    accessToken: async () => 'volvo-access-token',
    scopes: options?.scopes,
    fetch: mockFetch,
    now: () => 1766192410000,
  });

  return { provider, calls };
}

describe('Volvo pricing', () => {
  it('exposes free personal EU Data Act pricing model', () => {
    expect(VOLVO_PRICING.currency).toBe('USD');
    expect(getVolvoCallCostUsd('vehicle_data')).toBe(0);
    expect(getVolvoCallCostUsd('wake_up')).toBe(0);
    expect(getVolvoCallCostUsd('command')).toBe(0);
  });
});

describe('Volvo ID OAuth 2.0 + PKCE (read-only)', () => {
  it('builds authorize URL with strictly read-only scopes and PKCE S256', () => {
    const url = new URL(
      buildVolvoAuthorizeUrl({
        clientId: 'volvo-client-1',
        redirectUri: 'https://app.example.com/api/volvo/callback',
        state: 'state-volvo',
        codeChallenge: 'pkce-challenge',
      }),
    );

    expect(url.origin).toBe('https://volvoid.eu.volvocars.com');
    expect(url.pathname).toBe('/as/authorization.oauth2');
    expect(url.searchParams.get('client_id')).toBe('volvo-client-1');
    expect(url.searchParams.get('code_challenge')).toBe('pkce-challenge');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');

    const scopes = (url.searchParams.get('scope') ?? '').split(' ');
    expect(scopes).toEqual([...DEFAULT_VOLVO_SCOPES]);
    expect(scopes.some((s) => s.includes('command') || s.includes('lock_unlock'))).toBe(false);
  });

  it('exchanges code and refreshes token with Basic auth and redirect: error', async () => {
    let lastInit: RequestInit | undefined;
    const tokenFetch: typeof fetch = async (_url, init) => {
      lastInit = init;
      return jsonResponse({
        access_token: 'v-acc-1',
        refresh_token: 'v-ref-1',
        expires_in: 3600,
        token_type: 'Bearer',
      });
    };

    const exchanged = await exchangeVolvoCode(
      {
        clientId: 'vcid',
        clientSecret: 'vcsec',
        code: 'code-123',
        redirectUri: 'https://app.example.com/cb',
        codeVerifier: 'verifier-123',
      },
      tokenFetch,
    );
    expect(exchanged.access_token).toBe('v-acc-1');
    expect(lastInit?.redirect).toBe('error');
    expect(new Headers(lastInit?.headers).get('authorization')).toBe(
      `Basic ${btoa('vcid:vcsec')}`,
    );

    const refreshed = await refreshVolvoToken(
      { clientId: 'vcid', clientSecret: 'vcsec', refreshToken: 'v-ref-1' },
      tokenFetch,
    );
    expect(refreshed.refresh_token).toBe('v-ref-1');
  });
});

describe('Volvo canonical mapper', () => {
  it('maps Energy v2, odometer, closures, and tyres cleanly into CanonicalSnapshot', () => {
    expect(
      mapVolvoChargingStatus({
        chargingConnectionStatus: { value: 'CONNECTED_DC' },
        chargingStatus: { value: 'CHARGING' },
      }),
    ).toBe('charging');
    expect(
      mapVolvoChargingStatus({
        chargingConnectionStatus: { value: 'DISCONNECTED' },
        chargingStatus: { value: 'IDLE' },
      }),
    ).toBe('disconnected');

    const snap = mapVolvoDataToSnapshot(
      'veh-ex30',
      {
        energy: {
          batteryChargeLevel: { value: 82, timestamp: '2025-12-20T01:00:00Z' },
          electricRange: { value: 386 },
          chargingStatus: { value: 'CHARGING' },
          chargingConnectionStatus: { value: 'CONNECTED_DC' },
          chargingPower: { value: 135000, unit: 'W' },
          targetBatteryChargeLevel: { value: 90 },
          estimatedChargingTimeToTargetBatteryChargeLevel: { value: 18 },
        },
        odometer: { odometer: { value: 14250 } },
        doors: { centralLock: { value: 'LOCKED' }, tailgate: { value: 'OPEN' } },
        windows: { frontRightWindow: { value: 'AJAR' } },
        tyres: {
          frontLeft: { value: 'NO_WARNING' },
          frontRight: { value: 'LOW_PRESSURE' },
        },
      },
      'poll',
      1766192410000,
    );

    expect(snap.battery?.soc).toBe(82);
    expect(snap.battery?.rangeKm).toBe(386);
    expect(snap.charging?.state).toBe('charging');
    expect(snap.charging?.powerKw).toBe(135);
    expect(snap.charging?.fastChargerPresent).toBe(true);
    expect(snap.drive?.odometerKm).toBe(14250);
    expect(snap.closures?.locked).toBe(true);
    expect(snap.closures?.trunkOpen).toBe(true);
    expect(snap.closures?.windowsOpen?.fr).toBe(true);
    expect(snap.tires?.warning).toBe(true);
  });
});

describe('VolvoConnectedProvider read-only behavior', () => {
  it('sends vcc-api-key and Bearer headers and maps full snapshot', async () => {
    const { provider, calls } = createMockVolvoProvider();
    const ref = { id: 'veh-ex30', providerId: 'volvo-connected', externalId: VIN, vin: VIN };

    const snap = await provider.getSnapshot(ref);
    expect(calls.length).toBeGreaterThanOrEqual(5);
    for (const c of calls) {
      expect(c.vccApiKey).toBe('test-vcc-api-key');
      expect(c.auth).toBe('Bearer volvo-access-token');
    }

    expect(snap.battery?.soc).toBe(82);
    expect(snap.battery?.rangeKm).toBe(386);
    expect(snap.charging?.powerKw).toBe(11);
    expect(snap.drive?.odometerKm).toBe(14250);
    expect(snap.closures?.locked).toBe(true);
    expect(snap.closures?.trunkOpen).toBe(true);
    expect(snap.closures?.windowsOpen?.fr).toBe(true);
    expect(snap.tires?.pressureBar).toEqual({ fl: 2.6, fr: 2.62, rl: 2.55, rr: 2.58 });
  });

  it('derives capabilities from scopes and tolerates 404/501 partial endpoints', async () => {
    const { provider } = createMockVolvoProvider({
      scopes: ['openid', 'conve:vehicle_relation', 'energy:state:read', 'conve:windows_status', 'conve:tyre_status'],
      windowsNotFound: true,
      tyresUnsupported: true,
    });
    const ref = { id: 'veh-ex30', providerId: 'volvo-connected', externalId: VIN, vin: VIN };

    const caps = provider.capabilities(ref);
    expect(caps).toEqual(['battery', 'charging', 'closures', 'tires']);

    const snap = await provider.getSnapshot(ref);
    expect(snap.battery?.soc).toBe(82);
    expect(snap.closures).toBeUndefined();
    expect(snap.tires).toBeUndefined();
  });

  it('returns offline when status endpoint returns 503', async () => {
    const { provider } = createMockVolvoProvider({ offline: true });
    const ref = { id: 'veh-ex30', providerId: 'volvo-connected', externalId: VIN, vin: VIN };
    expect(await provider.getOnlineState(ref)).toBe('offline');
  });
});

// Run reusable Provider Conformance Suite against mocked VolvoConnectedProvider
runProviderConformanceSuite('VolvoConnectedProvider', () => createMockVolvoProvider().provider);
