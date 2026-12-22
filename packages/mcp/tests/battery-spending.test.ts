import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TOOLS, ToolError, getBattery, getSpending } from '../src/index.js';
import {
  FIRMWARE,
  HOUR,
  TESLA_ID,
  VOLVO_ID,
  charge,
  createFixture,
  drive,
  leaksIn,
  parking,
  type Fixture,
} from './fixtures.js';

type Battery = {
  car: string;
  months: number;
  note: string;
  weekly: { week_start: string; est_full_range_km: number }[];
  vampire_drain_pct_per_24h: number | null;
  worst_parked: Record<string, unknown>[];
};

describe('get_battery', () => {
  let f: Fixture;
  beforeEach(async () => {
    f = await createFixture();
  });
  afterEach(() => f.close());

  const run = async (args: Record<string, unknown>, scopes: string[] = []) =>
    (await getBattery.run(args, f.ctx(scopes))) as Battery;

  it('is registered with read:health and months from 1 to 24', () => {
    expect(TOOLS).toContain(getBattery);
    expect(getBattery.requiredScope).toBe('read:health');
    expect(getBattery.inputSchema.properties.months).toMatchObject({ type: 'integer', minimum: 1, maximum: 24 });
  });

  it('gives one estimated full range per week, Monday first', async () => {
    const snap = (ts: number, soc: number, rangeKm: number) =>
      f.storage.saveSnapshot({
        vehicleId: VOLVO_ID,
        timestamp: ts,
        source: 'poll',
        onlineState: 'online',
        battery: { soc, rangeKm },
      });
    await snap(Date.UTC(2026, 5, 22, 10), 50, 200); // Mon → 400
    await snap(Date.UTC(2026, 5, 24, 10), 50, 200); // Wed → 400
    await snap(Date.UTC(2026, 5, 29, 10), 50, 210); // next Mon → 420
    await snap(Date.UTC(2025, 11, 1, 10), 50, 250); // before the 6 months
    const answer = await run({ car: 'Blue EX40' });
    expect(answer.months).toBe(6);
    expect(answer.note).toMatch(/estimate/i);
    // The fixture's own snapshot on 2026-07-01 (81 %, 350 km → 432.1) joins the second week.
    expect(answer.weekly).toEqual([
      { week_start: '2026-06-22', est_full_range_km: 400 },
      { week_start: '2026-06-29', est_full_range_km: 426 },
    ]);
  });

  it('gives average drain and the five parked periods that lost the most', async () => {
    const start = Date.UTC(2026, 5, 1, 20);
    const lost = [2, 1, 0.5, 4, 3, 0.25];
    for (let i = 0; i < lost.length; i++) {
      await f.storage.upsertParkingSession(parking(TESLA_ID, start + i * 2 * 24 * HOUR, 12, lost[i]!));
    }
    const answer = await run({ car: 'Tesla Model Y', months: 2 });
    // 10.75 % over 72 hours.
    expect(answer.vampire_drain_pct_per_24h).toBe(3.6);
    expect(answer.worst_parked).toHaveLength(5);
    expect(answer.worst_parked.map((p) => p.soc_lost_pct)).toEqual([4, 3, 2, 1, 0.5]);
    expect(answer.worst_parked[0]).toEqual({
      start: '2026-06-07 night',
      end: '2026-06-08 morning',
      hours: 12,
      soc_lost_pct: 4,
      place: 'unnamed place',
    });
  });

  it('leaves out parked periods whose battery level is unknown', async () => {
    const start = Date.UTC(2026, 5, 1, 20);
    await f.storage.upsertParkingSession(parking(TESLA_ID, start, 24, 2));
    await f.storage.upsertParkingSession(
      parking(TESLA_ID, start + 48 * HOUR, 24, 0, { startSoc: null, endSoc: null, socLost: null }),
    );
    const answer = await run({ car: 'Tesla Model Y', months: 2 });
    expect(answer.vampire_drain_pct_per_24h).toBe(2);
    expect(answer.worst_parked).toHaveLength(1);
  });

  it('refuses months outside 1 to 24', async () => {
    await expect(getBattery.run({ car: 'Blue EX40', months: 25 }, f.ctx())).rejects.toBeInstanceOf(ToolError);
    await expect(getBattery.run({ car: 'Blue EX40', months: 0 }, f.ctx())).rejects.toBeInstanceOf(ToolError);
  });

  it('returns empty data for a new car', async () => {
    const answer = await run({ car: 'New car' });
    expect(answer.weekly).toEqual([]);
    expect(answer.vampire_drain_pct_per_24h).toBeNull();
    expect(answer.worst_parked).toEqual([]);
  });

  it('has no software history, firmware or ids', async () => {
    await f.storage.upsertParkingSession(parking(TESLA_ID, Date.UTC(2026, 5, 1), 10, 1));
    const json = JSON.stringify(
      await run({ car: 'Tesla Model Y' }, ['read:location', 'share:times', 'read:notes', 'read:receipts']),
    );
    expect(json).not.toMatch(/software/i);
    expect(json).not.toContain(FIRMWARE);
    expect(leaksIn(json, f.secrets)).toEqual([]);
  });
});

type Spending = {
  car: string;
  from: string;
  to: string;
  by_tag: Record<
    'business' | 'private' | 'untagged',
    { distance_km: number; charging: { currency: string | null; energy_kwh: number; cost: number | null }[] }
  >;
  untagged_drives: number;
};

describe('get_spending', () => {
  let f: Fixture;
  beforeEach(async () => {
    f = await createFixture();
  });
  afterEach(() => f.close());

  const RANGE = { from: '2026-06-01', to: '2026-06-30' };
  const run = async (args: Record<string, unknown>) =>
    (await getSpending.run({ ...RANGE, ...args }, f.ctx())) as Spending;

  it('is registered with read:tax', () => {
    expect(TOOLS).toContain(getSpending);
    expect(getSpending.requiredScope).toBe('read:tax');
    expect(getSpending.inputSchema.required).toEqual(['from', 'to']);
  });

  it('splits distance and charging by tag and keeps currencies apart', async () => {
    const day = (d: number) => Date.UTC(2026, 5, d, 9);
    await f.storage.upsertDrive(drive(TESLA_ID, day(2), { tag: 'business', distanceKm: 10 }));
    await f.storage.upsertDrive(drive(TESLA_ID, day(3), { tag: 'private', distanceKm: 20.04 }));
    await f.storage.upsertDrive(drive(TESLA_ID, day(4), { tag: 'untagged', distanceKm: 5 }));
    await f.storage.upsertDrive(drive(TESLA_ID, day(5), { tag: 'untagged', distanceKm: 5 }));
    await f.storage.upsertDrive(drive(VOLVO_ID, day(5), { tag: 'business', distanceKm: 99 }));
    await f.storage.upsertChargeSession(
      charge(TESLA_ID, day(2), { tag: 'business', cost: 10, currency: 'EUR', energyAddedKwh: 30 }),
    );
    await f.storage.upsertChargeSession(
      charge(TESLA_ID, day(3), { tag: 'business', cost: 20, currency: 'CHF', energyAddedKwh: 40 }),
    );
    await f.storage.upsertChargeSession(
      charge(TESLA_ID, day(4), { tag: 'private', cost: 5, currency: 'EUR', energyAddedKwh: 10 }),
    );
    const answer = await run({ car: 'Tesla Model Y' });
    expect(answer).toEqual({
      car: 'Tesla Model Y',
      from: '2026-06-01',
      to: '2026-06-30',
      by_tag: {
        business: {
          distance_km: 10,
          charging: [
            { currency: 'CHF', energy_kwh: 40, cost: 20 },
            { currency: 'EUR', energy_kwh: 30, cost: 10 },
          ],
        },
        private: { distance_km: 20, charging: [{ currency: 'EUR', energy_kwh: 10, cost: 5 }] },
        untagged: { distance_km: 10, charging: [] },
      },
      untagged_drives: 2,
    });
  });

  it('returns zeros for a car with no data', async () => {
    const empty = { distance_km: 0, charging: [] };
    expect(await run({ car: 'New car' })).toEqual({
      car: 'New car',
      from: '2026-06-01',
      to: '2026-06-30',
      by_tag: { business: empty, private: empty, untagged: empty },
      untagged_drives: 0,
    });
  });
});
