import type {
  ChargeSession,
  Drive,
  EfficiencyCell,
  Geofence,
  ParkingSession,
  RoadTrip,
  SentryCostReport,
  SentryCostZoneBreakdown,
  SpeedBand,
  TempBand,
} from '../types/canonical.js';
import { findMatchingGeofence } from './geofence.js';

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export interface GroupRoadTripsOptions {
  /** Maximum idle gap between consecutive drives/charges in hours (default 2). */
  maxGapHours?: number;
  /** Minimum combined distance in km to qualify as a road trip (default 50). */
  minTotalKm?: number;
}

type TimelineItem =
  | { kind: 'drive'; startedAt: number; endedAt: number; drive: Drive }
  | { kind: 'charge'; startedAt: number; endedAt: number; charge: ChargeSession };

/**
 * Stitches consecutive drives & charging stops separated by <= `maxGapHours`
 * where total distance >= `minTotalKm` into multi-leg `RoadTrip` summaries.
 */
export function groupRoadTrips(
  drives: readonly Drive[],
  charges: readonly ChargeSession[],
  opts: GroupRoadTripsOptions = {},
): RoadTrip[] {
  const maxGapMs = Math.max(0, opts.maxGapHours ?? 2) * 3_600_000;
  const minTotalKm = Math.max(0, opts.minTotalKm ?? 50);

  const items: TimelineItem[] = [
    ...drives.map((drive): TimelineItem => ({
      kind: 'drive',
      startedAt: drive.startedAt,
      endedAt: drive.endedAt ?? drive.startedAt + drive.durationSec * 1000,
      drive,
    })),
    ...charges.map((charge): TimelineItem => ({
      kind: 'charge',
      startedAt: charge.startedAt,
      endedAt: charge.endedAt ?? charge.startedAt + charge.durationSec * 1000,
      charge,
    })),
  ].sort((a, b) => a.startedAt - b.startedAt);

  if (items.length === 0) return [];

  const groups: TimelineItem[][] = [];
  let currentGroup: TimelineItem[] = [items[0]!];
  let currentEnd = items[0]!.endedAt;

  for (let i = 1; i < items.length; i += 1) {
    const item = items[i]!;
    if (item.startedAt - currentEnd <= maxGapMs) {
      currentGroup.push(item);
      currentEnd = Math.max(currentEnd, item.endedAt);
    } else {
      groups.push(currentGroup);
      currentGroup = [item];
      currentEnd = item.endedAt;
    }
  }
  groups.push(currentGroup);

  const trips: RoadTrip[] = [];
  for (const group of groups) {
    const driveIds: string[] = [];
    const chargeIds: string[] = [];
    let totalDistanceKm = 0;
    let totalDriveDurationSec = 0;
    let totalChargeDurationSec = 0;
    let totalEnergyUsedKwh = 0;
    let totalChargingCost = 0;
    let startedAt = Number.POSITIVE_INFINITY;
    let endedAt = 0;

    for (const item of group) {
      startedAt = Math.min(startedAt, item.startedAt);
      endedAt = Math.max(endedAt, item.endedAt);

      if (item.kind === 'drive') {
        driveIds.push(item.drive.id);
        totalDistanceKm += Math.max(0, item.drive.distanceKm);
        // A rebuilt drive's duration is only the gap between two checks.
        if (!item.drive.reconstructed) totalDriveDurationSec += Math.max(0, item.drive.durationSec);
        totalEnergyUsedKwh += Math.max(0, item.drive.energyUsedKwh ?? 0);
      } else {
        chargeIds.push(item.charge.id);
        if (!item.charge.reconstructed) {
          totalChargeDurationSec += Math.max(0, item.charge.durationSec);
        }
        totalChargingCost += Math.max(0, item.charge.cost ?? 0);
      }
    }

    if (driveIds.length === 0 || totalDistanceKm < minTotalKm) {
      continue;
    }

    const dist = round(totalDistanceKm, 2);
    const energy = round(totalEnergyUsedKwh, 2);
    const avgEfficiencyWhKm = dist > 0 && energy > 0 ? round((energy * 1000) / dist, 1) : null;

    trips.push({
      id: `trip-${driveIds[0]!}`,
      startedAt,
      endedAt,
      totalDistanceKm: dist,
      totalDriveDurationSec,
      totalChargeDurationSec,
      timesApproximate: group.some((item) =>
        item.kind === 'drive' ? item.drive.reconstructed : item.charge.reconstructed,
      ),
      totalEnergyUsedKwh: energy,
      totalChargingCost: round(totalChargingCost, 2),
      avgEfficiencyWhKm,
      driveIds,
      chargeIds,
      stopCount: chargeIds.length,
    });
  }

  return trips;
}

function classifyTempBand(tempC: number | null | undefined): TempBand {
  if (tempC == null || !Number.isFinite(tempC)) return 'unknown';
  if (tempC < 0) return '<0°C';
  if (tempC < 10) return '0–10°C';
  if (tempC <= 20) return '10–20°C';
  return '>20°C';
}

function classifySpeedBand(speedKmh: number): SpeedBand {
  if (speedKmh < 60) return '<60';
  if (speedKmh < 90) return '60–90';
  if (speedKmh <= 115) return '90–115';
  return '>115';
}

const TEMP_ORDER: readonly TempBand[] = ['<0°C', '0–10°C', '10–20°C', '>20°C', 'unknown'];
const SPEED_ORDER: readonly SpeedBand[] = ['<60', '60–90', '90–115', '>115'];

/**
 * Groups drives into outside temperature × average speed bands to visualize
 * real-world EV efficiency across weather and highway conditions.
 */
export function computeEfficiencyMatrix(drives: readonly Drive[]): EfficiencyCell[] {
  const buckets = new Map<
    string,
    {
      tempBand: TempBand;
      speedBand: SpeedBand;
      driveCount: number;
      totalDistanceKm: number;
      weightedEnergyWh: number;
      weightedDistanceKm: number;
    }
  >();

  for (const drive of drives) {
    // A rebuilt drive has no real speed, so it fits no speed band.
    if (drive.reconstructed) continue;
    const avgSpeed =
      drive.avgSpeedKmh != null && drive.avgSpeedKmh > 0
        ? drive.avgSpeedKmh
        : drive.durationSec > 0 && drive.distanceKm > 0
          ? (drive.distanceKm / drive.durationSec) * 3600
          : 0;

    const tempBand = classifyTempBand(drive.outsideTempAvgC);
    const speedBand = classifySpeedBand(avgSpeed);
    const key = `${tempBand}|${speedBand}`;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        tempBand,
        speedBand,
        driveCount: 0,
        totalDistanceKm: 0,
        weightedEnergyWh: 0,
        weightedDistanceKm: 0,
      };
      buckets.set(key, bucket);
    }

    const dist = Math.max(0, drive.distanceKm);
    bucket.driveCount += 1;
    bucket.totalDistanceKm += dist;

    if (drive.energyUsedKwh != null && drive.energyUsedKwh > 0 && dist > 0) {
      bucket.weightedEnergyWh += drive.energyUsedKwh * 1000;
      bucket.weightedDistanceKm += dist;
    } else if (drive.efficiencyWhPerKm != null && drive.efficiencyWhPerKm > 0 && dist > 0) {
      bucket.weightedEnergyWh += drive.efficiencyWhPerKm * dist;
      bucket.weightedDistanceKm += dist;
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => {
      const ti = TEMP_ORDER.indexOf(a.tempBand) - TEMP_ORDER.indexOf(b.tempBand);
      if (ti !== 0) return ti;
      return SPEED_ORDER.indexOf(a.speedBand) - SPEED_ORDER.indexOf(b.speedBand);
    })
    .map((b) => ({
      tempBand: b.tempBand,
      speedBand: b.speedBand,
      driveCount: b.driveCount,
      totalDistanceKm: round(b.totalDistanceKm, 2),
      avgEfficiencyWhKm:
        b.weightedDistanceKm > 0 ? round(b.weightedEnergyWh / b.weightedDistanceKm, 1) : null,
    }));
}

/**
 * Computes Sentry Mode vampire drain energy and cost totals with per-geofence breakdown.
 */
export function computeSentryCostReport(
  parkingSessions: readonly ParkingSession[],
  geofences: readonly Geofence[],
  weightedCostPerKwh: number,
  currency: string,
  batteryCapacityKwh = 75,
): SentryCostReport {
  const geoById = new Map(geofences.map((g) => [g.id, g]));
  const zoneMap = new Map<string, { hours: number; socLost: number }>();

  let totalSentryHours = 0;
  let totalSocLost = 0;

  for (const session of parkingSessions) {
    if (!session.sentryActive) continue;

    const hours = Math.max(0, session.durationSec) / 3600;
    const rawSocLost =
      session.socLost != null
        ? session.socLost
        : session.startSoc != null && session.endSoc != null
          ? session.startSoc - session.endSoc
          : 0;
    const socLost = Math.max(0, rawSocLost);

    let zoneName = 'Other';
    if (session.geofenceId && geoById.has(session.geofenceId)) {
      zoneName = geoById.get(session.geofenceId)!.name;
    } else if (session.latitude != null && session.longitude != null) {
      const matched = findMatchingGeofence(session.latitude, session.longitude, geofences);
      if (matched) zoneName = matched.name;
    }

    const existing = zoneMap.get(zoneName) ?? { hours: 0, socLost: 0 };
    existing.hours += hours;
    existing.socLost += socLost;
    zoneMap.set(zoneName, existing);

    totalSentryHours += hours;
    totalSocLost += socLost;
  }

  const safeCapacity = Math.max(0, batteryCapacityKwh);
  const safeRate = Math.max(0, weightedCostPerKwh);

  const byZone: SentryCostZoneBreakdown[] = Array.from(zoneMap.entries())
    .map(([zoneName, stats]) => {
      const kwhLost = (stats.socLost / 100) * safeCapacity;
      const estimatedCost = kwhLost * safeRate;
      return {
        zoneName,
        hours: round(stats.hours, 2),
        socLost: round(stats.socLost, 2),
        kwhLost: round(kwhLost, 2),
        estimatedCost: round(estimatedCost, 2),
      };
    })
    .sort((a, b) => b.estimatedCost - a.estimatedCost || b.hours - a.hours);

  const estimatedKwhLost = (totalSocLost / 100) * safeCapacity;
  const estimatedCost = estimatedKwhLost * safeRate;

  return {
    totalSentryHours: round(totalSentryHours, 2),
    totalSocLost: round(totalSocLost, 2),
    estimatedKwhLost: round(estimatedKwhLost, 2),
    estimatedCost: round(estimatedCost, 2),
    currency,
    byZone,
  };
}
