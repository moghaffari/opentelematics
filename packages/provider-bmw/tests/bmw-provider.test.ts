import { ChargeHistoryLimitError } from '@opentelematics/core';
import { describe, expect, it } from 'vitest';
import { runProviderConformanceSuite } from '@opentelematics/provider-conformance';
import {
  BMW_DAILY_REQUEST_LIMIT,
  BMW_DESCRIPTORS,
  BmwApiError,
  BmwCarDataProvider,
  BmwOAuthError,
  ensureBmwContainer,
  mapBmwBasicDataToInfo,
  mapBmwTelematicsToSnapshot,
  pollBmwDeviceToken,
  refreshBmwToken,
  startBmwDeviceFlow,
  type BmwTelematicData,
} from '../src/index.js';

const VIN = 'WBY00000000000001';
const CLIENT_ID = '11111111-2222-4333-8444-555555555555';
const NOW = Date.UTC(2026, 11, 22, 12);
const T = '2026-12-22T11:30:00.000Z';

const D = {
  soc: 'vehicle.drivetrain.batteryManagement.header',
  socDisplayed: 'vehicle.powertrain.electric.battery.stateOfCharge.displayed',
  target: 'vehicle.powertrain.electric.battery.stateOfCharge.target',
  range: 'vehicle.drivetrain.electricEngine.kombiRemainingElectricRange',
  odometer: 'vehicle.vehicle.travelledDistance',
  charging: 'vehicle.drivetrain.electricEngine.charging.status',
  power: 'vehicle.powertrain.electric.battery.charging.power',
  minutes: 'vehicle.drivetrain.electricEngine.charging.timeToFullyCharged',
  phases: 'vehicle.drivetrain.electricEngine.charging.phaseNumber',
  plugged: 'vehicle.powertrain.tractionBattery.charging.port.anyPosition.isPlugged',
  dc: 'vehicle.body.chargingPort.dcStatus',
  lat: 'vehicle.cabin.infotainment.navigation.currentLocation.latitude',
  lon: 'vehicle.cabin.infotainment.navigation.currentLocation.longitude',
  lock: 'vehicle.cabin.door.lock.status',
  doorFl: 'vehicle.cabin.door.row1.driver.isOpen',
  doorRr: 'vehicle.cabin.door.row2.passenger.isOpen',
  windowFl: 'vehicle.cabin.window.row1.driver.status',
  trunk: 'vehicle.body.trunk.isOpen',
  tyreFl: 'vehicle.chassis.axle.row1.wheel.left.tire.pressure',
  tyreFlTarget: 'vehicle.chassis.axle.row1.wheel.left.tire.pressureTarget',
};

/** BMW sends every value as text. */
function data(values: Record<string, string | [string, string?, string?]>): BmwTelematicData {
  return Object.fromEntries(
    Object.entries(values).map(([key, raw]) => {
      const [value, unit = '', timestamp = T] = typeof raw === 'string' ? [raw] : raw;
      return [key, { value, unit, timestamp }];
    }),
  );
}

const FULL = data({
  [D.soc]: ['71.5', 'percent'],
  [D.target]: ['80', '%'],
  [D.range]: ['312', 'km'],
  [D.odometer]: ['18234', 'km'],
  [D.charging]: 'NOCHARGING',
  [D.plugged]: 'false',
  [D.lat]: ['48.177', 'degrees'],
  [D.lon]: ['11.556', 'degrees'],
  [D.lock]: 'SECURED',
  [D.doorFl]: 'false',
  [D.doorRr]: 'OPEN',
  [D.windowFl]: 'INTERMEDIATE',
  [D.trunk]: 'CLOSED',
  [D.tyreFl]: ['250', 'kPa'],
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: string;
}

function mockFetch(handler: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.redirect).toBe('error');
    const call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: String(init?.body ?? ''),
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function carDataApi({ url }: Call): Response {
  if (url.endsWith('/customers/vehicles/mappings')) {
    return json([
      { vin: VIN, mappingType: 'PRIMARY', mappedSince: T },
      { vin: 'WBY00000000000002', mappingType: 'SECONDARY', mappedSince: T },
    ]);
  }
  if (url.endsWith('/basicData')) {
    return json({
      brand: 'BMW',
      modelName: 'i4 eDrive40',
      constructionDate: '2024-03-01',
      hvsMaxEnergyAbsolute: '80.7',
      propulsionType: 'BEV',
    });
  }
  return json({ telematicData: FULL });
}

const provider = (fetchImpl: typeof fetch, extra = {}) =>
  new BmwCarDataProvider({
    accessToken: 'token',
    containerId: 'S0000000000001',
    fetch: fetchImpl,
    now: () => NOW,
    ...extra,
  });
const REF = { id: `bmw-${VIN}`, providerId: 'bmw-cardata', externalId: VIN, vin: VIN };

runProviderConformanceSuite('BmwCarDataProvider', () => provider(mockFetch(carDataApi).fetchImpl));

describe('BmwCarDataProvider', () => {
  it('lists only cars the owner is the primary user of', async () => {
    const { fetchImpl, calls } = mockFetch(carDataApi);
    const cars = await provider(fetchImpl).listVehicles();
    expect(cars).toMatchObject([
      { externalId: VIN, make: 'BMW', model: 'i4 eDrive40', year: 2024, displayName: '2024 BMW i4 eDrive40' },
    ]);
    expect(cars[0]?.extensions?.batteryCapacityKwh).toBe(80.7);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.headers.get('x-version')).toBe('v1');
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer token');
  });

  it('still lists a car whose details cannot be read', async () => {
    const { fetchImpl } = mockFetch((c) =>
      c.url.endsWith('/basicData') ? json({ exveErrorId: 'CU-500' }, 500) : carDataApi(c),
    );
    expect(await provider(fetchImpl).listVehicles()).toMatchObject([
      { externalId: VIN, make: 'BMW', displayName: 'BMW' },
    ]);
  });

  it('answers the online check without spending a request', async () => {
    const { fetchImpl, calls } = mockFetch(carDataApi);
    expect(await provider(fetchImpl).getOnlineState(REF)).toBe('online');
    expect(calls).toHaveLength(0);
  });

  it('declares its daily limit and counts every request before sending it', async () => {
    let counted = 0;
    const { fetchImpl, calls } = mockFetch(carDataApi);
    const p = provider(fetchImpl, {
      beforeRequest: async () => {
        counted += 1;
        if (counted > 1) throw new Error('daily limit');
      },
    });
    expect(p.dailyRequestLimit).toBe(BMW_DAILY_REQUEST_LIMIT);
    await p.getSnapshot(REF);
    await expect(p.getSnapshot(REF)).rejects.toThrow('daily limit');
    expect(calls).toHaveLength(1);
  });

  it('reports BMW error codes without the VIN or token', async () => {
    const { fetchImpl } = mockFetch(() =>
      json({ exveErrorId: 'CU-429', exveErrorMsg: 'API rate limit reached' }, 429),
    );
    const err = await provider(fetchImpl).getSnapshot(REF).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BmwApiError);
    expect(err).toMatchObject({ status: 429, code: 'CU-429' });
    expect(String(err)).not.toContain(VIN);
  });

  it('refuses malformed VINs and needs a container', async () => {
    const { fetchImpl, calls } = mockFetch(carDataApi);
    await expect(
      provider(fetchImpl).getSnapshot({ ...REF, vin: '../mappings', externalId: '../mappings' }),
    ).rejects.toThrow('Invalid');
    await expect(provider(fetchImpl, { containerId: null }).getSnapshot(REF)).rejects.toThrow('Sync');
    expect(calls).toHaveLength(0);
  });
});

describe('mapBmwTelematicsToSnapshot', () => {
  const map = (values: BmwTelematicData) => mapBmwTelematicsToSnapshot('v', values, NOW);

  it('maps the usual fields', () => {
    expect(map(FULL)).toMatchObject({
      timestamp: NOW,
      onlineState: 'online',
      battery: { soc: 71.5, rangeKm: 312 },
      charging: { state: 'disconnected', chargeLimitSoc: 80, portOpen: false },
      drive: { odometerKm: 18234 },
      location: { latitude: 48.177, longitude: 11.556, gpsTimestamp: Date.parse(T) },
      closures: {
        locked: true,
        doorsOpen: { fl: false, rr: true },
        windowsOpen: { fl: true },
        trunkOpen: false,
      },
      tires: { pressureBar: { fl: 2.5 } },
      extensions: { provider: 'bmw-cardata', reportedAt: Date.parse(T) },
    });
  });

  it('uses the newer of two charge levels', () => {
    const older = '2026-12-22T08:00:00.000Z';
    expect(
      map(data({ [D.soc]: ['40', 'percent', older], [D.socDisplayed]: ['55', 'percent', T] })).battery?.soc,
    ).toBe(55);
  });

  it('converts miles', () => {
    const snap = map(data({ [D.soc]: '50', [D.range]: ['100', 'mi'], [D.odometer]: ['1000', 'mi'] }));
    expect(snap.battery?.rangeKm).toBe(160.93);
    expect(snap.drive?.odometerKm).toBe(1609.34);
  });

  it('leaves out placeholders instead of turning them into numbers', () => {
    const snap = map(
      data({ [D.soc]: '-NA-', [D.odometer]: 'INVALID', [D.lat]: '48.1', [D.lon]: '', [D.lock]: 'UNKNOWN' }),
    );
    expect(snap.battery).toBeUndefined();
    expect(snap.drive).toBeUndefined();
    expect(snap.location).toBeUndefined();
    expect(snap.closures?.locked).toBeUndefined();
  });

  it('reads an active charge', () => {
    expect(
      map(
        data({
          [D.soc]: '50',
          [D.charging]: 'CHARGINGACTIVE',
          [D.plugged]: 'true',
          [D.power]: ['10800', 'W'],
          [D.minutes]: ['95', 'min'],
          [D.phases]: '3-PHASES',
        }),
      ).charging,
    ).toMatchObject({ state: 'charging', powerKw: 10.8, minutesToFull: 95, phases: 3, portOpen: true });
  });

  it('ignores the power left over from an earlier charge', () => {
    const { charging } = map(data({ [D.charging]: 'NOCHARGING', [D.plugged]: 'true', [D.power]: ['10800', 'W'] }));
    expect(charging).toMatchObject({ state: 'stopped' });
    expect(charging?.powerKw).toBeUndefined();
  });

  it('does not report charging once the cable is out', () => {
    expect(map(data({ [D.charging]: 'CHARGINGACTIVE', [D.plugged]: 'false' })).charging?.state).toBe(
      'disconnected',
    );
  });

  it('recognises fast charging and low tyres', () => {
    const snap = map(
      data({
        [D.charging]: 'CHARGINGACTIVE',
        [D.dc]: 'CONNECTED',
        [D.tyreFl]: ['190', 'kPa'],
        [D.tyreFlTarget]: ['250', 'kPa'],
      }),
    );
    expect(snap.charging?.fastChargerPresent).toBe(true);
    expect(snap.tires?.warning).toBe(true);
  });

  it('never claims the car is driving, because one reading cannot time a drive', () => {
    const snap = map({ ...FULL, ...data({ 'vehicle.isMoving': 'true' }) });
    expect(snap.drive).toEqual({ odometerKm: 18234 });
  });
});

it('names MINI cars correctly', () => {
  expect(mapBmwBasicDataToInfo(VIN, { brand: 'MINI', modelName: 'Cooper SE' })).toMatchObject({
    make: 'MINI',
    displayName: 'MINI Cooper SE',
  });
});

describe('ensureBmwContainer', () => {
  const options = (fetchImpl: typeof fetch) => ({ accessToken: 'token', fetch: fetchImpl });

  it('reuses its own active container', async () => {
    const { fetchImpl, calls } = mockFetch(() =>
      json({
        containers: [
          { containerId: 'OLD', name: 'OpenTelematics v1', state: 'INACTIVE' },
          { containerId: 'OTHER', name: 'Something else', state: 'ACTIVE' },
          { containerId: 'MINE', name: 'OpenTelematics v1', state: 'ACTIVE' },
        ],
      }),
    );
    expect(await ensureBmwContainer(options(fetchImpl))).toBe('MINE');
    expect(calls).toHaveLength(1);
  });

  it('creates one with every field otherwise', async () => {
    const { fetchImpl, calls } = mockFetch((c) =>
      c.method === 'POST' ? json({ containerId: 'NEW' }, 201) : json({ containers: [] }),
    );
    expect(await ensureBmwContainer(options(fetchImpl))).toBe('NEW');
    expect(JSON.parse(calls[1]!.body)).toMatchObject({
      name: 'OpenTelematics v1',
      technicalDescriptors: [...BMW_DESCRIPTORS],
    });
  });

  it('falls back to the essential fields when BMW rejects one', async () => {
    let posts = 0;
    const { fetchImpl, calls } = mockFetch((c) => {
      if (c.method !== 'POST') return json({ containers: [] });
      posts += 1;
      return posts === 1 ? json({ exveErrorId: 'CU-402' }, 400) : json({ containerId: 'SMALL' }, 201);
    });
    expect(await ensureBmwContainer(options(fetchImpl))).toBe('SMALL');
    const keys = JSON.parse(calls[2]!.body).technicalDescriptors as string[];
    expect(keys).toContain(D.soc);
    expect(keys.length).toBeLessThan(BMW_DESCRIPTORS.length);
  });
});

describe('BMW device sign-in', () => {
  const started = {
    user_code: 'sDzZXXmD',
    device_code: 'device-code',
    interval: 5,
    verification_uri: 'https://customer.bmwgroup.com/oneid/link',
    expires_in: 300,
  };

  it('asks for read access only, with PKCE', async () => {
    const { fetchImpl, calls } = mockFetch(() => json(started));
    const flow = await startBmwDeviceFlow({ clientId: CLIENT_ID, codeChallenge: 'challenge' }, fetchImpl);
    const body = new URLSearchParams(calls[0]!.body);
    expect(calls[0]!.url).toBe('https://customer.bmwgroup.com/gcdm/oauth/device/code');
    expect(Object.fromEntries(body)).toEqual({
      client_id: CLIENT_ID,
      response_type: 'device_code',
      scope: 'authenticate_user openid cardata:api:read',
      code_challenge: 'challenge',
      code_challenge_method: 'S256',
    });
    expect(flow).toEqual({
      userCode: 'sDzZXXmD',
      deviceCode: 'device-code',
      verificationUrl: 'https://customer.bmwgroup.com/oneid/link?user_code=sDzZXXmD',
      intervalSec: 5,
      expiresInSec: 300,
    });
  });

  it.each(['https://evil.example/link', 'http://customer.bmwgroup.com/x', 'https://bmwgroup.com.evil.example/'])(
    'refuses the sign-in address %s',
    async (verification_uri) => {
      const { fetchImpl } = mockFetch(() => json({ ...started, verification_uri }));
      await expect(
        startBmwDeviceFlow({ clientId: CLIENT_ID, codeChallenge: 'c' }, fetchImpl),
      ).rejects.toThrow('address');
    },
  );

  const poll = (res: () => Response) =>
    pollBmwDeviceToken({ clientId: CLIENT_ID, deviceCode: 'd', codeVerifier: 'v' }, mockFetch(res).fetchImpl);

  it('waits until the owner has approved', async () => {
    expect(await poll(() => json({ error: 'authorization_pending' }, 403))).toBe('pending');
    expect(await poll(() => json({ error: 'slow_down' }, 400))).toBe('slow_down');
    // BMW having a bad moment is not a refusal
    expect(await poll(() => new Response('oops', { status: 502 }))).toBe('pending');
  });

  it('returns the tokens, or the reason it failed', async () => {
    const tokens = { access_token: 'a', refresh_token: 'r', expires_in: 3599, token_type: 'Bearer' };
    expect(await poll(() => json(tokens))).toMatchObject({ access_token: 'a', refresh_token: 'r' });
    await expect(poll(() => json({ error: 'access_denied' }, 403))).rejects.toMatchObject({ code: 'access_denied' });
    await expect(poll(() => json({ error: 'expired_token' }, 401))).rejects.toBeInstanceOf(BmwOAuthError);
  });

  it('refreshes tokens and refuses an answer without a new refresh token', async () => {
    const { fetchImpl, calls } = mockFetch(() => json({ access_token: 'a2', refresh_token: 'r2', expires_in: 3599 }));
    expect(await refreshBmwToken({ clientId: CLIENT_ID, refreshToken: 'r1' }, fetchImpl)).toMatchObject({
      refresh_token: 'r2',
    });
    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'r1',
      client_id: CLIENT_ID,
    });
    await expect(
      refreshBmwToken({ clientId: CLIENT_ID, refreshToken: 'r1' }, mockFetch(() => json({ access_token: 'x' })).fetchImpl),
    ).rejects.toThrow();
  });
});

describe('charging history', () => {
  const S = Date.UTC(2026, 11, 20, 10) / 1000;
  const raw = {
    startTime: S,
    endTime: S + 7200,
    totalChargingDurationSec: 3600,
    displayedStartSoc: 40,
    displayedSoc: 60,
    energyConsumedFromPowerGridKwh: 17.5,
    chargingLocation: { formattedAddress: 'Teststr. 1', mapMatchedLatitude: 48.1, mapMatchedLongitude: 11.5 },
    chargingBlocks: [
      { startTime: S + 60, endTime: S + 120, averagePowerGridKw: 11 },
      { startTime: S, endTime: S + 60, averagePowerGridKw: 10 },
      { startTime: S + 120 },
    ],
  };
  const period = { from: Date.UTC(2026, 11, 1), to: NOW };

  it('reads every page and converts seconds to milliseconds', async () => {
    const { fetchImpl, calls } = mockFetch(({ url }) =>
      url.includes('nextToken=p2') ? json({ data: [{ ...raw, startTime: S - 9000, endTime: S - 8000 }] }) : json({ data: [raw], next_token: 'p2' }),
    );
    const records = await provider(fetchImpl).getChargeHistory(REF, period);
    expect(calls).toHaveLength(2);
    expect(new URL(calls[0]!.url).searchParams.get('from')).toBe('2026-12-01T00:00:00.000Z');
    expect(records).toHaveLength(2);
    expect(records[0]).toEqual({
      startedAt: S * 1000,
      endedAt: (S + 7200) * 1000,
      chargingSec: 3600,
      startSoc: 40,
      endSoc: 60,
      gridEnergyKwh: 17.5,
      blocks: [
        { startedAt: S * 1000, endedAt: (S + 60) * 1000, powerKw: 10 },
        { startedAt: (S + 60) * 1000, endedAt: (S + 120) * 1000, powerKw: 11 },
      ],
      latitude: 48.1,
      longitude: 11.5,
      address: 'Teststr. 1',
    });
  });

  it('leaves out running charges, and the place when asked to', async () => {
    const { fetchImpl } = mockFetch(() => json({ data: [raw, { ...raw, endTime: undefined }] }));
    const records = await provider(fetchImpl).getChargeHistory(REF, period, { includeLocation: false });
    expect(records).toMatchObject([{ latitude: null, longitude: null, address: null }]);
  });

  it('does not pass off an endless list as complete', async () => {
    const { fetchImpl, calls } = mockFetch(() => json({ data: [raw], next_token: 'again' }));
    await expect(provider(fetchImpl).getChargeHistory(REF, period)).rejects.toThrow('more charging history');
    expect(calls).toHaveLength(6);
  });

  it('tells a start date BMW refuses from other invalid requests', async () => {
    const { fetchImpl } = mockFetch(() => json({ exveErrorId: 'CU-401', exveErrorMsg: 'Parameter invalid' }, 400));
    const from = (days: number) => ({ from: NOW - days * 24 * 60 * 60_000, to: NOW });
    await expect(provider(fetchImpl).getChargeHistory(REF, from(45))).rejects.toThrow(ChargeHistoryLimitError);
    await expect(provider(fetchImpl).getChargeHistory(REF, from(7))).rejects.toThrow('CU-401');
  });
});
