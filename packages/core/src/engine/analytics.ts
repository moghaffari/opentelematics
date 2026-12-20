import type {
  CanonicalSnapshot,
  ChargeSession,
  Drive,
  MonthlyStatsEntry,
  ParkingSession,
  RangeTrendPoint,
  SoftwareHistoryEntry,
  VampireDrainSession,
  Vehicle,
  VehicleHealthReport,
} from '../types/canonical.js';

export interface VehicleHealthReportInput {
  vehicle: Pick<Vehicle, 'id' | 'odometerKm'>;
  snapshots: readonly CanonicalSnapshot[];
  drives: readonly Drive[];
  charges: readonly ChargeSession[];
  parkingSessions: readonly ParkingSession[];
}

function toMonthKey(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 7);
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Pure analytics computation for battery health, vampire drain,
 * monthly aggregates, lifetime totals, and software version history.
 */
export function computeVehicleHealthReport(
  input: VehicleHealthReportInput,
): VehicleHealthReport {
  const { vehicle, snapshots, drives, charges, parkingSessions } = input;

  const sortedSnapshots = [...snapshots].sort((a, b) => a.timestamp - b.timestamp);

  // 1. Battery health: 100%-normalized rated range trend (where soc >= 20)
  const rangeTrend: RangeTrendPoint[] = [];
  for (const snap of sortedSnapshots) {
    const soc = snap.battery?.soc;
    const rangeKm = snap.battery?.rangeKm;
    if (soc != null && soc >= 20 && rangeKm != null && rangeKm > 0) {
      rangeTrend.push({
        timestamp: snap.timestamp,
        estimatedFullRangeKm: round((rangeKm / soc) * 100, 1),
        soc,
      });
    }
  }
  const estimatedMaxRangeKm =
    rangeTrend.length > 0 ? rangeTrend[rangeTrend.length - 1]!.estimatedFullRangeKm : null;

  // 2. Vampire drain report from parking sessions
  const drainSessions: VampireDrainSession[] = [];
  let totalParkedHours = 0;
  let totalSocLost = 0;

  for (const session of parkingSessions) {
    const durationHours = round(Math.max(0, session.durationSec) / 3600, 2);
    const rawSocLost =
      session.socLost != null
        ? session.socLost
        : session.startSoc != null && session.endSoc != null
          ? session.startSoc - session.endSoc
          : 0;
    const socLost = round(Math.max(0, rawSocLost), 2);
    const socLostPer24h = durationHours > 0 ? round((socLost / durationHours) * 24, 2) : 0;

    totalParkedHours += durationHours;
    totalSocLost += socLost;

    drainSessions.push({
      id: session.id,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      durationHours,
      socLost,
      socLostPer24h,
      sentryActive: session.sentryActive,
    });
  }

  totalParkedHours = round(totalParkedHours, 2);
  totalSocLost = round(totalSocLost, 2);
  const avgSocLostPer24h =
    totalParkedHours > 0 ? round((totalSocLost / totalParkedHours) * 24, 2) : 0;

  // 3. Monthly & Lifetime statistics
  const monthMap = new Map<
    string,
    {
      distanceKm: number;
      energyUsedKwh: number;
      driveCount: number;
      chargedKwh: number;
      chargingCost: number;
      chargeCount: number;
    }
  >();

  const getMonthBucket = (month: string) => {
    let bucket = monthMap.get(month);
    if (!bucket) {
      bucket = {
        distanceKm: 0,
        energyUsedKwh: 0,
        driveCount: 0,
        chargedKwh: 0,
        chargingCost: 0,
        chargeCount: 0,
      };
      monthMap.set(month, bucket);
    }
    return bucket;
  };

  let totalDistanceKm = 0;
  let totalEnergyUsedKwh = 0;
  let latestOdometerKm: number | null = vehicle.odometerKm ?? null;

  for (const drive of drives) {
    const bucket = getMonthBucket(toMonthKey(drive.startedAt));
    const dist = Math.max(0, drive.distanceKm);
    const energy = Math.max(0, drive.energyUsedKwh ?? 0);
    bucket.distanceKm += dist;
    bucket.energyUsedKwh += energy;
    bucket.driveCount += 1;

    totalDistanceKm += dist;
    totalEnergyUsedKwh += energy;

    if (drive.endOdometerKm != null) {
      latestOdometerKm =
        latestOdometerKm == null
          ? drive.endOdometerKm
          : Math.max(latestOdometerKm, drive.endOdometerKm);
    }
  }

  let totalChargedKwh = 0;
  let totalChargingCost = 0;

  for (const charge of charges) {
    const bucket = getMonthBucket(toMonthKey(charge.startedAt));
    const kwh = Math.max(0, charge.energyAddedKwh);
    const cost = Math.max(0, charge.cost ?? 0);
    bucket.chargedKwh += kwh;
    bucket.chargingCost += cost;
    bucket.chargeCount += 1;

    totalChargedKwh += kwh;
    totalChargingCost += cost;
  }

  for (let i = sortedSnapshots.length - 1; i >= 0; i -= 1) {
    const odo = sortedSnapshots[i]?.drive?.odometerKm;
    if (odo != null) {
      latestOdometerKm = latestOdometerKm == null ? odo : Math.max(latestOdometerKm, odo);
      break;
    }
  }

  const monthlyStats: MonthlyStatsEntry[] = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, b]) => {
      const distanceKm = round(b.distanceKm, 2);
      const energyUsedKwh = round(b.energyUsedKwh, 2);
      const avgEfficiencyWhKm =
        distanceKm > 0 && energyUsedKwh > 0 ? round((energyUsedKwh * 1000) / distanceKm, 1) : null;
      return {
        month,
        distanceKm,
        energyUsedKwh,
        avgEfficiencyWhKm,
        driveCount: b.driveCount,
        chargedKwh: round(b.chargedKwh, 2),
        chargingCost: round(b.chargingCost, 2),
        chargeCount: b.chargeCount,
      };
    });

  totalDistanceKm = round(totalDistanceKm, 2);
  totalEnergyUsedKwh = round(totalEnergyUsedKwh, 2);
  const lifetimeEfficiencyWhKm =
    totalDistanceKm > 0 && totalEnergyUsedKwh > 0
      ? round((totalEnergyUsedKwh * 1000) / totalDistanceKm, 1)
      : null;

  // 4. Software version history
  const softwareMap = new Map<string, { firstTs: number; lastTs: number }>();
  for (const snap of sortedSnapshots) {
    const version = snap.software?.version?.trim();
    if (!version) continue;
    const existing = softwareMap.get(version);
    if (!existing) {
      softwareMap.set(version, { firstTs: snap.timestamp, lastTs: snap.timestamp });
    } else {
      existing.lastTs = Math.max(existing.lastTs, snap.timestamp);
    }
  }

  const softwareHistory: SoftwareHistoryEntry[] = Array.from(softwareMap.entries())
    .sort(([, a], [, b]) => a.firstTs - b.firstTs)
    .map(([version, range]) => ({
      version,
      firstSeenAt: new Date(range.firstTs).toISOString(),
      lastSeenAt: new Date(range.lastTs).toISOString(),
    }));

  return {
    vehicleId: vehicle.id,
    estimatedMaxRangeKm,
    rangeTrend,
    vampireDrain: {
      totalParkedHours,
      totalSocLost,
      avgSocLostPer24h,
      sessions: drainSessions,
    },
    monthlyStats,
    lifetime: {
      totalDrives: drives.length,
      totalDistanceKm,
      totalEnergyUsedKwh,
      avgEfficiencyWhKm: lifetimeEfficiencyWhKm,
      totalCharges: charges.length,
      totalChargedKwh: round(totalChargedKwh, 2),
      totalChargingCost: round(totalChargingCost, 2),
      latestOdometerKm: latestOdometerKm != null ? round(latestOdometerKm, 1) : null,
    },
    softwareHistory,
  };
}
