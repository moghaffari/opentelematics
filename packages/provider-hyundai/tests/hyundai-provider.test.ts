import { describe, expect, it } from 'vitest';
import { runProviderConformanceSuite } from '@opentelematics/provider-conformance';
import {
  HyundaiApiError,
  HyundaiDataProvider,
  mapHyundaiToSnapshot,
  mapHyundaiVehicleToInfo,
  requestHyundaiToken,
  type HyundaiBatteries,
} from '../src/index.js';

const VIN = 'WBY00000000000001';
const NOW = Date.UTC(2026, 11, 27, 12);
const T = '2026-12-27T11:30:00Z';
const REF = { id: 'kia-1', providerId: 'pleos-kia', externalId: VIN, vin: VIN };

/** Values follow the examples in the maker's documentation. */
const DATA: Record<string, unknown> = {
  batteries: {
    charge: {
      plugin: 'connected', status: 'fastCharging', charging: true, stateOfCharge: 30.5,
      batteryCapacity: 273960, targetStateOfCharge: { standard: 100, quick: 80 }, remainTime: 54,
    },
    timestamp: T,
  },
  powertrains: {
    engine: { fuelLevel: 0 },
    batteries: [{ type: 'main', remainRatio: 30.5 }],
    distanceToEmpties: [{ type: 'EV', value: '106', unit: 'km' }],
    timestamp: T,
  },
  driving: {
    ignition: { status: 'off' }, sleepMode: 'on',
    odometer: { value: 6549.2, unit: 'km' }, transmission: { parkingPosition: true },
    timestamp: '2026-12-27T11:40:00Z',
  },
  status: {
    doors: [{ left: 'locked', right: 'locked' }, { left: 'locked', right: 'locked' }],
    hood: 'closed', trunk: 'closed',
    tire: [{ left: 40, right: 41, unit: 'psi' }, { left: 42, right: 255, unit: 'psi' }],
    warnings: ['washFluid'],
    outsideTemperature: { value: 30, unit: 'C' },
    timestamp: T,
  },
  locations: {
    location: { latitude: 49.9749, longitude: 8.4412, altitude: 10, heading: 180, type: 0 },
    timestamp: T,
  },
};

const json = (body: unknown, status = 200) => Response.json(body, { status });
const ok = (data: unknown) => json({ data, meta: { code: 200, success: 'true' } });
const refused = (code: string, status = 400) => json({ error: { code, message: 'x' } }, status);

function mockApi(answer: (path: string) => Response | undefined = () => undefined) {
  const calls: Array<{ path: string; headers: Headers; body: string }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace('https://api.pleos.ai/v1', '');
    calls.push({ path, headers: new Headers(init?.headers), body: String(init?.body ?? '') });
    const custom = answer(path);
    if (custom) return custom;
    if (path === '/vehicles/consent') {
      return ok({ vehicles: [{ vin: VIN, nickname: 'My Car', name: 'CV(CV)', type: 'EV', sellname: 'EV6' }] });
    }
    return ok(DATA[path.split('/').pop()!]);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const provider = (fetchImpl: typeof fetch, accessToken: () => Promise<string> = async () => 'token') =>
  new HyundaiDataProvider({ brand: 'kia', accessToken, fetch: fetchImpl, now: () => NOW });

runProviderConformanceSuite('HyundaiDataProvider', () => provider(mockApi().fetchImpl));

describe('requestHyundaiToken', () => {
  it('exchanges the key for a token', async () => {
    const { calls, fetchImpl } = mockApi(() => ok({ accessToken: 'abc' }));
    expect(await requestHyundaiToken({ brand: 'kia', clientId: 'id', clientSecret: 's' }, fetchImpl)).toBe('abc');
    expect(calls[0]).toMatchObject({ path: '/auth/personal-token' });
    expect(calls[0]!.headers.get('brand')).toBe('kia');
    expect(JSON.parse(calls[0]!.body)).toEqual({ clientId: 'id', clientSecret: 's' });
  });

  it('reports a refused key without revealing it', async () => {
    const { fetchImpl } = mockApi(() => refused('40404', 404));
    const attempt = requestHyundaiToken({ brand: 'kia', clientId: 'my-id', clientSecret: 'my-secret' }, fetchImpl);
    await expect(attempt).rejects.toMatchObject({ code: '40404', status: 404 });
    await expect(attempt).rejects.not.toThrow(/my-/);
  });
});

describe('HyundaiDataProvider', () => {
  it('lists the cars covered by the key', async () => {
    const { calls, fetchImpl } = mockApi();
    expect(await provider(fetchImpl).listVehicles()).toMatchObject([
      { externalId: VIN, vin: VIN, make: 'Kia', model: 'EV6', displayName: 'My Car' },
    ]);
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer token');
    expect(calls[0]!.headers.get('brand')).toBe('kia');
  });

  it('skips a car with an unusable identifier', async () => {
    const { fetchImpl } = mockApi(() => ok({ vehicles: [{ vin: '../evil' }, {}] }));
    expect(await provider(fetchImpl).listVehicles()).toEqual([]);
  });

  it('reads one snapshot from five answers', async () => {
    const { calls, fetchImpl } = mockApi();
    const s = await provider(fetchImpl).getSnapshot(REF);
    expect(calls).toHaveLength(5);
    expect(s).toMatchObject({
      vehicleId: 'kia-1', timestamp: NOW, onlineState: 'online',
      battery: { soc: 30.5, rangeKm: 106 },
      charging: { state: 'charging', chargeLimitSoc: 80, minutesToFull: 54, fastChargerPresent: true },
      drive: { odometerKm: 6549.2 },
      location: { latitude: 49.9749, longitude: 8.4412, heading: 180, elevationM: 10 },
      closures: { locked: true, trunkOpen: false, frunkOpen: false },
      climate: { outsideTempC: 30 },
      extensions: { reportedAt: Date.parse('2026-12-27T11:40:00Z'), estimatedCapacityKwh: 76.1 },
    });
    expect(s.tires?.pressureBar).toEqual({ fl: 2.76, fr: 2.83, rl: 2.9 });
  });

  it('never asks for the location when it is switched off', async () => {
    const { calls, fetchImpl } = mockApi();
    const s = await provider(fetchImpl).getSnapshot(REF, { includeLocation: false });
    expect(s.location).toBeUndefined();
    expect(calls.some((c) => c.path.endsWith('/locations'))).toBe(false);
  });

  it('copes with data a model does not offer', async () => {
    const { fetchImpl } = mockApi((p) =>
      p.endsWith('/status') ? refused('4045', 404) : p.endsWith('/driving') ? refused('4002') : p.endsWith('/locations') ? refused('5006') : undefined,
    );
    const s = await provider(fetchImpl).getSnapshot(REF);
    expect(s.battery?.soc).toBe(30.5);
    expect(s.location).toBeUndefined();
    expect(s.closures).toBeUndefined();
  });

  it('fails when the maker has no data at all, instead of storing an empty snapshot', async () => {
    const { fetchImpl } = mockApi(() => refused('4045', 404));
    await expect(provider(fetchImpl).getSnapshot(REF)).rejects.toThrow('no data');
  });

  it('fails on a server error, so missing values are not mistaken for real ones', async () => {
    const { fetchImpl } = mockApi((p) => (p.endsWith('/batteries') ? refused('5001', 500) : undefined));
    await expect(provider(fetchImpl).getSnapshot(REF)).rejects.toBeInstanceOf(HyundaiApiError);
  });

  it.each([[429, '4290'], [408, '4080']])('fails on a temporary refusal (HTTP %i)', async (status, code) => {
    const { fetchImpl } = mockApi((p) => (p.endsWith('/status') ? refused(code, status) : undefined));
    await expect(provider(fetchImpl).getSnapshot(REF)).rejects.toBeInstanceOf(HyundaiApiError);
  });

  it('gets one new token when the old one has expired', async () => {
    let expired = true;
    const asked: Array<string | undefined> = [];
    const { fetchImpl } = mockApi(() => (expired ? refused('40003') : undefined));
    const p = new HyundaiDataProvider({
      brand: 'kia', fetch: fetchImpl, now: () => NOW,
      accessToken: async (rejected) => {
        asked.push(rejected);
        if (rejected) expired = false;
        return rejected ? 'new' : 'old';
      },
    });
    expect((await p.getSnapshot(REF)).battery?.soc).toBe(30.5);
    expect(asked.filter(Boolean)).toContain('old');
  });

  it('gives up when a new token is refused as well', async () => {
    const { calls, fetchImpl } = mockApi(() => refused('4011'));
    await expect(provider(fetchImpl).listVehicles()).rejects.toMatchObject({ code: '4011' });
    expect(calls).toHaveLength(2);
  });

  it('keeps the VIN out of error messages', async () => {
    const { fetchImpl } = mockApi(() => refused('5001', 500));
    await expect(provider(fetchImpl).getSnapshot(REF)).rejects.not.toThrow(VIN);
  });
});

describe('mapping', () => {
  const snapshot = (charge: Record<string, unknown>) =>
    mapHyundaiToSnapshot('v', {
      batteries: { charge: { stateOfCharge: 60, ...charge }, timestamp: T } as HyundaiBatteries,
    }, NOW);
  const target = { standard: 100, quick: 80 };

  it.each([
    [{ plugin: 'disconnected', status: 'charging', charging: true }, 'disconnected', undefined],
    [{ plugin: 'connected', status: 'charging', targetStateOfCharge: target }, 'charging', 100],
    [{ plugin: 'connected', status: 'fastCharging', targetStateOfCharge: target }, 'charging', 80],
    [{ status: 'wirelessCharging' }, 'charging', undefined],
    [{ plugin: 'connected', status: 'notCharging', targetStateOfCharge: target }, 'stopped', 100],
    [{ plugin: 'connected', status: 'notCharging', stateOfCharge: 80, targetStateOfCharge: target }, 'complete', 80],
    [{ plugin: 'connected', status: 'notCharging', stateOfCharge: 100, targetStateOfCharge: target }, 'complete', 100],
    [{ plugin: 'connected', status: 'notCharging', stateOfCharge: 85, targetStateOfCharge: target }, 'stopped', 100],
    [{ plugin: 'connected', status: 'notCharging', stateOfCharge: 90, targetStateOfCharge: { standard: 80, quick: 100 } }, 'stopped', 100],
    [{ plugin: 'connected', status: 'reservedCharging' }, 'stopped', undefined],
    [{ plugin: 'connected', status: 'v2lOperating' }, 'stopped', undefined],
    [{ plugin: 'invalid' }, 'unknown', undefined],
  ])('reads charging from %o', (charge, state, limit) => {
    const s = snapshot(charge);
    expect(s.charging?.state).toBe(state);
    if (limit !== undefined) expect(s.charging?.chargeLimitSoc).toBe(limit);
  });

  it('drops a battery capacity that cannot be right', () => {
    expect(snapshot({ batteryCapacity: 77.4 }).extensions?.estimatedCapacityKwh).toBeUndefined();
    expect(snapshot({ batteryCapacity: 0 }).extensions?.estimatedCapacityKwh).toBeUndefined();
  });

  it('converts units and ignores invalid readings', () => {
    const s = mapHyundaiToSnapshot('v', {
      driving: { odometer: { value: 1000, unit: 'mile' } },
      powertrains: { batteries: [{ type: 'main', remainRatio: 50 }], distanceToEmpties: [{ type: 'EV', value: 'invalid', unit: 'km' }] },
      status: {
        doors: [{ left: 'closed', right: 'open' }, { left: 'invalid', right: 'locked' }],
        hood: 'invalid', trunk: 'open',
        tire: [{ left: 48, right: 24, unit: 'kpa' }, { left: 24, right: 0, unit: 'bar' }],
        warnings: ['tirePressureFrontRight'],
        outsideTemperature: { value: 50, unit: 'F' },
      },
      locations: { location: { latitude: 0, longitude: 0, type: 0 } },
    }, NOW);
    expect(s.drive?.odometerKm).toBeCloseTo(1609.34, 1);
    expect(s.battery).toMatchObject({ soc: 50 });
    expect(s.battery?.rangeKm).toBeUndefined();
    expect(s.closures).toMatchObject({
      locked: false, trunkOpen: true, doorsOpen: { fl: false, fr: true, rr: false },
    });
    expect(s.closures?.frunkOpen).toBeUndefined();
    expect(s.tires).toEqual({ pressureBar: { fl: 2.4, fr: 1.2, rl: 2.4 }, warning: true });
    expect(s.climate?.outsideTempC).toBe(10);
    expect(s.location).toBeUndefined();
  });

  it('does not trust battery data from before the last drive', () => {
    const old = { charge: { plugin: 'connected', status: 'charging', charging: true, stateOfCharge: 60 }, timestamp: '2026-12-27T10:00:00Z' };
    const driving = { odometer: { value: 1000, unit: 'km' }, timestamp: '2026-12-27T11:00:00Z' };
    const s = mapHyundaiToSnapshot('v', { batteries: old, driving }, NOW);
    expect(s.charging).toBeUndefined();
    expect(s.battery?.soc).toBe(60);
    expect(s.extensions?.batteryOutdated).toBe(true);

    const powertrains = {
      batteries: [{ type: 'main', remainRatio: 52 }],
      distanceToEmpties: [{ type: 'EV', value: '200', unit: 'km' }],
      timestamp: '2026-12-27T11:00:00Z',
    };
    const fresher = mapHyundaiToSnapshot('v', { batteries: old, driving, powertrains }, NOW);
    expect(fresher.battery?.soc).toBe(52);
    expect(fresher.extensions?.batteryOutdated).toBe(false);
  });

  it('knows someone is in the car while the ignition is on', () => {
    const status = { doors: [{ left: 'closed', right: 'closed' }] };
    const read = (ignition: string) =>
      mapHyundaiToSnapshot('v', { status, driving: { ignition: { status: ignition } } }, NOW).closures;
    expect(read('on')).toMatchObject({ locked: false, isUserPresent: true });
    expect(read('off')?.isUserPresent).toBe(false);
    expect(read('invalid')?.isUserPresent).toBeUndefined();
  });

  it('does not show the small battery of a hybrid as an electric car battery', () => {
    const powertrains = {
      batteries: [{ type: 'main', remainRatio: 12 }],
      distanceToEmpties: [{ type: 'HEV', value: '700', unit: 'km' }],
    };
    expect(mapHyundaiToSnapshot('v', { powertrains }, NOW).battery).toBeUndefined();
  });

  it('ignores coordinates in another map system', () => {
    const location = { latitude: 49, longitude: 8, type: 2 };
    expect(mapHyundaiToSnapshot('v', { locations: { location } }, NOW).location).toBeUndefined();
  });

  it('names a car by nickname, then model', () => {
    expect(mapHyundaiVehicleToInfo('hyundai', { vin: VIN, sellname: 'IONIQ 5' }).displayName).toBe('Hyundai IONIQ 5');
    expect(mapHyundaiVehicleToInfo('genesis', { vin: VIN }).displayName).toBe('Genesis');
  });
});
