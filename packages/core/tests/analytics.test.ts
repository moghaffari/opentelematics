import { describe, expect, it } from 'vitest';
import {
  computeVehicleHealthReport,
  type CanonicalSnapshot,
  type ChargeSession,
  type Drive,
  type ParkingSession,
} from '../src/index.js';

describe('computeVehicleHealthReport', () => {
  it('computes range trend, vampire drain, monthly stats, lifetime totals, and software history', () => {
    const jan1 = Date.UTC(2026, 0, 10, 12, 0, 0);
    const jan2 = Date.UTC(2026, 0, 20, 12, 0, 0);
    const feb1 = Date.UTC(2026, 1, 5, 12, 0, 0);

    const snapshots: CanonicalSnapshot[] = [
      {
        vehicleId: 'veh-1',
        timestamp: jan1,
        source: 'poll',
        onlineState: 'online',
        battery: { soc: 15, rangeKm: 75 }, // ignored for rangeTrend (soc < 20)
        software: { version: '2025.44.25' },
      },
      {
        vehicleId: 'veh-1',
        timestamp: jan2,
        source: 'poll',
        onlineState: 'online',
        battery: { soc: 80, rangeKm: 400 }, // 100% normalized = 500 km
        drive: { odometerKm: 10200 },
        software: { version: '2025.44.25' },
      },
      {
        vehicleId: 'veh-1',
        timestamp: feb1,
        source: 'poll',
        onlineState: 'online',
        battery: { soc: 50, rangeKm: 245 }, // 100% normalized = 490 km
        drive: { odometerKm: 10550 },
        software: { version: '2026.2.6' },
      },
    ];

    const drives: Drive[] = [
      {
        id: 'd1',
        vehicleId: 'veh-1',
        startedAt: jan1,
        endedAt: jan1 + 3600_000,
        status: 'completed',
        distanceKm: 100,
        durationSec: 3600,
        energyUsedKwh: 18,
        endOdometerKm: 10100,
        tag: 'business',
        createdAt: jan1,
        updatedAt: jan1,
      },
      {
        id: 'd2',
        vehicleId: 'veh-1',
        startedAt: feb1,
        endedAt: feb1 + 1800_000,
        status: 'completed',
        distanceKm: 50,
        durationSec: 1800,
        energyUsedKwh: 10,
        endOdometerKm: 10550,
        tag: 'private',
        createdAt: feb1,
        updatedAt: feb1,
      },
    ];

    const charges: ChargeSession[] = [
      {
        id: 'c1',
        vehicleId: 'veh-1',
        startedAt: jan2,
        endedAt: jan2 + 3600_000,
        status: 'completed',
        energyAddedKwh: 40,
        maxPowerKw: 11,
        chargerType: 'ac',
        durationSec: 3600,
        cost: 8.5,
        currency: 'USD',
        tag: 'untagged',
        createdAt: jan2,
        updatedAt: jan2,
      },
    ];

    const parkingSessions: ParkingSession[] = [
      {
        id: 'p1',
        vehicleId: 'veh-1',
        startedAt: jan1 + 7200_000,
        endedAt: jan1 + 7200_000 + 24 * 3600_000,
        status: 'completed',
        startSoc: 70,
        endSoc: 67,
        socLost: 3,
        durationSec: 24 * 3600,
        sentryActive: true,
        asleepDurationSec: 0,
        createdAt: jan1,
        updatedAt: jan1,
      },
      {
        id: 'p2',
        vehicleId: 'veh-1',
        startedAt: feb1 + 3600_000,
        endedAt: feb1 + 3600_000 + 12 * 3600_000,
        status: 'completed',
        startSoc: 60,
        endSoc: 59.5,
        socLost: 0.5,
        durationSec: 12 * 3600,
        sentryActive: false,
        asleepDurationSec: 11 * 3600,
        createdAt: feb1,
        updatedAt: feb1,
      },
    ];

    const report = computeVehicleHealthReport({
      vehicle: { id: 'veh-1', odometerKm: 10500 },
      snapshots,
      drives,
      charges,
      parkingSessions,
    });

    expect(report.estimatedMaxRangeKm).toBe(490);
    expect(report.rangeTrend).toHaveLength(2);
    expect(report.rangeTrend[0]?.estimatedFullRangeKm).toBe(500);
    expect(report.rangeTrend[1]?.estimatedFullRangeKm).toBe(490);

    expect(report.vampireDrain.totalParkedHours).toBe(36);
    expect(report.vampireDrain.totalSocLost).toBe(3.5);
    expect(report.vampireDrain.avgSocLostPer24h).toBeCloseTo(2.33, 2);
    expect(report.vampireDrain.sessions[0]?.socLostPer24h).toBe(3);
    expect(report.vampireDrain.sessions[1]?.socLostPer24h).toBe(1);

    expect(report.monthlyStats).toHaveLength(2);
    expect(report.monthlyStats[0]).toMatchObject({
      month: '2026-01',
      distanceKm: 100,
      energyUsedKwh: 18,
      avgEfficiencyWhKm: 180,
      driveCount: 1,
      chargedKwh: 40,
      chargingCost: 8.5,
      chargeCount: 1,
    });
    expect(report.monthlyStats[1]).toMatchObject({
      month: '2026-02',
      distanceKm: 50,
      energyUsedKwh: 10,
      avgEfficiencyWhKm: 200,
      driveCount: 1,
      chargedKwh: 0,
      chargingCost: 0,
      chargeCount: 0,
    });

    expect(report.lifetime).toEqual({
      totalDrives: 2,
      totalDistanceKm: 150,
      totalEnergyUsedKwh: 28,
      avgEfficiencyWhKm: 186.7,
      totalCharges: 1,
      totalChargedKwh: 40,
      totalChargingCost: 8.5,
      latestOdometerKm: 10550,
    });

    expect(report.softwareHistory).toEqual([
      {
        version: '2025.44.25',
        firstSeenAt: new Date(jan1).toISOString(),
        lastSeenAt: new Date(jan2).toISOString(),
      },
      {
        version: '2026.2.6',
        firstSeenAt: new Date(feb1).toISOString(),
        lastSeenAt: new Date(feb1).toISOString(),
      },
    ]);
  });
});
