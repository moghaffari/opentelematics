import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TOOLS, listCars } from '../src/index.js';
import { createFixture, leaksIn, type Fixture } from './fixtures.js';

describe('list_cars', () => {
  let f: Fixture;
  beforeEach(async () => {
    f = await createFixture();
  });
  afterEach(() => f.close());

  it('is registered with the read:vehicles scope and no inputs', () => {
    expect(TOOLS.find((t) => t.name === 'list_cars')).toBe(listCars);
    expect(listCars.requiredScope).toBe('read:vehicles');
    expect(listCars.inputSchema).toEqual({ type: 'object', properties: {} });
  });

  it('lists every car with safe names and live status', async () => {
    const answer = await listCars.run({}, f.ctx());
    expect(answer).toEqual({
      cars: [
        {
          name: 'Tesla Model Y',
          make: 'Tesla',
          model: 'Model Y',
          year: 2024,
          charge_pct: 64,
          range_km: 302,
          state: 'charging',
          last_seen: '2026-07-01 afternoon',
        },
        {
          name: 'Blue EX40',
          make: 'Volvo',
          model: 'EX40',
          year: 2025,
          charge_pct: 81,
          range_km: 350,
          state: 'asleep',
          last_seen: '2026-07-01 afternoon',
        },
        {
          name: 'New car',
          make: 'Tesla',
          model: 'Model Y',
          year: 2024,
          charge_pct: null,
          range_km: null,
          state: 'offline',
          last_seen: null,
        },
      ],
    });
  });

  it('gives exact times with share:times', async () => {
    const answer = (await listCars.run({}, f.ctx(['share:times']))) as {
      cars: { last_seen: string | null }[];
    };
    expect(answer.cars[0]?.last_seen).toBe('2026-07-01T13:00+02:00');
  });

  it('leaks no ids, VINs or firmware', async () => {
    const json = JSON.stringify(await listCars.run({}, f.ctx(['share:times', 'read:location'])));
    expect(leaksIn(json, f.secrets)).toEqual([]);
  });
});
