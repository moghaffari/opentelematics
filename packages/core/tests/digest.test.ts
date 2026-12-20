import { describe, expect, it } from 'vitest';
import { buildTelemetryDigest, type ChargeSession, type Drive } from '../src/index.js';

describe('WP-24 Weekly/Monthly Digest & Solar Correlation', () => {
  it('builds telemetry digest with business count, efficiency, and solar share', () => {
    const drives: Drive[] = [
      {
        id: 'd1',
        vehicleId: 'veh-1',
        startedAt: 1,
        endedAt: 2,
        status: 'completed',
        distanceKm: 100,
        durationSec: 3600,
        energyUsedKwh: 16,
        tag: 'business',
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
        durationSec: 1800,
        energyUsedKwh: 8,
        tag: 'private',
        createdAt: 3,
        updatedAt: 3,
      },
    ];

    const charges: ChargeSession[] = [
      {
        id: 'c1',
        vehicleId: 'veh-1',
        startedAt: 1,
        endedAt: 2,
        status: 'completed',
        energyAddedKwh: 30,
        maxPowerKw: 11,
        chargerType: 'ac',
        durationSec: 10800,
        cost: 2.5,
        currency: 'EUR',
        tag: 'private',
        solarSharePct: 80, // 24 kWh solar
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'c2',
        vehicleId: 'veh-1',
        startedAt: 3,
        endedAt: 4,
        status: 'completed',
        energyAddedKwh: 10,
        maxPowerKw: 11,
        chargerType: 'ac',
        durationSec: 3600,
        cost: 3.0,
        currency: 'EUR',
        tag: 'private',
        solarSharePct: 0, // 0 kWh solar
        createdAt: 3,
        updatedAt: 3,
      },
    ];

    const digest = buildTelemetryDigest({
      vehicle: { id: 'veh-1', displayName: 'Model Y' },
      periodLabel: 'Weekly',
      drives,
      charges,
      currency: 'EUR',
    });

    expect(digest.title).toBe('Model Y — Weekly Summary');
    expect(digest.message).toContain('150 km across 2 drives (1 business)');
    expect(digest.message).toContain('Solar share 60%');
    expect(digest.stats).toEqual({
      distanceKm: 150,
      driveCount: 2,
      businessDriveCount: 1,
      chargedKwh: 40,
      chargingCost: 5.5,
      solarChargedKwh: 24,
      solarSharePct: 60,
      avgEfficiencyWhKm: 160,
    });
  });
});
