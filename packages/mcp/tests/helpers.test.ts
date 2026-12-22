import { describe, expect, it } from 'vitest';
import type { Geofence, Vehicle } from '@opentelematics/core';
import { maskPlaceNames } from '../src/places.js';
import {
  ToolError,
  aiSafeVehicleName,
  cleanText,
  formatWhen,
  parseRange,
  placeForPoint,
  placeName,
  resolveCar,
  serializeAnswer,
  type McpToolContext,
} from '../src/index.js';

function car(id: string, displayName: string, extra: Partial<Vehicle> = {}): Vehicle {
  return {
    id,
    providerId: 'tesla-fleet',
    externalId: '1492931234567890',
    vin: '5YJYGDEE1MF000001',
    displayName,
    make: 'Tesla',
    model: 'Model Y',
    capabilities: [],
    onlineState: 'online',
    state: 'parked',
    pollingProfile: 'frugal',
    pollingEnabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

function place(id: string, name: string, extra: Partial<Geofence> = {}): Geofence {
  return {
    id,
    name,
    latitude: 52.52,
    longitude: 13.405,
    radiusM: 100,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

const ctx = (scopes: string[] = [], timeZone = 'Europe/Berlin'): McpToolContext => ({
  storage: {} as McpToolContext['storage'],
  scopes: new Set(scopes),
  timeZone,
  now: Date.UTC(2026, 11, 21),
});

describe('aiSafeVehicleName', () => {
  it('replaces a name that contains the external id with make and model', () => {
    const v = car('v1', 'Tesla 1492931234567890');
    expect(aiSafeVehicleName(v, [v])).toBe('Tesla Model Y');
  });

  it('replaces a name that contains a VIN with make and model', () => {
    const v = car('v1', 'My 5YJYGDEE1MF000001');
    expect(aiSafeVehicleName(v, [v])).toBe('Tesla Model Y');
    const other = car('v2', 'Car LRWYGCEK1NC000002', { vin: null, externalId: 'x' });
    expect(aiSafeVehicleName(other, [other])).toBe('Tesla Model Y');
  });

  it('replaces a name with a VIN split by a soft hyphen', () => {
    const v = car('v1', 'My 5YJYGDEE\u00AD0RF000009', { vin: null, externalId: 'x1' });
    expect(aiSafeVehicleName(v, [v])).toBe('Tesla Model Y');
  });

  it('keeps a plain name', () => {
    const v = car('v1', 'Blue Thunder');
    expect(aiSafeVehicleName(v, [v])).toBe('Blue Thunder');
  });

  it('keeps safe names unique against the other cars', () => {
    const a = car('a', 'Tesla Model Y');
    const b = car('b', 'Tesla 1492931234567890', { externalId: '1492931234567890', createdAt: 2 });
    expect(aiSafeVehicleName(b, [a, b])).toBe('Tesla Model Y (2)');
  });
});

describe('aiSafeVehicleName after cleaning', () => {
  it('keeps names unique when cleaning makes two names equal', () => {
    const a = car('a', 'Car 11111111-1111-4111-8111-111111111111', { externalId: 'x1', vin: null });
    const b = car('b', 'Car 22222222-2222-4222-8222-222222222222', { externalId: 'x2', vin: null, createdAt: 2 });
    const names = [aiSafeVehicleName(a, [a, b]), aiSafeVehicleName(b, [a, b])];
    expect(new Set(names).size).toBe(2);
    expect(resolveCar(names[1], [a, b]).id).toBe('b');
  });
});

describe('resolveCar', () => {
  const a = car('a', 'Blue Thunder');
  const b = car('b', 'Tesla 1492931234567890', { createdAt: 2 });

  it('finds a car by name, ignoring case and spaces', () => {
    expect(resolveCar('  blue   THUNDER ', [a, b]).id).toBe('a');
  });

  it('finds a car by its safe name', () => {
    expect(resolveCar('tesla model y', [a, b]).id).toBe('b');
  });

  it('uses the only car when no name is given', () => {
    expect(resolveCar(undefined, [a]).id).toBe('a');
  });

  it('asks for a name when there are several cars', () => {
    expect(() => resolveCar(undefined, [a, b])).toThrow(ToolError);
    expect(() => resolveCar(undefined, [a, b])).toThrow('Several cars; name one: Blue Thunder, Tesla Model Y');
  });

  it('lists the cars when the name is unknown, without leaking ids', () => {
    let message = '';
    try {
      resolveCar('Red', [a, b]);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toBe('No car called "Red". Cars: Blue Thunder, Tesla Model Y');
  });
});

describe('places', () => {
  it('uses the AI name when it is set', () => {
    expect(placeName(place('g', 'Home', { aiName: 'House' }))).toBe('House');
    expect(placeName(place('g', 'Home', { aiName: '  ' }))).toBe('Home');
  });

  it('says unnamed place for hidden or missing places', () => {
    expect(placeName(place('g', 'Home – Musterstr. 5', { hiddenFromAi: true }))).toBe('unnamed place');
    expect(placeName(null)).toBe('unnamed place');
  });

  it('names a point inside a place and the nearest one when they overlap', () => {
    const big = place('big', 'City', { radiusM: 5000 });
    const home = place('home', 'Home', { latitude: 52.5201, longitude: 13.4051 });
    expect(placeForPoint(52.5201, 13.4051, [big, home])).toBe('Home');
    expect(placeForPoint(52.53, 13.42, [big, home])).toBe('City');
    expect(placeForPoint(48.1, 11.5, [big, home])).toBe('unnamed place');
    expect(placeForPoint(null, undefined, [big, home])).toBe('unnamed place');
  });

  it('does not fall back to a bigger place when the point is in a hidden one', () => {
    const big = place('big', 'City', { radiusM: 5000 });
    const home = place('home', 'Home', { hiddenFromAi: true });
    expect(placeForPoint(52.52, 13.405, [big, home])).toBe('unnamed place');
  });

  it('masks both name and aiName for hidden places', () => {
    const clinic = place('clinic', '123 Clinic Rd', { aiName: 'Dr Smith', hiddenFromAi: true });
    expect(maskPlaceNames('Stop at 123 Clinic Rd to see Dr Smith', [clinic])).toBe(
      'Stop at unnamed place to see unnamed place',
    );
  });
});

describe('cleanText', () => {
  it('removes line breaks and control characters and cuts to 200 characters', () => {
    const out = cleanText('a\nb\u0007' + 'x'.repeat(300));
    expect(out).toHaveLength(200);
    expect(out).not.toMatch(/[\n\u0007]/);
  });

  it('hides VINs split by a soft hyphen, written in full-width letters, or grouped with spaces or dashes', () => {
    for (const text of [
      'car 5YJYGDEE\u00AD0RF000001',
      'car ５ＹＪＹＧＤＥＥ０ＲＦ０００００１',
      'VIN 5YJ YGDEE0 RF000001 ok',
      'car 5YJYGDEE0-RF000001',
    ]) {
      const out = cleanText(text) ?? '';
      expect(out.replace(/[^A-Z0-9]/g, ''), text).not.toContain('RF000001');
    }
    expect(cleanText('AC 11 KW DC 150 KW TESLA SUPERCHARGER')).toBe('AC 11 KW DC 150 KW TESLA SUPERCHARGER');
  });

  it('hides grouped VINs written in lower or mixed case', () => {
    for (const text of ['VIN 5yj ygdee0 rf000001 ok', 'car 5yj-ygdee0-rf000001', 'car 5Yj.yGdee0.Rf000001']) {
      const out = cleanText(text) ?? '';
      expect(out.toUpperCase().replace(/[^A-Z0-9]/g, ''), text).not.toContain('RF000001');
    }
  });

  it('cuts very long text early and still returns 200 characters', () => {
    expect(cleanText('ab '.repeat(500_000))).toHaveLength(200);
  });

  it('hides UUID-shaped ids typed into text', () => {
    expect(cleanText('see 7C1E3F0A-1b2c-4d5e-8f90-a1b2c3d4e5f6 now')).toBe('see [id] now');
  });

  it('hides VINs in lower case, with a prefix, or split by a zero-width space', () => {
    for (const text of ['my car 5yj3e1ea7jf000316', 'VIN5YJ3E1EA7JF000316', '5YJ3E1EA\u200B7JF000316']) {
      expect(cleanText(text), text).not.toMatch(/5yj3e1ea7jf000316/i);
    }
  });

  it('hides VINs and returns null for empty text', () => {
    expect(cleanText('car 5YJYGDEE1MF000001 ok')).toBe('car [VIN] ok');
    expect(cleanText(' \n ')).toBeNull();
    expect(cleanText(null)).toBeNull();
  });
});

describe('parseRange', () => {
  it('turns inclusive local days into a millisecond range', () => {
    expect(parseRange('2026-10-25', '2026-10-25', 'Europe/Berlin')).toEqual({
      fromMs: Date.UTC(2026, 9, 24, 22),
      toMs: Date.UTC(2026, 9, 25, 23) - 1,
    });
  });

  it('allows 366 days and refuses more', () => {
    expect(() => parseRange('2026-01-01', '2027-01-01', 'UTC')).not.toThrow();
    expect(() => parseRange('2026-01-01', '2027-01-03', 'UTC')).toThrow(ToolError);
  });

  it('refuses bad formats, impossible days and reversed ranges', () => {
    expect(() => parseRange('2026-1-01', '2026-01-02', 'UTC')).toThrow(ToolError);
    expect(() => parseRange(20260101, '2026-01-02', 'UTC')).toThrow(ToolError);
    expect(() => parseRange('2026-02-31', '2026-03-02', 'UTC')).toThrow(ToolError);
    expect(() => parseRange('2026-03-02', '2026-03-01', 'UTC')).toThrow(ToolError);
  });
});

describe('formatWhen', () => {
  const ms = Date.UTC(2026, 6, 1, 6, 30);
  it('gives the exact time with share:times', () => {
    expect(formatWhen(ms, ctx(['share:times']))).toBe('2026-07-01T08:30+02:00');
  });
  it('gives the day and part of day without it', () => {
    expect(formatWhen(ms, ctx())).toBe('2026-07-01 morning');
  });
});

describe('serializeAnswer', () => {
  it('keeps small answers as they are', () => {
    expect(JSON.parse(serializeAnswer({ items: [1, 2], total_count: 2 }))).toEqual({
      items: [1, 2],
      total_count: 2,
    });
  });

  it('drops items from the end to stay within 8 KB', () => {
    const items = Array.from({ length: 500 }, (_, i) => ({ i, text: 'ü'.repeat(100) }));
    const out = serializeAnswer({ total_count: 500, items });
    expect(new TextEncoder().encode(out).length).toBeLessThanOrEqual(8192);
    const parsed = JSON.parse(out) as { items: { i: number }[]; truncated: boolean };
    expect(parsed.truncated).toBe(true);
    expect(parsed.items.length).toBeGreaterThan(10);
    expect(parsed.items[0]?.i).toBe(0);
  });
});
