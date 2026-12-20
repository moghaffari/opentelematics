import { describe, expect, it } from 'vitest';
import { runProviderConformanceSuite } from '@opentelematics/provider-conformance';
import {
  autoDetectRegion,
  buildAuthorizeUrl,
  DEFAULT_TESLA_SCOPES,
  detectRegionFromCountry,
  exchangeCodeForTokens,
  generatePkcePair,
  generateTeslaKeyPair,
  getRegionBaseUrl,
  getTeslaCallCostUsd,
  importPrivateKeyFromJwk,
  importPublicKeyFromPem,
  mapTeslaVehicleDataToSnapshot,
  milesToKm,
  mphToKmh,
  refreshAccessToken,
  registerPartnerAccount,
  TESLA_FLEET_PRICING,
  TeslaFleetProvider,
  WELL_KNOWN_PUBLIC_KEY_PATH,
  type TeslaVehicleData,
} from '../src/index.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SAMPLE_VEHICLE_DATA: TeslaVehicleData = {
  id: 1492938475612,
  id_s: '1492938475612',
  vehicle_id: 987654321,
  vin: '5YJYGDEE0RF123456',
  display_name: 'Red Comet',
  state: 'online',
  api_version: 71,
  charge_state: {
    battery_level: 74,
    usable_battery_level: 73,
    battery_range: 230.5,
    ideal_battery_range: 240.0,
    est_battery_range: 215.2,
    battery_heater_on: false,
    charging_state: 'Charging',
    charger_power: 11,
    charger_voltage: 240,
    charger_actual_current: 46,
    charge_current_request_max: 48,
    charger_phases: 1,
    charge_energy_added: 14.8,
    charge_limit_soc: 80,
    minutes_to_full_charge: 35,
    fast_charger_present: false,
    charge_port_door_open: true,
    charge_port_latch: 'Engaged',
    timestamp: 1735000000000,
  },
  climate_state: {
    inside_temp: 21.4,
    outside_temp: 14.2,
    is_climate_on: true,
    driver_temp_setting: 21.0,
    passenger_temp_setting: 21.5,
    defrost_mode: 0,
    seat_heater_left: 2,
    seat_heater_right: 0,
    steering_wheel_heater: true,
    cabin_overheat_protection: 'On',
    is_preconditioning: true,
    timestamp: 1735000000100,
  },
  drive_state: {
    shift_state: 'D',
    speed: 65,
    power: 28,
    latitude: 37.7749,
    longitude: -122.4194,
    heading: 182,
    gps_as_of: 1735000000,
    timestamp: 1735000000200,
  },
  vehicle_state: {
    odometer: 12345.6,
    locked: true,
    sentry_mode: true,
    sentry_mode_available: true,
    valet_mode: false,
    df: 0,
    pf: 0,
    dr: 0,
    pr: 0,
    fd_window: 0,
    fp_window: 0,
    rd_window: 0,
    rp_window: 0,
    rt: 0,
    ft: 0,
    is_user_present: true,
    tpms_pressure_fl: 2.9,
    tpms_pressure_fr: 2.95,
    tpms_pressure_rl: 2.85,
    tpms_pressure_rr: 2.88,
    tpms_soft_warning_fl: false,
    car_version: '2025.8.6 abc123',
    software_update: {
      status: 'available',
      version: '2025.14.1',
    },
    timestamp: 1735000000300,
  },
  vehicle_config: {
    car_type: 'modely',
    trim_badging: '74d',
    exterior_color: 'UltraRed',
    wheel_type: 'Induction20Black',
  },
};

function createMockTeslaProvider(options?: { asleep?: boolean; scopes?: string[] }) {
  let vehicleState = options?.asleep ? 'asleep' : 'online';
  const calls: string[] = [];

  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);

    if (url.endsWith('/api/1/vehicles')) {
      return jsonResponse({
        response: [
          {
            id: SAMPLE_VEHICLE_DATA.id,
            id_s: SAMPLE_VEHICLE_DATA.id_s,
            vin: SAMPLE_VEHICLE_DATA.vin,
            display_name: SAMPLE_VEHICLE_DATA.display_name,
            state: vehicleState,
            vehicle_config: SAMPLE_VEHICLE_DATA.vehicle_config,
          },
        ],
      });
    }

    if (url.includes('/vehicle_data')) {
      return jsonResponse({
        response: { ...SAMPLE_VEHICLE_DATA, state: vehicleState },
      });
    }

    if (url.endsWith(`/api/1/vehicles/${SAMPLE_VEHICLE_DATA.id_s}`)) {
      return jsonResponse({
        response: {
          id: SAMPLE_VEHICLE_DATA.id,
          id_s: SAMPLE_VEHICLE_DATA.id_s,
          state: vehicleState,
        },
      });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  };

  const provider = new TeslaFleetProvider({
    accessToken: 'test-access-token',
    region: 'na',
    scopes: options?.scopes,
    fetch: mockFetch,
    now: () => 1735000001000,
  });

  return {
    provider,
    calls,
    setAsleep: (asleep: boolean) => {
      vehicleState = asleep ? 'asleep' : 'online';
    },
  };
}

describe('Tesla Fleet pricing', () => {
  it('loads versioned pricing model with exact Fleet API rates', () => {
    expect(TESLA_FLEET_PRICING.currency).toBe('USD');
    expect(TESLA_FLEET_PRICING.monthlyCreditUsd).toBe(10);
    expect(getTeslaCallCostUsd('vehicle_data')).toBeCloseTo(1 / 500, 8);
    expect(getTeslaCallCostUsd('wake_up')).toBeCloseTo(1 / 50, 8);
    expect(getTeslaCallCostUsd('command')).toBeCloseTo(1 / 1000, 8);
    expect(getTeslaCallCostUsd('stream_signal')).toBeCloseTo(1 / 150000, 10);
    expect(getTeslaCallCostUsd('vehicle_list')).toBe(0);
  });
});

describe('Tesla regions', () => {
  it('maps regions to official Fleet API base URLs and detects countries', () => {
    expect(getRegionBaseUrl('na')).toBe('https://fleet-api.prd.na.vn.cloud.tesla.com');
    expect(getRegionBaseUrl('eu')).toBe('https://fleet-api.prd.eu.vn.cloud.tesla.com');
    expect(getRegionBaseUrl('cn')).toBe('https://fleet-api.prd.cn.vn.cloud.tesla.cn');

    expect(detectRegionFromCountry('US')).toBe('na');
    expect(detectRegionFromCountry('DE')).toBe('eu');
    expect(detectRegionFromCountry('CN')).toBe('cn');
  });

  it('auto-detects region from /api/1/users/region including 421 redirects', async () => {
    const euFetch: typeof fetch = async () =>
      jsonResponse(
        { error: 'Please use https://fleet-api.prd.eu.vn.cloud.tesla.com' },
        421,
      );
    expect(await autoDetectRegion('tok', euFetch, 'na')).toBe('eu');

    const okFetch: typeof fetch = async () =>
      jsonResponse({
        response: {
          region: 'na',
          fleet_api_base_url: 'https://fleet-api.prd.na.vn.cloud.tesla.com',
        },
      });
    expect(await autoDetectRegion('tok', okFetch, 'na')).toBe('na');
  });
});

describe('Tesla ECDSA P-256 keys (WebCrypto)', () => {
  it('generates PEM public key for .well-known and round-trips sign/verify', async () => {
    expect(WELL_KNOWN_PUBLIC_KEY_PATH).toBe(
      '/.well-known/appspecific/com.tesla.3p.public-key.pem',
    );

    const kp = await generateTeslaKeyPair();
    expect(kp.publicKeyPem.startsWith('-----BEGIN PUBLIC KEY-----\n')).toBe(true);
    expect(kp.publicKeyPem.trim().endsWith('-----END PUBLIC KEY-----')).toBe(true);
    expect(kp.privateKeyPem.startsWith('-----BEGIN PRIVATE KEY-----\n')).toBe(true);
    expect(kp.privateKeyJwk.crv).toBe('P-256');
    expect(kp.publicKeyRawHex).toHaveLength(130); // 65 bytes uncompressed (04 || X || Y)
    expect(kp.publicKeyRawHex.startsWith('04')).toBe(true);

    const privKey = await importPrivateKeyFromJwk(kp.privateKeyJwk, 'ecdsa');
    const pubKey = await importPublicKeyFromPem(kp.publicKeyPem, 'ecdsa');
    const msg = new TextEncoder().encode('opentelematics-read-only-check');
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privKey, msg);
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      sig,
      msg,
    );
    expect(valid).toBe(true);
  });
});

describe('Tesla OAuth 2.0 + PKCE (read-only)', () => {
  it('generates valid PKCE S256 pair and read-only authorize URL', async () => {
    const pkce = await generatePkcePair();
    expect(pkce.codeChallengeMethod).toBe('S256');
    expect(pkce.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(pkce.codeChallenge.length).toBeGreaterThanOrEqual(43);

    const url = new URL(
      buildAuthorizeUrl({
        clientId: 'client-123',
        redirectUri: 'https://app.example.com/callback',
        state: 'state-xyz',
        codeChallenge: pkce.codeChallenge,
      }),
    );

    expect(url.origin).toBe('https://auth.tesla.com');
    expect(url.searchParams.get('client_id')).toBe('client-123');
    expect(url.searchParams.get('code_challenge')).toBe(pkce.codeChallenge);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');

    const scopes = (url.searchParams.get('scope') ?? '').split(' ');
    expect(scopes).toEqual([...DEFAULT_TESLA_SCOPES]);
    expect(scopes).not.toContain('vehicle_cmds');
    expect(scopes).not.toContain('vehicle_charging_cmds');
  });

  it('exchanges code, refreshes token, and registers partner domain', async () => {
    const tokenFetch: typeof fetch = async () =>
      jsonResponse({
        access_token: 'acc-1',
        refresh_token: 'ref-1',
        expires_in: 28800,
        token_type: 'Bearer',
      });

    const exchanged = await exchangeCodeForTokens(
      {
        clientId: 'cid',
        code: 'auth-code',
        redirectUri: 'https://app.example.com/cb',
        codeVerifier: 'verifier',
      },
      tokenFetch,
    );
    expect(exchanged.access_token).toBe('acc-1');

    const refreshed = await refreshAccessToken(
      { clientId: 'cid', refreshToken: 'ref-1' },
      tokenFetch,
    );
    expect(refreshed.access_token).toBe('acc-1');

    const regFetch: typeof fetch = async (_url, init) => {
      const parsed = JSON.parse(String(init?.body)) as { domain: string };
      return jsonResponse({ response: { domain: parsed.domain } });
    };
    const reg = await registerPartnerAccount(
      { partnerAccessToken: 'ptok', domain: 'https://telemetry.example.com/path' },
      regFetch,
    );
    expect(reg.response.domain).toBe('telemetry.example.com');
  });
});

describe('Tesla mapper', () => {
  it('maps Tesla vehicle_data to CanonicalSnapshot with metric conversions', () => {
    const snap = mapTeslaVehicleDataToSnapshot('veh-1', SAMPLE_VEHICLE_DATA);

    expect(snap.vehicleId).toBe('veh-1');
    expect(snap.onlineState).toBe('online');
    expect(snap.timestamp).toBe(1735000000300);

    expect(snap.battery?.soc).toBe(74);
    expect(snap.battery?.rangeKm).toBe(milesToKm(230.5));
    expect(snap.charging?.state).toBe('charging');
    expect(snap.charging?.powerKw).toBe(11);
    expect(snap.charging?.portLatched).toBe(true);

    expect(snap.climate?.insideTempC).toBe(21.4);
    expect(snap.climate?.steeringWheelHeater).toBe(true);

    expect(snap.drive?.gear).toBe('D');
    expect(snap.drive?.speedKmh).toBe(mphToKmh(65));
    expect(snap.drive?.odometerKm).toBe(milesToKm(12345.6));

    expect(snap.location?.latitude).toBe(37.7749);
    expect(snap.location?.gpsTimestamp).toBe(1735000000000);

    expect(snap.closures?.locked).toBe(true);
    expect(snap.closures?.sentryMode).toBe(true);
    expect(snap.tires?.pressureBar?.fl).toBe(2.9);
    expect(snap.tires?.warning).toBe(false);
    expect(snap.software?.version).toBe('2025.8.6 abc123');
    expect(snap.software?.updateStatus).toBe('available');
    expect(snap.extensions?.carType).toBe('modely');
  });
});

describe('TeslaFleetProvider read-only behavior', () => {
  it('derives strictly read-only capabilities from OAuth scopes', () => {
    const { provider } = createMockTeslaProvider({
      scopes: ['openid', 'vehicle_device_data'],
    });
    const caps = provider.capabilities({
      id: 'v1',
      providerId: 'tesla-fleet',
      externalId: '1492938475612',
    });
    expect(caps).toContain('battery');
    expect(caps).not.toContain('location');
    expect(caps).not.toContain('locks');
    expect(caps).not.toContain('wake');
  });

  it('never calls wake_up during getOnlineState', async () => {
    const { provider, calls } = createMockTeslaProvider({ asleep: true });
    const state = await provider.getOnlineState({
      id: 'v1',
      providerId: 'tesla-fleet',
      externalId: '1492938475612',
    });
    expect(state).toBe('asleep');
    expect(calls.some((u) => u.includes('wake_up'))).toBe(false);
  });

  it('supports opt-in Supercharger billing scope, history fetch, and PDF magic-byte validation', async () => {
    const defaultUrl = new URL(
      buildAuthorizeUrl({
        clientId: 'cid',
        redirectUri: 'https://app.example.com/cb',
        state: 'st',
        codeChallenge: 'cc',
      }),
    );
    expect(defaultUrl.searchParams.get('scope')).not.toContain('vehicle_charging_cmds');

    const optInUrl = new URL(
      buildAuthorizeUrl({
        clientId: 'cid',
        redirectUri: 'https://app.example.com/cb',
        state: 'st',
        codeChallenge: 'cc',
        includeChargingBilling: true,
      }),
    );
    expect(optInUrl.searchParams.get('scope')).toContain('vehicle_charging_cmds');

    const pdfBytes = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/1/dx/charging/history')) {
        return jsonResponse({
          data: [
            {
              sessionId: 9001,
              vin: '5YJ3E1EA1NF000001',
              siteLocationName: 'Munich Supercharger',
              chargeStartDateTime: '2026-12-19T10:00:00Z',
              chargeStopDateTime: '2026-12-19T10:35:00Z',
              fees: [{ feeType: 'CHARGING', currencyCode: 'EUR', totalDue: 18.45, usageBase: 41.0, uom: 'kWh' }],
              invoices: [{ fileName: 'invoice-9001.pdf', contentId: 'inv-abc-123', invoiceType: 'INVOICE' }],
            },
          ],
        });
      }
      if (url.endsWith('/api/1/dx/charging/invoice/inv-abc-123')) {
        return new Response(pdfBytes, {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        });
      }
      if (url.endsWith('/api/1/dx/charging/invoice/bad-pdf')) {
        return new Response('<html>not a pdf</html>', { status: 200 });
      }
      return jsonResponse({ error: 'not found' }, 404);
    };

    const billingProvider = new TeslaFleetProvider({
      region: 'eu',
      accessToken: 'tok',
      scopes: ['openid', 'vehicle_device_data', 'vehicle_charging_cmds'],
      fetch: mockFetch,
    });

    expect(billingProvider.hasChargingBillingScope()).toBe(true);
    const history = await billingProvider.getChargingHistory({ vin: '5YJ3E1EA1NF000001', pageSize: 20 });
    expect(history).toHaveLength(1);
    expect(history[0]?.siteLocationName).toBe('Munich Supercharger');

    const pdf = await billingProvider.getChargingInvoicePdf('inv-abc-123', 'invoice-9001.pdf');
    expect(pdf.mimeType).toBe('application/pdf');
    expect(pdf.filename).toBe('invoice-9001.pdf');
    expect(pdf.bytes.byteLength).toBe(pdfBytes.byteLength);

    await expect(billingProvider.getChargingInvoicePdf('bad-pdf')).rejects.toThrow(/valid PDF/);
    await expect(billingProvider.getChargingInvoicePdf('../etc/passwd')).rejects.toThrow(/Invalid Tesla invoice ID/);
  });
});

// Run reusable Provider Conformance Suite against mocked TeslaFleetProvider
let teslaSleepSetter: ((asleep: boolean) => void) | null = null;
runProviderConformanceSuite(
  'TeslaFleetProvider (mocked)',
  () => {
    const mock = createMockTeslaProvider();
    teslaSleepSetter = mock.setAsleep;
    return mock.provider;
  },
  {
    putVehicleToSleep: () => {
      teslaSleepSetter?.(true);
    },
  },
);
