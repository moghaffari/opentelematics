import { POLLING_PRESETS, type PollingConfig, type Vehicle } from '@opentelematics/core';
import type { ServerDeps } from './types.js';

export const POLLING_SETTINGS_KEY = 'polling.settings';

export type PollingPresetId = keyof typeof POLLING_PRESETS;
export const POLLING_PRESET_IDS = Object.keys(POLLING_PRESETS) as PollingPresetId[];

export interface CustomIntervals {
  drivingIntervalSec: number;
  chargingIntervalSec: number;
  parkedCheckIntervalSec: number;
}
export type PollingChoice = { profile: PollingPresetId } | ({ profile: 'custom' } & CustomIntervals);

export interface PollingSettings {
  /** Applies to every vehicle without its own entry in `vehicles`. */
  default: PollingChoice;
  vehicles: Record<string, PollingChoice>;
}

type ConfigDeps = Pick<ServerDeps, 'storage' | 'runtime'>;

/** Cloudflare cron cannot fire more than once a minute. */
export function minIntervalSec(runtime: ServerDeps['runtime']): number {
  return runtime === 'cloudflare' ? 60 : 10;
}

/**
 * Parked checks: below 15 minutes a car may never fall asleep. The upper bound stays well
 * under the state machine's 6-hour limit for rebuilding activity between two checks.
 */
export function intervalLimits(runtime: ServerDeps['runtime']) {
  const min = minIntervalSec(runtime);
  return {
    drivingIntervalSec: { min, max: 600 },
    chargingIntervalSec: { min, max: 3600 },
    parkedCheckIntervalSec: { min: 900, max: 7200 },
  } satisfies Record<keyof CustomIntervals, { min: number; max: number }>;
}

/** Returns the validated choice, or a message describing what is wrong. */
export function parsePollingChoice(
  raw: unknown,
  runtime: ServerDeps['runtime'],
): PollingChoice | string {
  if (!raw || typeof raw !== 'object') return 'JSON object body required';
  const body = raw as Record<string, unknown>;
  const preset = POLLING_PRESET_IDS.find((id) => id === body.profile);
  if (preset) return { profile: preset };
  if (body.profile !== 'custom') {
    return `profile must be one of: ${[...POLLING_PRESET_IDS, 'custom'].join(', ')}`;
  }

  const limits = intervalLimits(runtime);
  const read = (key: keyof CustomIntervals): number | null => {
    const value = body[key];
    const { min, max } = limits[key];
    return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
      ? value
      : null;
  };
  const drivingIntervalSec = read('drivingIntervalSec');
  const chargingIntervalSec = read('chargingIntervalSec');
  const parkedCheckIntervalSec = read('parkedCheckIntervalSec');
  if (drivingIntervalSec === null || chargingIntervalSec === null || parkedCheckIntervalSec === null) {
    const ranges = Object.entries(limits).map(([key, { min, max }]) => `${key} ${min}-${max}`);
    return `Intervals must be whole seconds within: ${ranges.join(', ')}`;
  }
  return { profile: 'custom', drivingIntervalSec, chargingIntervalSec, parkedCheckIntervalSec };
}

export async function loadPollingSettings(deps: ConfigDeps): Promise<PollingSettings> {
  const settings: PollingSettings = { default: { profile: 'frugal' }, vehicles: {} };
  const stored = await deps.storage.getSetting(POLLING_SETTINGS_KEY);
  if (!stored) return settings;
  try {
    const parsed = JSON.parse(stored.valueJson) as Partial<PollingSettings>;
    // Parsed with the widest limits; buildPollingConfig applies this runtime's minimum
    const fallback = parsePollingChoice(parsed.default, 'node');
    if (typeof fallback !== 'string') settings.default = fallback;
    for (const [id, raw] of Object.entries(parsed.vehicles ?? {})) {
      const choice = parsePollingChoice(raw, 'node');
      if (typeof choice !== 'string') settings.vehicles[id] = choice;
    }
  } catch {
    // Corrupt setting: use the safe default
  }
  return settings;
}

/**
 * The vehicle's own choice, or `null` when it follows the default. Vehicles set to a
 * non-frugal preset before defaults existed keep it; `frugal` was the untouched initial value.
 */
export function getVehicleChoice(
  settings: PollingSettings,
  vehicle: Pick<Vehicle, 'id' | 'pollingProfile'>,
): PollingChoice | null {
  const own = settings.vehicles[vehicle.id];
  if (own) return own;
  return vehicle.pollingProfile === 'balanced' || vehicle.pollingProfile === 'detailed'
    ? { profile: vehicle.pollingProfile }
    : null;
}

export function buildPollingConfig(
  choice: PollingChoice,
  runtime: ServerDeps['runtime'],
): PollingConfig {
  const min = minIntervalSec(runtime);
  const base = POLLING_PRESETS[choice.profile === 'custom' ? 'detailed' : choice.profile];
  const merged: PollingConfig = { ...base, ...choice, parkedBackoffSec: [...base.parkedBackoffSec] };
  return {
    ...merged,
    drivingIntervalSec: Math.max(min, merged.drivingIntervalSec),
    chargingIntervalSec: Math.max(min, merged.chargingIntervalSec),
  };
}

export async function resolvePollingConfig(
  deps: ConfigDeps,
  vehicle: Vehicle,
): Promise<PollingConfig> {
  const settings = await loadPollingSettings(deps);
  return buildPollingConfig(getVehicleChoice(settings, vehicle) ?? settings.default, deps.runtime);
}

export async function savePollingSettings(
  deps: ConfigDeps,
  settings: PollingSettings,
  now: number,
): Promise<void> {
  await deps.storage.setSetting(POLLING_SETTINGS_KEY, JSON.stringify(settings), now);
}

/** Sets a vehicle's own choice; `null` makes it follow the default again. */
export async function setVehicleChoice(
  deps: ConfigDeps,
  vehicle: Vehicle,
  choice: PollingChoice | null,
  now: number,
): Promise<void> {
  const settings = await loadPollingSettings(deps);
  if (choice) settings.vehicles[vehicle.id] = choice;
  else delete settings.vehicles[vehicle.id];
  await savePollingSettings(deps, settings, now);

  // Keep the column in step: API clients read it, and a stale preset there would
  // otherwise count as the vehicle's own choice
  const pollingProfile = choice?.profile ?? 'frugal';
  if (vehicle.pollingProfile !== pollingProfile) {
    await deps.storage.upsertVehicle({ ...vehicle, pollingProfile, updatedAt: now });
  }
}
