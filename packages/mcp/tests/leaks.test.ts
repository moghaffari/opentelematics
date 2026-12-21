import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOOLS } from '../src/index.js';
import {
  DAY,
  HOME,
  HOME_ID,
  NOW,
  TESLA_ID,
  VOLVO_ID,
  VOLVO_VIN,
  charge,
  createFixture,
  drive,
  leaksIn,
  parking,
  type Fixture,
} from './fixtures.js';

const SWITCHES = ['read:location', 'read:notes', 'read:receipts', 'share:times'] as const;
const BASIC = ['read:vehicles', 'read:drives', 'read:charges', 'read:health', 'read:tax'];

/** A spot in no saved place, so it can only show up as coordinates or address. */
const LOOSE = { lat: 48.137154, lon: 11.576124 };
const NOTE = 'NOTE-MARKER';
const INVOICE = 'INV-MARKER';
const RECEIPT = 'RECEIPT-MARKER.pdf';

function combinations(): string[][] {
  const out: string[][] = [];
  for (let mask = 0; mask < 1 << SWITCHES.length; mask++) {
    out.push(SWITCHES.filter((_, i) => mask & (1 << i)));
  }
  return out;
}

describe('no tool leaks identifiers or unshared detail', () => {
  let f: Fixture;
  const sessionIds: string[] = [];

  beforeAll(async () => {
    f = await createFixture();
    // A car renamed to hold its own VIN.
    await f.storage.renameVehicle(VOLVO_ID, `EX40 ${VOLVO_VIN}`, NOW);

    for (const vehicleId of [TESLA_ID, VOLVO_ID]) {
      for (let i = 0; i < 3; i++) {
        const at = NOW - (i + 2) * DAY;
        const d = drive(vehicleId, at, {
          notes: `${NOTE} ${vehicleId}`,
          endLatitude: LOOSE.lat,
          endLongitude: LOOSE.lon,
          endAddress: 'Marienplatz 1, München',
          tag: i === 0 ? 'business' : 'untagged',
        });
        const c = charge(vehicleId, at + 6 * 3_600_000, {
          notes: NOTE,
          invoiceNumber: INVOICE,
          receiptFilename: RECEIPT,
          latitude: i === 0 ? HOME.lat : LOOSE.lat,
          longitude: i === 0 ? HOME.lon : LOOSE.lon,
          geofenceId: i === 0 ? HOME_ID : null,
          address: i === 0 ? 'Home – Musterstr. 5' : 'Marienplatz 1, München',
          currency: i === 2 ? 'CHF' : 'EUR',
        });
        const p = parking(vehicleId, at + 12 * 3_600_000, 9, 1.123456);
        await f.storage.upsertDrive(d);
        await f.storage.upsertChargeSession(c);
        await f.storage.upsertParkingSession(p);
        sessionIds.push(d.id, c.id, p.id);
      }
    }
  });
  afterAll(() => f.close());

  const argsFor = (tool: string, car: string): Record<string, unknown> => {
    if (tool === 'list_cars') return {};
    if (tool === 'get_battery') return { car, months: 12 };
    return { car, from: '2026-01-01', to: '2026-07-01', limit: 50 };
  };

  it('covers all five tools', () => {
    expect(TOOLS.map((t) => t.name)).toEqual([
      'list_cars',
      'get_drives',
      'get_charging',
      'get_battery',
      'get_spending',
    ]);
  });

  for (const switches of combinations()) {
    it(`with ${switches.join(', ') || 'no sharing switches'}`, async () => {
      const ctx = f.ctx([...BASIC, ...switches]);
      const secrets = [...f.secrets, ...sessionIds];
      for (const tool of TOOLS) {
        for (const car of ['Tesla Model Y', 'Volvo EX40', 'New car']) {
          const json = JSON.stringify(await tool.run(argsFor(tool.name, car), ctx));
          const where = `${tool.name} / ${car}`;
          expect(leaksIn(json, secrets), where).toEqual([]);
          expect(json, where).not.toContain('Musterstr');
          if (!switches.includes('read:location')) {
            expect(json, where).not.toMatch(/48\.13|11\.57|Marienplatz|"lat"|"lon"|_lat"|_lon"|address/);
          }
          if (!switches.includes('read:notes')) expect(json, where).not.toContain(NOTE);
          if (!switches.includes('read:receipts')) {
            expect(json, where).not.toContain(INVOICE);
            expect(json, where).not.toContain(RECEIPT);
          }
          if (!switches.includes('share:times')) expect(json, where).not.toMatch(/T\d\d:\d\d/);
        }
      }
    });
  }

  it('shows the shared detail when the switches are on', async () => {
    const ctx = f.ctx([...BASIC, ...SWITCHES]);
    const drives = JSON.stringify(await TOOLS[1]!.run(argsFor('get_drives', 'Volvo EX40'), ctx));
    const charging = JSON.stringify(await TOOLS[2]!.run(argsFor('get_charging', 'Volvo EX40'), ctx));
    expect(drives).toContain('48.1372');
    expect(drives).toContain(NOTE);
    expect(charging).toContain(INVOICE);
    expect(charging).toContain('Marienplatz');
  });
});
