import { formatLocalTime, localDate, localDayStartMs, partOfDay } from '@opentelematics/core';
import type { McpToolContext } from './context.js';
import { ToolError } from './errors.js';

export const MAX_RANGE_DAYS = 366;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

function dayNumber(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const date = new Date(0);
  date.setUTCFullYear(y, m - 1, d);
  return Math.round(date.getTime() / DAY_MS);
}

function nextDay(day: string): string {
  return new Date((dayNumber(day) + 1) * DAY_MS).toISOString().slice(0, 10);
}

function dayStart(day: string, timeZone: string): number {
  try {
    return localDayStartMs(day, timeZone);
  } catch {
    throw new ToolError(`There is no day ${day}.`);
  }
}

/** Inclusive local days `from`..`to` as `[fromMs, toMs]`. */
export function parseRange(
  from: unknown,
  to: unknown,
  timeZone: string,
): { fromMs: number; toMs: number } {
  if (typeof from !== 'string' || typeof to !== 'string' || !DAY_PATTERN.test(from) || !DAY_PATTERN.test(to)) {
    throw new ToolError('Dates must look like YYYY-MM-DD.');
  }
  const fromMs = dayStart(from, timeZone);
  dayStart(to, timeZone);
  if (from > to) throw new ToolError('"from" is after "to".');
  if (dayNumber(to) - dayNumber(from) + 1 > MAX_RANGE_DAYS) {
    throw new ToolError(`A range can be at most ${MAX_RANGE_DAYS} days.`);
  }
  return { fromMs, toMs: dayStart(nextDay(to), timeZone) - 1 };
}

/** Exact local time with `share:times`, otherwise the day and part of day. */
export function formatWhen(ms: number, ctx: McpToolContext): string {
  if (ctx.scopes.has('share:times')) return formatLocalTime(ms, ctx.timeZone);
  return `${localDate(ms, ctx.timeZone)} ${partOfDay(ms, ctx.timeZone)}`;
}
