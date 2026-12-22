import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TOOLS, getCharging } from '../src/index.js';
import {
  HOME,
  HOME_ID,
  TESLA_ID,
  VOLVO_ID,
  charge,
  createFixture,
  leaksIn,
  type Fixture,
} from './fixtures.js';

type Answer = {
  car: string;
  totals_by_currency: { currency: string | null; sessions: number; energy_kwh: number; cost: number | null }[];
  total_count: number;
  items: Record<string, unknown>[];
};

const RANGE = { from: '2026-06-01', to: '2026-06-30' };
const run = async (f: Fixture, args: Record<string, unknown>, scopes: string[] = []) =>
  (await getCharging.run({ ...RANGE, ...args }, f.ctx(scopes))) as Answer;

describe('get_charging', () => {
  let f: Fixture;
  beforeEach(async () => {
    f = await createFixture();
  });
  afterEach(() => f.close());

  it('is registered with read:charges', () => {
    expect(TOOLS).toContain(getCharging);
    expect(getCharging.requiredScope).toBe('read:charges');
    expect(getCharging.inputSchema.required).toEqual(['from', 'to']);
  });

  it('builds each session field by field', async () => {
    await f.storage.upsertChargeSession(
      charge(VOLVO_ID, Date.UTC(2026, 5, 10, 16), {
        notes: 'free coffee',
        invoiceNumber: 'INV-42',
        receiptFilename: 'receipt.pdf',
      }),
    );
    const answer = await run(f, { car: 'Blue EX40' });
    expect(answer.items[0]).toEqual({
      start: '2026-06-10 evening',
      place: 'Work',
      type: 'ac',
      energy_kwh: 40.1,
      peak_kw: 11,
      cost: 12.35,
      currency: 'EUR',
      tag: 'untagged',
    });
  });

  it('adds invoice numbers and receipt names only with read:receipts, notes only with read:notes', async () => {
    await f.storage.upsertChargeSession(
      charge(VOLVO_ID, Date.UTC(2026, 5, 10, 16), {
        notes: 'free coffee',
        invoiceNumber: 'INV-42',
        receiptFilename: 'receipt.pdf',
      }),
    );
    const receipts = await run(f, { car: 'Blue EX40' }, ['read:receipts']);
    expect(receipts.items[0]).toMatchObject({ invoice_number: 'INV-42', receipt_file: 'receipt.pdf' });
    expect(receipts.items[0]).not.toHaveProperty('notes');
    const notes = await run(f, { car: 'Blue EX40' }, ['read:notes']);
    expect(notes.items[0]).toMatchObject({ notes: 'free coffee' });
    expect(notes.items[0]).not.toHaveProperty('invoice_number');
    expect(notes.items[0]).not.toHaveProperty('receipt_file');
  });

  it('never shows a hidden place name copied into the address, even with read:location', async () => {
    await f.storage.upsertChargeSession(
      charge(TESLA_ID, Date.UTC(2026, 5, 11, 20), {
        latitude: HOME.lat,
        longitude: HOME.lon,
        geofenceId: HOME_ID,
        address: 'Home – Musterstr. 5',
      }),
    );
    const answer = await run(f, { car: 'Tesla Model Y' }, ['read:location']);
    expect(answer.items[0]).toMatchObject({ place: 'unnamed place' });
    // A hidden place's coordinates would give the place away, so they stay out too.
    for (const key of ['address', 'lat', 'lon']) expect(answer.items[0]).not.toHaveProperty(key);
    expect(JSON.stringify(answer)).not.toContain('Musterstr');
  });

  it('drops the address of a session in a hidden place even when the place was renamed', async () => {
    await f.storage.upsertChargeSession(
      charge(TESLA_ID, Date.UTC(2026, 5, 11, 20), {
        latitude: HOME.lat,
        longitude: HOME.lon,
        geofenceId: HOME_ID,
        address: 'Old name Lindenweg 7',
      }),
    );
    await f.storage.upsertChargeSession(
      charge(TESLA_ID, Date.UTC(2026, 5, 12, 20), {
        latitude: null,
        longitude: null,
        geofenceId: HOME_ID,
        address: 'Old name Lindenweg 7',
      }),
    );
    const answer = await run(f, { car: 'Tesla Model Y' }, ['read:location']);
    expect(JSON.stringify(answer)).not.toContain('Lindenweg');
  });

  it('replaces the real name of a place that has an AI name inside the address', async () => {
    await f.storage.upsertChargeSession(
      charge(TESLA_ID, Date.UTC(2026, 5, 11, 20), { address: 'Office · Berlin' }),
    );
    const answer = await run(f, { car: 'Tesla Model Y' }, ['read:location']);
    expect(answer.items[0]).toMatchObject({ place: 'Work', address: 'Work · Berlin' });
  });

  it('hides hidden place names in receipt file names and invoice numbers', async () => {
    await f.storage.upsertChargeSession(
      charge(TESLA_ID, Date.UTC(2026, 5, 11, 20), {
        receiptFilename: 'Home – Musterstr. 5 receipt.pdf',
        invoiceNumber: 'INV Home – Musterstr. 5',
      }),
    );
    const json = JSON.stringify(await run(f, { car: 'Tesla Model Y' }, ['read:receipts']));
    expect(json).not.toContain('Musterstr');
    expect(json).toContain('unnamed place receipt.pdf');
  });

  it('shows a normal address with read:location and no coordinates without it', async () => {
    await f.storage.upsertChargeSession(
      charge(TESLA_ID, Date.UTC(2026, 5, 11, 20), { address: 'Hauptstr. 1, Berlin' }),
    );
    const shared = await run(f, { car: 'Tesla Model Y' }, ['read:location']);
    expect(shared.items[0]).toMatchObject({ address: 'Hauptstr. 1, Berlin', lat: 52.5, lon: 13.3 });
    const plain = await run(f, { car: 'Tesla Model Y' });
    expect(plain.items[0]).not.toHaveProperty('address');
    expect(plain.items[0]).not.toHaveProperty('lat');
  });

  it('does not share coordinates that round into a hidden place', async () => {
    await f.storage.upsertGeofence({
      id: 'hidden-edge',
      name: 'Secret Edge',
      aiName: 'Dr Smith',
      hiddenFromAi: true,
      latitude: 48.13706,
      longitude: 11.575,
      radiusM: 50,
      createdAt: 1,
      updatedAt: 1,
    });
    // Away from the fixture's places. Raw point is ~50.1 m from center (outside), while
    // round(48.137511, 4) = 48.1375 (~48.9 m, inside).
    await f.storage.upsertChargeSession(
      charge(TESLA_ID, Date.UTC(2026, 5, 11, 20), {
        latitude: 48.137511,
        longitude: 11.575,
        geofenceId: null,
        address: null,
      }),
    );
    const answer = await run(f, { car: 'Tesla Model Y' }, ['read:location']);
    expect(answer.items[0]).not.toHaveProperty('lat');
    expect(answer.items[0]).not.toHaveProperty('lon');
  });

  it('never adds two currencies together', async () => {
    await f.storage.upsertChargeSession(charge(TESLA_ID, Date.UTC(2026, 5, 2), { cost: 10, currency: 'EUR' }));
    await f.storage.upsertChargeSession(charge(TESLA_ID, Date.UTC(2026, 5, 3), { cost: 5.5, currency: 'EUR' }));
    await f.storage.upsertChargeSession(
      charge(TESLA_ID, Date.UTC(2026, 5, 4), { cost: 20, currency: 'CHF', chargerType: 'dc', maxPowerKw: 150 }),
    );
    await f.storage.upsertChargeSession(
      charge(TESLA_ID, Date.UTC(2026, 5, 5), { cost: null, currency: null, energyAddedKwh: 5 }),
    );
    const answer = await run(f, { car: 'Tesla Model Y' });
    expect(answer.total_count).toBe(4);
    expect(answer.totals_by_currency).toEqual([
      { currency: 'CHF', sessions: 1, energy_kwh: 40.1, cost: 20 },
      { currency: 'EUR', sessions: 2, energy_kwh: 80.2, cost: 15.5 },
      { currency: null, sessions: 1, energy_kwh: 5, cost: null },
    ]);
  });

  it('does not add up costs whose currency is unknown', async () => {
    await f.storage.upsertChargeSession(charge(TESLA_ID, Date.UTC(2026, 5, 2), { cost: 10, currency: null }));
    await f.storage.upsertChargeSession(charge(TESLA_ID, Date.UTC(2026, 5, 3), { cost: 5, currency: null }));
    const answer = await run(f, { car: 'Tesla Model Y' });
    expect(answer.totals_by_currency).toMatchObject([{ currency: null, sessions: 2, cost: null }]);
  });

  it('says when the times of a session are approximate', async () => {
    await f.storage.upsertChargeSession(charge(TESLA_ID, Date.UTC(2026, 5, 2), { reconstructed: true }));
    expect((await run(f, { car: 'Tesla Model Y' })).items[0]).toMatchObject({ times_approximate: true });
  });

  it('returns empty totals for a car that never charged', async () => {
    const answer = await run(f, { car: 'New car' });
    expect(answer).toEqual({
      car: 'New car',
      from: '2026-06-01',
      to: '2026-06-30',
      totals_by_currency: [],
      total_count: 0,
      items: [],
    });
  });

  it('leaks nothing with every switch on', async () => {
    await f.storage.upsertChargeSession(
      charge(TESLA_ID, Date.UTC(2026, 5, 2), { notes: 'car 5YJYGDEE1MF000001', invoiceNumber: 'INV-1' }),
    );
    const answer = await run(f, { car: 'Tesla Model Y' }, [
      'read:notes',
      'read:location',
      'read:receipts',
      'share:times',
    ]);
    expect(leaksIn(JSON.stringify(answer), f.secrets)).toEqual([]);
  });
});
