import { describe, expect, it } from 'vitest';
import {
  calculateChargeCost,
  findMatchingGeofence,
  findMatchingTariff,
  type Geofence,
  type Tariff,
} from '../src/index.js';

describe('Geofence & Tariff Matching', () => {
  const geofences: Geofence[] = [
    {
      id: 'geo-home',
      name: 'Home',
      latitude: 37.7749,
      longitude: -122.4194,
      radiusM: 150,
      tariffId: 'tar-home',
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'geo-garage',
      name: 'Home Garage (Inner)',
      latitude: 37.77495,
      longitude: -122.4194,
      radiusM: 50,
      tariffId: 'tar-home',
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  const tariffs: Tariff[] = [
    {
      id: 'tar-home',
      name: 'Home Off-Peak',
      currency: 'USD',
      costPerKwh: 0.14,
      geofenceId: 'geo-home',
      isDefault: false,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'tar-default',
      name: 'Public Default',
      currency: 'USD',
      costPerKwh: 0.38,
      geofenceId: null,
      isDefault: true,
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  it('finds the closest matching geofence within radius', () => {
    const match = findMatchingGeofence(37.77495, -122.4194, geofences);
    expect(match?.id).toBe('geo-garage');

    // ~100m north: inside geo-home (150m) but outside geo-garage (50m)
    const outerMatch = findMatchingGeofence(37.7758, -122.4194, geofences);
    expect(outerMatch?.id).toBe('geo-home');

    // Far away -> null
    expect(findMatchingGeofence(38.0, -122.0, geofences)).toBeNull();
  });

  it('matches geofence-specific tariff or falls back to default tariff', () => {
    expect(findMatchingTariff('geo-home', tariffs)?.id).toBe('tar-home');
    expect(findMatchingTariff('geo-unknown', tariffs)?.id).toBe('tar-default');
    expect(findMatchingTariff(null, tariffs)?.id).toBe('tar-default');
  });

  it('calculates flat and Time-of-Use (TOU) charge session costs accurately', () => {
    const flatResult = calculateChargeCost(42.5, tariffs[0]!);
    expect(flatResult).toEqual({
      cost: 5.95,
      currency: 'USD',
      tariffName: 'Home Off-Peak',
    });

    const touTariff: Tariff = {
      id: 'tar-tou',
      name: 'Home TOU',
      currency: 'USD',
      costPerKwh: 0.3, // daytime fallback
      touSchedule: [
        { startHour: 22, endHour: 6, costPerKwh: 0.1 }, // overnight off-peak
        { startHour: 16, endHour: 21, costPerKwh: 0.5 }, // evening peak
      ],
      createdAt: 1,
      updatedAt: 1,
    };

    // 4-hour session: 04:00 -> 08:00 UTC (2h off-peak @ $0.10 + 2h daytime fallback @ $0.30 = avg $0.20/kWh)
    const splitResult = calculateChargeCost(40, touTariff, {
      startedAt: Date.UTC(2026, 5, 15, 4, 0, 0),
      endedAt: Date.UTC(2026, 5, 15, 8, 0, 0),
    });
    expect(splitResult).toEqual({
      cost: 8,
      currency: 'USD',
      tariffName: 'Home TOU',
    });

    // Pure evening peak: 17:00 -> 19:00 UTC (@ $0.50/kWh)
    const peakResult = calculateChargeCost(20, touTariff, {
      startedAt: Date.UTC(2026, 5, 15, 17, 0, 0),
      endedAt: Date.UTC(2026, 5, 15, 19, 0, 0),
    });
    expect(peakResult.cost).toBe(10);
  });
});
