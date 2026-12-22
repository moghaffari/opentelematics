/**
 * Time zone helpers built on Intl only. Used to turn the owner's local days
 * into exact UTC ranges and to show times in their zone.
 */

export type PartOfDay = 'night' | 'morning' | 'afternoon' | 'evening';

const HOUR_MS = 3_600_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClock(ms: number, timeZone: string): WallClock {
  const parts: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(ms))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour! % 24,
    minute: parts.minute!,
    second: parts.second!,
  };
}

/** The zone's offset from UTC at `ms`, in milliseconds (east positive). */
function offsetMs(ms: number, timeZone: string): number {
  const w = wallClock(ms, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

export function isValidTimeZone(tz: string): boolean {
  if (typeof tz !== 'string' || tz.length === 0 || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * The usual spelling of a time zone name (`europe/berlin` → `Europe/Berlin`), or null when it is
 * not a zone name. Bare offsets such as `+01:00` are refused: they ignore daylight saving.
 */
export function canonicalTimeZone(tz: string): string | null {
  if (!isValidTimeZone(tz) || /^[+-]/.test(tz)) return null;
  const resolved = new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone;
  // Intl may answer with an older alias (Asia/Calcutta), so keep the owner's name when it differs
  if (resolved === 'UTC' || resolved.toLowerCase() === tz.toLowerCase()) return resolved;
  if (tz !== tz.toLowerCase()) return tz;
  return tz.replace(/(^|[/_-])([a-z])/g, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

/** `YYYY-MM-DD` in the zone. */
export function localDate(ms: number, timeZone: string): string {
  const w = wallClock(ms, timeZone);
  return `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}`;
}

/**
 * The first instant of the local day `day` (`YYYY-MM-DD`). Exact across
 * daylight-saving changes, including zones where midnight itself is skipped.
 */
export function localDayStartMs(day: string, timeZone: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) throw new RangeError(`Invalid day: ${day}`);
  const date = new Date(0);
  date.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const guess = date.getTime();
  // Date rolls 2026-02-31 over to March; refuse days that do not exist.
  if (localDate(guess, 'UTC') !== day) throw new RangeError(`Invalid day: ${day}`);
  // Local midnight under the offset before and after it. When clocks go back over midnight both
  // are midnight that day, and the day starts at the first.
  const candidates = [guess - 12 * HOUR_MS, guess + 12 * HOUR_MS]
    .map((ms) => guess - offsetMs(ms, timeZone))
    .sort((a, b) => a - b);
  let start = guess - offsetMs(guess, timeZone);
  start =
    candidates.find((ms) => {
      const w = wallClock(ms, timeZone);
      return localDate(ms, timeZone) === day && w.hour === 0 && w.minute === 0;
    }) ?? guess - offsetMs(start, timeZone);
  if (localDate(start, timeZone) !== day) {
    // Midnight does not exist that day (clocks jump from 23:59 to 01:00): the
    // day starts at the jump, which is midnight under the offset before it.
    start = guess - offsetMs(start - 6 * HOUR_MS, timeZone);
  }
  return start;
}

/** `YYYY-MM-DDTHH:mm±HH:MM` in the zone. */
export function formatLocalTime(ms: number, timeZone: string): string {
  const offsetMinutes = Math.round(offsetMs(ms, timeZone) / 60_000);
  // The written offset has no seconds (some old zones do), so the time must follow the written one
  const w = wallClock(ms + offsetMinutes * 60_000, 'UTC');
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  return (
    `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** night before 05:00 and from 22:00, morning until 12:00, afternoon until 17:00, then evening. */
export function partOfDay(ms: number, timeZone: string): PartOfDay {
  const { hour } = wallClock(ms, timeZone);
  if (hour < 5 || hour >= 22) return 'night';
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}
