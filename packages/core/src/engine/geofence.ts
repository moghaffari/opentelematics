import type { Geofence, Tariff, TouSlot } from '../types/canonical.js';
import { haversineDistanceM } from './state-machine.js';

/**
 * Returns true if `hour` (0..23) falls within `[startHour, endHour)`.
 * Supports overnight wrap-around when `startHour > endHour` (e.g. 22 → 6).
 */
export function isHourInRange(hour: number, startHour: number, endHour: number): boolean {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  const start = ((Math.floor(startHour) % 24) + 24) % 24;
  const end = endHour === 24 ? 24 : ((Math.floor(endHour) % 24) + 24) % 24;

  if (start === end) return true;
  if (start < end) {
    return h >= start && h < end;
  }
  // Overnight wrap (e.g. 22 → 6 means 22, 23, 0, 1, 2, 3, 4, 5)
  return h >= start || h < end;
}

function findTouRateAt(
  timestampMs: number,
  schedule: readonly TouSlot[],
  fallbackRate: number,
): number {
  const date = new Date(timestampMs);
  const day = date.getUTCDay();
  const hour = date.getUTCHours();

  for (const slot of schedule) {
    if (slot.daysOfWeek && slot.daysOfWeek.length > 0 && !slot.daysOfWeek.includes(day)) {
      continue;
    }
    if (isHourInRange(hour, slot.startHour, slot.endHour)) {
      return slot.costPerKwh;
    }
  }
  return fallbackRate;
}

/**
 * Finds the closest geofence containing `(lat, lon)` where distance <= `radiusM`.
 */
export function findMatchingGeofence(
  lat: number,
  lon: number,
  geofences: readonly Geofence[],
): Geofence | null {
  let closest: Geofence | null = null;
  let closestDistance = Number.POSITIVE_INFINITY;

  for (const geofence of geofences) {
    const distance = haversineDistanceM(lat, lon, geofence.latitude, geofence.longitude);
    if (distance <= geofence.radiusM && distance < closestDistance) {
      closest = geofence;
      closestDistance = distance;
    }
  }

  return closest;
}

/**
 * Finds a tariff matching the given `geofenceId`, or falls back to the default tariff
 * when `geofenceId === null` or no geofence-specific tariff is configured.
 */
export function findMatchingTariff(
  geofenceId: string | null,
  tariffs: readonly Tariff[],
): Tariff | null {
  if (tariffs.length === 0) return null;

  if (geofenceId !== null) {
    const byGeofence = tariffs.find((t) => t.geofenceId === geofenceId || t.id === geofenceId);
    if (byGeofence) return byGeofence;
  }

  const explicitDefault = tariffs.find((t) => t.isDefault === true);
  if (explicitDefault) return explicitDefault;

  const unassignedFallback = tariffs.find((t) => t.geofenceId == null);
  return unassignedFallback ?? null;
}

export interface CalculatedChargeCost {
  cost: number;
  currency: string;
  tariffName: string;
}

export interface ChargeCostOptions {
  /** Session start epoch ms (enables Time-of-Use pricing when `tariff.touSchedule` is set). */
  startedAt?: number;
  /** Session end epoch ms. */
  endedAt?: number;
}

const TOU_BUCKET_MS = 15 * 60 * 1000; // 15-minute sampling buckets
const MAX_TOU_SPAN_MS = 7 * 86_400_000; // Cap TOU sampling span to 7 days ([MED-02])

/**
 * Calculates charging session cost from energy added (kWh) and a tariff.
 * When `tariff.touSchedule` is non-empty and `opts.startedAt` is provided, computes
 * a time-weighted average `costPerKwh` across `[startedAt, endedAt ?? startedAt]`
 * using 15-minute buckets (falling back to `tariff.costPerKwh` for uncovered hours).
 */
export function calculateChargeCost(
  energyAddedKwh: number,
  tariff: Tariff,
  opts?: ChargeCostOptions,
): CalculatedChargeCost {
  const safeEnergy = Math.max(0, energyAddedKwh);
  let effectiveRate = tariff.costPerKwh;

  if (tariff.touSchedule && tariff.touSchedule.length > 0 && opts?.startedAt != null) {
    const start = opts.startedAt;
    const rawEnd = opts.endedAt != null && opts.endedAt > start ? opts.endedAt : start;
    const end = Math.min(rawEnd, start + MAX_TOU_SPAN_MS);

    if (end === start) {
      effectiveRate = findTouRateAt(start, tariff.touSchedule, tariff.costPerKwh);
    } else {
      let weightedSum = 0;
      let totalDuration = 0;
      let cursor = start;

      while (cursor < end) {
        const next = Math.min(end, cursor + TOU_BUCKET_MS);
        const dt = next - cursor;
        const midpoint = cursor + dt / 2;
        const rate = findTouRateAt(midpoint, tariff.touSchedule, tariff.costPerKwh);
        weightedSum += rate * dt;
        totalDuration += dt;
        cursor = next;
      }

      if (totalDuration > 0) {
        effectiveRate = weightedSum / totalDuration;
      }
    }
  }

  const cost = Number((safeEnergy * effectiveRate).toFixed(2));
  return {
    cost,
    currency: tariff.currency,
    tariffName: tariff.name,
  };
}
