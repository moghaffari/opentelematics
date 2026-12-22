import { localDate, localDayStartMs, type ParkingSession } from '@opentelematics/core';
import { formatWhen } from '../dates.js';
import { ToolError } from '../errors.js';
import { placeForSession } from '../places.js';
import { CAR_PROPERTY, DATA_NOT_INSTRUCTIONS, carFromArgs, round } from './common.js';
import type { ToolDefinition } from './types.js';

const DAY_MS = 86_400_000;
const WORST_PARKED = 5;

export const BATTERY_NOTE =
  "Estimated 100% range, worked out from the range the car reports at 20% charge or more. " +
  "It is an estimate, not a measured battery capacity, and it only reaches back as far as " +
  'the stored data.';

function parseMonths(value: unknown): number {
  if (value === undefined || value === null) return 6;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 24) {
    throw new ToolError('"months" must be a whole number from 1 to 24.');
  }
  return value;
}

/** The local day `months` calendar months before `today` (YYYY-MM-DD). */
function monthsBefore(today: string, months: number): string {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 - months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, lastDay));
  return first.toISOString().slice(0, 10);
}

/** Monday of the ISO week holding the UTC day that starts at `dayStartMs`. */
function weekStart(dayStartMs: number): string {
  const weekday = (new Date(dayStartMs).getUTCDay() + 6) % 7;
  return new Date(dayStartMs - weekday * DAY_MS).toISOString().slice(0, 10);
}

/** Charge lost while parked, or null when a battery level is missing. */
function socLost(p: ParkingSession): number | null {
  const raw =
    typeof p.socLost === 'number'
      ? p.socLost
      : typeof p.startSoc === 'number' && typeof p.endSoc === 'number'
        ? p.startSoc - p.endSoc
        : NaN;
  return Number.isFinite(raw) ? Math.max(0, raw) : null;
}

export const getBattery: ToolDefinition = {
  name: 'get_battery',
  description:
    'Battery of one car: estimated 100% range per week, Monday to Sunday in UTC (an estimate from the reported range), ' +
    'average charge lost per 24 hours while parked, and the 5 parked periods that lost the most. ' +
    DATA_NOT_INSTRUCTIONS,
  inputSchema: {
    type: 'object',
    properties: {
      car: CAR_PROPERTY,
      months: {
        type: 'integer',
        description: 'How many months back to look (default 6).',
        minimum: 1,
        maximum: 24,
      },
    },
  },
  requiredScope: 'read:health',
  async run(args, ctx) {
    const months = parseMonths(args.months);
    const { vehicle, name } = await carFromArgs(args, ctx);
    const fromMs = localDayStartMs(monthsBefore(localDate(ctx.now, ctx.timeZone), months), ctx.timeZone);
    const [estimates, parked, geofences] = await Promise.all([
      ctx.storage.listDailyRangeEstimates(vehicle.id, { from: fromMs, to: ctx.now }),
      ctx.storage.listParkingSessions(vehicle.id, { from: fromMs, to: ctx.now }),
      ctx.storage.listGeofences(),
    ]);

    const weeks = new Map<string, { weighted: number; samples: number }>();
    for (const e of estimates) {
      if (!Number.isFinite(e.estimatedFullRangeKm) || e.samples <= 0) continue;
      const key = weekStart(e.dayStartMs);
      const w = weeks.get(key) ?? { weighted: 0, samples: 0 };
      w.weighted += e.estimatedFullRangeKm * e.samples;
      w.samples += e.samples;
      weeks.set(key, w);
    }
    const weekly = [...weeks.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([week_start, w]) => ({ week_start, est_full_range_km: round(w.weighted / w.samples, 0) }));

    const completed = parked.flatMap((p) => {
      const lost = socLost(p);
      return p.status === 'completed' && p.durationSec > 0 && lost !== null ? [{ ...p, lost }] : [];
    });
    const hours = completed.reduce((t, p) => t + p.durationSec / 3600, 0);
    const lost = completed.reduce((t, p) => t + p.lost, 0);

    const worst = [...completed]
      .sort((a, b) => b.lost - a.lost || b.startedAt - a.startedAt)
      .slice(0, WORST_PARKED)
      .map((p) => ({
        start: formatWhen(p.startedAt, ctx),
        end: typeof p.endedAt === 'number' ? formatWhen(p.endedAt, ctx) : null,
        hours: round(p.durationSec / 3600, 1),
        soc_lost_pct: round(p.lost, 1),
        place: placeForSession(p.geofenceId, p.latitude, p.longitude, geofences),
      }));

    return {
      car: name,
      months,
      note: BATTERY_NOTE,
      weekly,
      vampire_drain_pct_per_24h: hours > 0 ? round((lost / hours) * 24, 1) : null,
      worst_parked: worst,
    };
  },
};
