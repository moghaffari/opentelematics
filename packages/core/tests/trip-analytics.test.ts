import { describe, expect, it } from 'vitest';
import {
  computeEfficiencyMatrix,
  computeSentryCostReport,
  groupRoadTrips,
  type ChargeSession,
  type Drive,
  type Geofence,
  type ParkingSession,
} from '../src/index.js';

describe('WP-21 Trip Analytics (Road Trips, Efficiency Matrix, Sentry Cost)', () => {
  it('stitches consecutive drives and charging stops within maxGapHours into RoadTrips', () => {
    const t0 = Date.UTC(2026, 6, 1, 8, 0, 0);
    const drives: Drive[] = [
      {
        id: 'd1',
        vehicleId: 'veh-1',
        startedAt: t0,
        endedAt: t0 + 2 * 3_600_000, // 08:00 - 10:00
        status: 'completed',
        distanceKm: 180,
        durationSec: 7200,
        energyUsedKwh: 32,
        tag: 'private',
        createdAt: t0,
        updatedAt: t0,
      },
      {
        id: 'd2',
        vehicleId: 'veh-1',
        startedAt: t0 + 2.5 * 3_600_000, // 10:30 - 12:30 (after 25m supercharge)
        endedAt: t0 + 4.5 * 3_600_000,
        status: 'completed',
        distanceKm: 170,
        durationSec: 7200,
        energyUsedKwh: 31,
        tag: 'private',
        createdAt: t0,
        updatedAt: t0,
      },
      {
        id: 'd-short',
        vehicleId: 'veh-1',
        startedAt: t0 + 24 * 3_600_000, // next day, only 10 km -> excluded
        endedAt: t0 + 24.5 * 3_600_000,
        status: 'completed',
        distanceKm: 10,
        durationSec: 1800,
        energyUsedKwh: 2,
        tag: 'private',
        createdAt: t0,
        updatedAt: t0,
      },
    ];

    const charges: ChargeSession[] = [
      {
        id: 'c1',
        vehicleId: 'veh-1',
        startedAt: t0 + 2.05 * 3_600_000,
        endedAt: t0 + 2.45 * 3_600_000,
        status: 'completed',
        energyAddedKwh: 42,
        maxPowerKw: 180,
        chargerType: 'dc',
        durationSec: 1440,
        cost: 18.5,
        currency: 'EUR',
        tag: 'private',
        createdAt: t0,
        updatedAt: t0,
      },
    ];

    const trips = groupRoadTrips(drives, charges, { maxGapHours: 2, minTotalKm: 50 });
    expect(trips).toHaveLength(1);
    expect(trips[0]).toMatchObject({
      id: 'trip-d1',
      totalDistanceKm: 350,
      totalDriveDurationSec: 14400,
      totalChargeDurationSec: 1440,
      totalEnergyUsedKwh: 63,
      totalChargingCost: 18.5,
      avgEfficiencyWhKm: 180,
      driveIds: ['d1', 'd2'],
      chargeIds: ['c1'],
      stopCount: 1,
    });
  });

  it('builds outside temperature × average speed efficiency matrix', () => {
    const drives: Drive[] = [
      {
        id: 'd1',
        vehicleId: 'veh-1',
        startedAt: 1,
        endedAt: 2,
        status: 'completed',
        distanceKm: 100,
        durationSec: 3600,
        avgSpeedKmh: 100,
        outsideTempAvgC: -3,
        energyUsedKwh: 22,
        tag: 'untagged',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'd2',
        vehicleId: 'veh-1',
        startedAt: 3,
        endedAt: 4,
        status: 'completed',
        distanceKm: 50,
        durationSec: 3600,
        avgSpeedKmh: 50,
        outsideTempAvgC: 18,
        energyUsedKwh: 7.5,
        tag: 'untagged',
        createdAt: 3,
        updatedAt: 3,
      },
    ];

    const matrix = computeEfficiencyMatrix(drives);
    expect(matrix).toHaveLength(2);
    expect(matrix[0]).toEqual({
      tempBand: '<0°C',
      speedBand: '90–115',
      driveCount: 1,
      totalDistanceKm: 100,
      avgEfficiencyWhKm: 220,
    });
    expect(matrix[1]).toEqual({
      tempBand: '10–20°C',
      speedBand: '<60',
      driveCount: 1,
      totalDistanceKm: 50,
      avgEfficiencyWhKm: 150,
    });
  });

  it('computes Sentry Mode energy and cost breakdown per geofence', () => {
    const geofences: Geofence[] = [
      {
        id: 'geo-work',
        name: 'Office',
        latitude: 37.79,
        longitude: -122.4,
        radiusM: 200,
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const sessions: ParkingSession[] = [
      {
        id: 'p1',
        vehicleId: 'veh-1',
        startedAt: 1,
        endedAt: 2,
        status: 'completed',
        latitude: 37.79,
        longitude: -122.4,
        startSoc: 80,
        endSoc: 76,
        socLost: 4, // 4% of 75 kWh = 3.0 kWh @ 0.30 EUR = 0.90 EUR
        durationSec: 8 * 3600,
        sentryActive: true,
        asleepDurationSec: 0,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'p2',
        vehicleId: 'veh-1',
        startedAt: 3,
        endedAt: 4,
        status: 'completed',
        startSoc: 76,
        endSoc: 75,
        socLost: 1,
        durationSec: 10 * 3600,
        sentryActive: false, // ignored
        asleepDurationSec: 10 * 3600,
        createdAt: 3,
        updatedAt: 3,
      },
    ];

    const report = computeSentryCostReport(sessions, geofences, 0.3, 'EUR', 75);
    expect(report.totalSentryHours).toBe(8);
    expect(report.totalSocLost).toBe(4);
    expect(report.estimatedKwhLost).toBe(3);
    expect(report.estimatedCost).toBe(0.9);
    expect(report.byZone).toEqual([
      { zoneName: 'Office', hours: 8, socLost: 4, kwhLost: 3, estimatedCost: 0.9 },
    ]);
  });
});

describe('rebuilt drives in trip statistics', () => {
  const base = {
    vehicleId: 'veh-1',
    status: 'completed' as const,
    tag: 'private' as const,
    createdAt: 0,
    updatedAt: 0,
  };
  const t0 = Date.UTC(2026, 6, 1, 8);
  const observed: Drive = {
    ...base,
    id: 'seen',
    startedAt: t0,
    endedAt: t0 + 3_600_000,
    distanceKm: 100,
    durationSec: 3600,
    energyUsedKwh: 15,
    outsideTempAvgC: 20,
  };
  // 2 km in a 53-minute gap between two checks: the real drive was much shorter.
  const rebuilt: Drive = {
    ...base,
    id: 'rebuilt',
    startedAt: t0 + 3_700_000,
    endedAt: t0 + 3_700_000 + 53 * 60_000,
    distanceKm: 2,
    durationSec: 53 * 60,
    energyUsedKwh: 0.4,
    outsideTempAvgC: 20,
    reconstructed: true,
  };

  it('counts their distance but not their duration in a road trip', () => {
    const [trip] = groupRoadTrips([observed, rebuilt], [], { minTotalKm: 0 });
    expect(trip).toMatchObject({ totalDistanceKm: 102, totalDriveDurationSec: 3600 });
  });

  it('leaves them out of the speed and temperature matrix', () => {
    const cells = computeEfficiencyMatrix([observed, rebuilt]);
    expect(cells.reduce((n, c) => n + c.driveCount, 0)).toBe(1);
  });

  it('leaves rebuilt charges out of charging time and says when trip times are approximate', () => {
    const charge = {
      vehicleId: 'v', status: 'completed' as const, energyAddedKwh: 10, maxPowerKw: 0,
      chargerType: 'unknown' as const, tag: 'untagged' as const, createdAt: 0, updatedAt: 0,
      durationSec: 1200, startedAt: observed.startedAt, endedAt: observed.startedAt + 1_200_000,
    };
    const [trip] = groupRoadTrips(
      [observed],
      [{ ...charge, id: 'seen' }, { ...charge, id: 'rebuilt', durationSec: 9000, reconstructed: true }],
      { minTotalKm: 0 },
    );
    expect(trip!.totalChargeDurationSec).toBe(1200);
    expect(trip!.timesApproximate).toBe(true);
    expect(groupRoadTrips([observed], [], { minTotalKm: 0 })[0]!.timesApproximate).toBe(false);
  });
});
