import type { ServerDeps } from './types.js';

/**
 * Cron and timer ticks jitter by a few seconds, so a check is scheduled slightly early;
 * otherwise it would slip to the following tick. Short intervals get proportionally less.
 */
export function withTickTolerance(delayMs: number): number {
  return delayMs - Math.min(10_000, delayMs * 0.2);
}

export const ERROR_RETRY_MS = 60_000;

/** Persisted per vehicle, so it survives restarts and stateless Worker invocations. */
export interface PollSchedule {
  /** Earliest time of the next check of any kind. */
  nextCheckAt: number;
  /**
   * Cars need about 15 minutes without data requests to fall asleep. The online status alone
   * cannot reveal that an awake car has driven off, so one data check follows this window
   * instead of stopping forever. While set and in the future, only non-waking online-status
   * checks are allowed.
   */
  quietUntil: number | null;
  /** Position in the parked backoff sequence. */
  parkedPollAttempt: number;
}

const scheduleKey = (vehicleId: string) => `poll.schedule.${vehicleId}`;

const isTimestamp = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export async function loadPollSchedule(
  deps: Pick<ServerDeps, 'storage'>,
  vehicleId: string,
): Promise<PollSchedule | null> {
  const setting = await deps.storage.getSetting(scheduleKey(vehicleId));
  if (!setting) return null;
  try {
    const parsed = JSON.parse(setting.valueJson) as Partial<PollSchedule>;
    if (!isTimestamp(parsed.nextCheckAt)) return null;
    return {
      nextCheckAt: parsed.nextCheckAt,
      quietUntil: isTimestamp(parsed.quietUntil) ? parsed.quietUntil : null,
      parkedPollAttempt: isTimestamp(parsed.parkedPollAttempt) ? parsed.parkedPollAttempt : 0,
    };
  } catch {
    return null;
  }
}

export async function savePollSchedule(
  deps: Pick<ServerDeps, 'storage'>,
  vehicleId: string,
  schedule: PollSchedule,
  now: number,
): Promise<void> {
  await deps.storage.setSetting(scheduleKey(vehicleId), JSON.stringify(schedule), now);
}
