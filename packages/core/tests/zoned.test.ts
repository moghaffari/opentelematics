import { describe, expect, it } from 'vitest';
import {
  canonicalTimeZone,
  formatLocalTime,
  isValidTimeZone,
  localDate,
  localDayStartMs,
  partOfDay,
} from '../src/time/zoned.js';

describe('zoned time helpers', () => {
  it('finds local midnight', () => {
    expect(localDayStartMs('2026-10-25', 'Europe/Berlin')).toBe(Date.UTC(2026, 9, 24, 22));
    expect(localDayStartMs('2026-07-01', 'UTC')).toBe(Date.UTC(2026, 6, 1));
  });

  it('finds local midnight after a daylight-saving change', () => {
    expect(localDayStartMs('2026-10-26', 'Europe/Berlin')).toBe(Date.UTC(2026, 9, 25, 23));
    expect(localDayStartMs('2026-03-30', 'America/New_York')).toBe(Date.UTC(2026, 2, 30, 4));
    // Southern hemisphere, end of daylight saving: needs the second offset pass.
    expect(localDayStartMs('2026-04-05', 'Pacific/Auckland')).toBe(Date.UTC(2026, 3, 4, 11));
    // Santiago skips midnight on 2026-09-06 (00:00 becomes 01:00): the day starts at 01:00 local.
    expect(localDayStartMs('2026-09-06', 'America/Santiago')).toBe(Date.UTC(2026, 8, 6, 4));
  });

  it('rejects days that do not exist', () => {
    for (const bad of ['2026-02-31', '2026-13-01', '2026-00-10', '2026-2-1']) {
      expect(() => localDayStartMs(bad, 'UTC')).toThrow(RangeError);
    }
    expect(localDayStartMs('2028-02-29', 'UTC')).toBe(Date.UTC(2028, 1, 29));
  });

  it('formats local times with the offset', () => {
    expect(formatLocalTime(Date.UTC(2026, 10, 3, 17, 42), 'Europe/Berlin')).toBe('2026-11-03T18:42+01:00');
    expect(formatLocalTime(Date.UTC(2026, 6, 1, 3, 5), 'America/Los_Angeles')).toBe('2026-06-30T20:05-07:00');
    expect(formatLocalTime(Date.UTC(2026, 0, 1, 0, 0), 'Asia/Kolkata')).toBe('2026-01-01T05:30+05:30');
    expect(formatLocalTime(Date.UTC(2026, 0, 1, 0, 0), 'UTC')).toBe('2026-01-01T00:00+00:00');
  });

  it('gives the local date', () => {
    expect(localDate(Date.UTC(2026, 9, 24, 22, 30), 'Europe/Berlin')).toBe('2026-10-25');
    expect(localDate(Date.UTC(2026, 9, 24, 22, 30), 'UTC')).toBe('2026-10-24');
  });

  it('names the part of the day at the boundaries', () => {
    // Berlin is UTC+1 in November.
    expect(partOfDay(Date.UTC(2026, 10, 3, 3, 59), 'Europe/Berlin')).toBe('night');
    expect(partOfDay(Date.UTC(2026, 10, 3, 4, 0), 'Europe/Berlin')).toBe('morning');
    expect(partOfDay(Date.UTC(2026, 10, 3, 11, 0), 'Europe/Berlin')).toBe('afternoon');
    expect(partOfDay(Date.UTC(2026, 10, 3, 16, 0), 'Europe/Berlin')).toBe('evening');
    expect(partOfDay(Date.UTC(2026, 10, 3, 21, 0), 'Europe/Berlin')).toBe('night');
  });

  it('checks time zone names', () => {
    expect(isValidTimeZone('Mars/Base')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone('Europe/Berlin')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
  });

  it('starts the day at the first midnight when clocks go back over midnight', () => {
    // Rome, 1979-09-30: 01:00 became 00:00, so midnight happened twice
    expect(localDayStartMs('1979-09-30', 'Europe/Rome')).toBe(Date.UTC(1979, 8, 29, 22));
  });

  it('writes a time and offset that match for old zones with seconds in their offset', () => {
    // Monrovia was at -00:44:30 until 1972
    const ms = Date.UTC(1960, 0, 1, 12, 0, 0);
    expect(Date.parse(formatLocalTime(ms, 'Africa/Monrovia'))).toBe(ms);
  });

  it('handles the hour after a skipped midnight', () => {
    const start = localDayStartMs('2026-09-06', 'America/Santiago');
    expect(formatLocalTime(start, 'America/Santiago')).toBe('2026-09-06T01:00-03:00');
    expect(formatLocalTime(start - 60_000, 'America/Santiago')).toBe('2026-09-05T23:59-04:00');
    expect(partOfDay(start, 'America/Santiago')).toBe('night');
  });

  it('writes zone names the usual way and refuses bare offsets', () => {
    expect(canonicalTimeZone('europe/berlin')).toBe('Europe/Berlin');
    expect(canonicalTimeZone('utc')).toBe('UTC');
    expect(canonicalTimeZone('asia/kolkata')).toBe('Asia/Kolkata');
    expect(canonicalTimeZone('+01:00')).toBeNull();
    expect(canonicalTimeZone('Mars/Base')).toBeNull();
  });
});
