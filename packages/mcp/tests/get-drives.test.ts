import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TOOLS, ToolError, getDrives } from '../src/index.js';
import { HOUR, TESLA_ID, VOLVO_ID, createFixture, drive, leaksIn, type Fixture } from './fixtures.js';

type Answer = {
  car: string;
  from: string;
  to: string;
  totals: { drives: number; distance_km: number; energy_kwh: number; avg_wh_per_km: number | null };
  total_count: number;
  items: Record<string, unknown>[];
};

const run = async (f: Fixture, args: Record<string, unknown>, scopes: string[] = []) =>
  (await getDrives.run(args, f.ctx(scopes))) as Answer;

// 2026-06-30 23:30 in Berlin (UTC+2).
const LATE_ON_TO_DAY = Date.UTC(2026, 5, 30, 21, 30);
// 2026-07-01 00:00 in Berlin: the day after `to`.
const NEXT_DAY = Date.UTC(2026, 5, 30, 22, 0);

describe('get_drives', () => {
  let f: Fixture;
  beforeEach(async () => {
    f = await createFixture();
  });
  afterEach(() => f.close());

  it('is registered with read:drives', () => {
    expect(TOOLS).toContain(getDrives);
    expect(getDrives.requiredScope).toBe('read:drives');
    expect(getDrives.inputSchema.required).toEqual(['from', 'to']);
    expect(getDrives.description).toContain('times_approximate');
    expect(getDrives.inputSchema.properties.tag?.enum).toEqual(['business', 'private', 'untagged']);
  });

  it('includes a drive at 23:30 on the "to" day and not one at midnight after', async () => {
    await f.storage.upsertDrive(drive(TESLA_ID, LATE_ON_TO_DAY));
    await f.storage.upsertDrive(drive(TESLA_ID, NEXT_DAY));
    const answer = await run(f, { car: 'Tesla Model Y', from: '2026-06-30', to: '2026-06-30' });
    expect(answer.total_count).toBe(1);
    expect(answer.items[0]?.start).toBe('2026-06-30 night');
  });

  it('lists 20 drives by default and totals all of them', async () => {
    for (let i = 0; i < 25; i++) {
      await f.storage.upsertDrive(drive(TESLA_ID, Date.UTC(2026, 5, 1) + i * HOUR));
    }
    const answer = await run(f, { car: 'tesla model y', from: '2026-06-01', to: '2026-06-30' });
    expect(answer.items).toHaveLength(20);
    expect(answer.total_count).toBe(25);
    expect(answer.totals).toEqual({
      drives: 25,
      distance_km: 308.6,
      energy_kwh: 53.1,
      avg_wh_per_km: 172,
    });
    const limited = await run(f, { car: 'Tesla Model Y', from: '2026-06-01', to: '2026-06-30', limit: 50 });
    expect(limited.items).toHaveLength(25);
  });

  it('refuses a limit over 50 and an unknown tag', async () => {
    const base = { car: 'Blue EX40', from: '2026-06-01', to: '2026-06-30' };
    await expect(getDrives.run({ ...base, limit: 51 }, f.ctx())).rejects.toBeInstanceOf(ToolError);
    await expect(getDrives.run({ ...base, tag: 'secret' }, f.ctx())).rejects.toBeInstanceOf(ToolError);
  });

  it('builds each drive field by field, with place names and no coordinates by default', async () => {
    await f.storage.upsertDrive(
      drive(VOLVO_ID, Date.UTC(2026, 5, 10, 6), { tag: 'business', notes: 'Client\nvisit' }),
    );
    const answer = await run(f, { car: 'Blue EX40', from: '2026-06-10', to: '2026-06-10' });
    expect(answer.items[0]).toEqual({
      start: '2026-06-10 morning',
      end: '2026-06-10 morning',
      from_place: 'unnamed place',
      to_place: 'Work',
      distance_km: 12.3,
      duration_min: 30,
      energy_kwh: 2.1,
      wh_per_km: 172,
      charge_used_pct: 3,
      tag: 'business',
    });
  });

  it('adds notes with read:notes and coordinates and addresses with read:location', async () => {
    await f.storage.upsertDrive(
      drive(VOLVO_ID, Date.UTC(2026, 5, 10, 6), {
        notes: 'Client\nvisit',
        startLatitude: 48.1371549,
        startLongitude: 11.576124,
        startAddress: 'Marienplatz 1, München',
      }),
    );
    const answer = await run(f, { car: 'Blue EX40', from: '2026-06-10', to: '2026-06-10' }, [
      'read:notes',
      'read:location',
      'share:times',
    ]);
    expect(answer.items[0]).toMatchObject({
      start: '2026-06-10T08:00+02:00',
      notes: 'Client visit',
      from_lat: 48.1372,
      from_lon: 11.5761,
      from_address: 'Marienplatz 1, München',
      to_lat: 52.5,
      to_lon: 13.3,
      // The stored address is the place's own name; it has an AI name, so that is shown.
      to_address: 'Work',
    });
  });

  it('gives no coordinates or address for a drive that starts in a hidden place', async () => {
    await f.storage.upsertDrive(drive(VOLVO_ID, Date.UTC(2026, 5, 10, 6)));
    const answer = await run(f, { car: 'Blue EX40', from: '2026-06-10', to: '2026-06-10' }, ['read:location']);
    expect(answer.items[0]).toMatchObject({ from_place: 'unnamed place', to_lat: 52.5 });
    for (const key of ['from_lat', 'from_lon', 'from_address']) expect(answer.items[0]).not.toHaveProperty(key);
  });

  it('does not leak coordinates when a hidden-place point rounds outside the geofence boundary', async () => {
    await f.storage.upsertGeofence({
      id: 'hidden-edge',
      name: 'Secret Edge',
      aiName: 'Dr Smith',
      hiddenFromAi: true,
      latitude: 48.13705,
      longitude: 11.575,
      radiusM: 50,
      createdAt: 1,
      updatedAt: 1,
    });
    // Away from the fixture's places. Raw point is ~44.6 m from center (inside), while
    // round(48.137451, 4) = 48.1375 (~50.04 m, outside).
    await f.storage.upsertDrive(
      drive(VOLVO_ID, Date.UTC(2026, 5, 10, 6), {
        startLatitude: 48.137451,
        startLongitude: 11.575,
        endLatitude: 48.137451,
        endLongitude: 11.575,
        notes: 'Visit to Dr Smith',
      }),
    );
    const answer = await run(f, { car: 'Blue EX40', from: '2026-06-10', to: '2026-06-10' }, [
      'read:location',
      'read:notes',
    ]);
    expect(answer.items[0]).toMatchObject({
      from_place: 'unnamed place',
      to_place: 'unnamed place',
      notes: 'Visit to unnamed place',
    });
    for (const key of ['from_lat', 'from_lon', 'to_lat', 'to_lon', 'from_address', 'to_address']) {
      expect(answer.items[0]).not.toHaveProperty(key);
    }
  });

  it('computes avg_wh_per_km only from drives with energy data and returns null when none have it', async () => {
    await f.storage.upsertDrive(
      drive(VOLVO_ID, Date.UTC(2026, 5, 10, 6), {
        distanceKm: 40,
        energyUsedKwh: null,
        efficiencyWhPerKm: null,
        reconstructed: true,
      }),
    );
    const onlyNull = await run(f, { car: 'Blue EX40', from: '2026-06-10', to: '2026-06-10' });
    expect(onlyNull.totals).toEqual({
      drives: 1,
      distance_km: 40,
      energy_kwh: 0,
      avg_wh_per_km: null,
    });

    await f.storage.upsertDrive(
      drive(VOLVO_ID, Date.UTC(2026, 5, 10, 9), {
        distanceKm: 10,
        energyUsedKwh: 2,
        efficiencyWhPerKm: 200,
      }),
    );
    const mixed = await run(f, { car: 'Blue EX40', from: '2026-06-10', to: '2026-06-10' });
    expect(mixed.totals).toEqual({
      drives: 2,
      distance_km: 50,
      energy_kwh: 2,
      avg_wh_per_km: 200,
    });
  });

  it('hides hidden place names, AI-renamed place names and car ids inside notes', async () => {
    await f.storage.upsertDrive(
      drive(TESLA_ID, Date.UTC(2026, 5, 10, 6), {
        notes: 'From home – musterstr. 5 to Office, car 1492931234567890',
      }),
    );
    const answer = await run(f, { car: 'Tesla Model Y', from: '2026-06-10', to: '2026-06-10' }, ['read:notes']);
    expect(answer.items[0]?.notes).toBe('From unnamed place to Work, car [id]');
  });

  it('drops an imported address for a drive that starts in a hidden place', async () => {
    await f.storage.upsertDrive(
      drive(VOLVO_ID, Date.UTC(2026, 5, 10, 6), { startAddress: 'Zuhause Lindenweg 7' }),
    );
    const answer = await run(f, { car: 'Blue EX40', from: '2026-06-10', to: '2026-06-10' }, ['read:location']);
    expect(answer.items[0]).not.toHaveProperty('from_address');
    expect(answer.items[0]).toMatchObject({ to_address: 'Work' });
  });

  it('says the duration of a rebuilt drive is unknown', async () => {
    await f.storage.upsertDrive(
      drive(VOLVO_ID, Date.UTC(2026, 5, 10, 6), { durationSec: 53 * 60, reconstructed: true }),
    );
    await f.storage.upsertDrive(drive(VOLVO_ID, Date.UTC(2026, 5, 10, 9)));
    const answer = await run(f, { car: 'Blue EX40', from: '2026-06-10', to: '2026-06-10' });
    const [seen, rebuilt] = answer.items;
    expect(rebuilt).toMatchObject({ duration_min: null, times_approximate: true });
    expect(seen).toMatchObject({ duration_min: 30 });
    expect(seen).not.toHaveProperty('times_approximate');
  });

  it('filters by tag', async () => {
    await f.storage.upsertDrive(drive(TESLA_ID, Date.UTC(2026, 5, 2), { tag: 'business' }));
    await f.storage.upsertDrive(drive(TESLA_ID, Date.UTC(2026, 5, 3), { tag: 'private' }));
    const answer = await run(f, { car: 'Tesla Model Y', from: '2026-06-01', to: '2026-06-30', tag: 'private' });
    expect(answer.total_count).toBe(1);
    expect(answer.items[0]?.tag).toBe('private');
  });

  it('returns zero totals for a car with no drives', async () => {
    const answer = await run(f, { car: 'New car', from: '2026-06-01', to: '2026-06-30' });
    expect(answer).toEqual({
      car: 'New car',
      from: '2026-06-01',
      to: '2026-06-30',
      totals: { drives: 0, distance_km: 0, energy_kwh: 0, avg_wh_per_km: null },
      total_count: 0,
      items: [],
    });
  });

  it('leaks nothing with every switch on', async () => {
    await f.storage.upsertDrive(drive(TESLA_ID, Date.UTC(2026, 5, 2), { notes: 'see 5YJYGDEE1MF000001' }));
    const answer = await run(f, { car: 'Tesla Model Y', from: '2026-06-01', to: '2026-06-30' }, [
      'read:notes',
      'read:location',
      'share:times',
      'read:receipts',
    ]);
    expect(leaksIn(JSON.stringify(answer), f.secrets)).toEqual([]);
    expect(JSON.stringify(answer)).not.toContain('Musterstr');
  });
});
