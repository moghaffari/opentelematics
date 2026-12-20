import { describe, expect, it } from 'vitest';
import {
  computeYearInReview,
  fuzzCoordinatesNearGeofences,
  type ChargeSession,
  type Drive,
  type Geofence,
  type RoadTrip,
} from '../src/index.js';

describe('WP-23 Share Link Fuzzing & Year in Review', () => {
  const geofences: Geofence[] = [
    {
      id: 'geo-home',
      name: 'Home',
      latitude: 37.7749,
      longitude: -122.4194,
      radiusM: 100,
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  it('fuzzes coordinates within fuzzRadiusM of any geofence so home/work is never leaked', () => {
    // ~220m north of Home -> within 500m fuzz radius
    const near = fuzzCoordinatesNearGeofences(37.7769, -122.4194, geofences, 500);
    expect(near).toEqual({
      latitude: null,
      longitude: null,
      fuzzed: true,
      fuzzedZoneName: 'Home',
    });

    // ~10km away -> preserved
    const far = fuzzCoordinatesNearGeofences(37.87, -122.4194, geofences, 500);
    expect(far).toEqual({
      latitude: 37.87,
      longitude: -122.4194,
      fuzzed: false,
      fuzzedZoneName: null,
    });
  });

  it('computes annual YearInReviewReport filtered to a single calendar year', () => {
    const mar2026 = Date.UTC(2026, 2, 15, 10, 0, 0);
    const jul2026 = Date.UTC(2026, 6, 20, 10, 0, 0);
    const dec2025 = Date.UTC(2025, 11, 20, 10, 0, 0);

    const drives: Drive[] = [
      {
        id: 'd-2025',
        vehicleId: 'veh-1',
        startedAt: dec2025,
        endedAt: dec2025 + 3600_000,
        status: 'completed',
        distanceKm: 500, // excluded (wrong year)
        durationSec: 3600,
        energyUsedKwh: 90,
        tag: 'private',
        createdAt: dec2025,
        updatedAt: dec2025,
      },
      {
        id: 'd-mar',
        vehicleId: 'veh-1',
        startedAt: mar2026,
        endedAt: mar2026 + 3600_000,
        status: 'completed',
        distanceKm: 120,
        durationSec: 3600,
        energyUsedKwh: 18,
        efficiencyWhPerKm: 150,
        tag: 'business',
        createdAt: mar2026,
        updatedAt: mar2026,
      },
      {
        id: 'd-jul',
        vehicleId: 'veh-1',
        startedAt: jul2026,
        endedAt: jul2026 + 7200_000,
        status: 'completed',
        distanceKm: 280,
        durationSec: 7200,
        energyUsedKwh: 50.4,
        efficiencyWhPerKm: 180,
        tag: 'private',
        createdAt: jul2026,
        updatedAt: jul2026,
      },
    ];

    const charges: ChargeSession[] = [
      {
        id: 'c1',
        vehicleId: 'veh-1',
        startedAt: mar2026,
        endedAt: mar2026 + 3600_000,
        status: 'completed',
        address: 'Home Wallbox',
        energyAddedKwh: 40,
        maxPowerKw: 11,
        chargerType: 'ac',
        durationSec: 3600,
        cost: 10,
        currency: 'EUR',
        tag: 'private',
        createdAt: mar2026,
        updatedAt: mar2026,
      },
      {
        id: 'c2',
        vehicleId: 'veh-1',
        startedAt: jul2026,
        endedAt: jul2026 + 3600_000,
        status: 'completed',
        address: 'Home Wallbox',
        energyAddedKwh: 35,
        maxPowerKw: 11,
        chargerType: 'ac',
        durationSec: 3600,
        cost: 8.75,
        currency: 'EUR',
        tag: 'private',
        createdAt: jul2026,
        updatedAt: jul2026,
      },
    ];

    const roadTrips: RoadTrip[] = [
      {
        id: 'trip-d-jul',
        startedAt: jul2026,
        endedAt: jul2026 + 7200_000,
        totalDistanceKm: 280,
        totalDriveDurationSec: 7200,
        totalChargeDurationSec: 0,
        totalEnergyUsedKwh: 50.4,
        totalChargingCost: 0,
        avgEfficiencyWhKm: 180,
        driveIds: ['d-jul'],
        chargeIds: [],
        stopCount: 0,
      },
    ];

    const report = computeYearInReview({
      vehicle: { id: 'veh-1' },
      year: 2026,
      drives,
      charges,
      roadTrips,
    });

    expect(report.year).toBe(2026);
    expect(report.totalDrives).toBe(2);
    expect(report.totalDistanceKm).toBe(400);
    expect(report.longestDrive?.id).toBe('d-jul');
    expect(report.mostEfficientDrive?.id).toBe('d-mar');
    expect(report.longestRoadTrip?.id).toBe('trip-d-jul');
    expect(report.topChargeLocation).toEqual({
      location: 'Home Wallbox',
      count: 2,
      totalKwh: 75,
    });
    expect(report.monthlyDistanceKm).toHaveLength(12);
    expect(report.monthlyDistanceKm[2]).toEqual({ month: '2026-03', distanceKm: 120 });
    expect(report.monthlyDistanceKm[6]).toEqual({ month: '2026-07', distanceKm: 280 });
  });
});
