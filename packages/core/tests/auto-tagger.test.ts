import { describe, expect, it } from 'vitest';
import {
  evaluateAutoTagRules,
  type AutoTagRule,
  type Geofence,
} from '../src/index.js';

describe('evaluateAutoTagRules', () => {
  const geofences: Geofence[] = [
    {
      id: 'geo-home',
      name: 'Home',
      latitude: 37.7749,
      longitude: -122.4194,
      radiusM: 200,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'geo-office',
      name: 'Office',
      latitude: 37.7897,
      longitude: -122.4014,
      radiusM: 200,
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  const rules: AutoTagRule[] = [
    {
      id: 'rule-commute',
      name: 'Weekday Commute',
      tag: 'business',
      startGeofenceId: 'geo-home',
      endGeofenceId: 'geo-office',
      daysOfWeek: [1, 2, 3, 4, 5], // Mon-Fri
      startHour: 7,
      endHour: 11,
      priority: 10,
      enabled: true,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'rule-generic-home',
      name: 'Any Home Departure',
      tag: 'private',
      startGeofenceId: 'geo-home',
      endGeofenceId: null,
      daysOfWeek: null,
      startHour: null,
      endHour: null,
      priority: 1,
      enabled: true,
      createdAt: 2,
      updatedAt: 2,
    },
    {
      id: 'rule-night-shift',
      name: 'Overnight Callout',
      tag: 'business',
      startGeofenceId: null,
      endGeofenceId: 'geo-office',
      daysOfWeek: null,
      startHour: 22,
      endHour: 6, // wraps midnight
      priority: 20,
      enabled: true,
      createdAt: 3,
      updatedAt: 3,
    },
    {
      id: 'rule-disabled',
      name: 'Disabled Highest Priority',
      tag: 'private',
      startGeofenceId: null,
      endGeofenceId: null,
      daysOfWeek: null,
      startHour: null,
      endHour: null,
      priority: 100,
      enabled: false,
      createdAt: 4,
      updatedAt: 4,
    },
  ];

  it('matches higher-priority weekday commute rule over generic fallback', () => {
    // 2026-06-15 is a Monday, 08:30 UTC
    const result = evaluateAutoTagRules(
      {
        startedAt: Date.UTC(2026, 5, 15, 8, 30, 0),
        startLatitude: 37.7749,
        startLongitude: -122.4194,
        endLatitude: 37.7897,
        endLongitude: -122.4014,
      },
      geofences,
      rules,
    );
    expect(result).toEqual({
      tag: 'business',
      matchedRuleId: 'rule-commute',
      matchedRuleName: 'Weekday Commute',
    });
  });

  it('falls back to lower-priority rule on weekends when weekday constraint does not match', () => {
    // 2026-06-14 is a Sunday, 08:30 UTC
    const result = evaluateAutoTagRules(
      {
        startedAt: Date.UTC(2026, 5, 14, 8, 30, 0),
        startLatitude: 37.7749,
        startLongitude: -122.4194,
        endLatitude: 37.7897,
        endLongitude: -122.4014,
      },
      geofences,
      rules,
    );
    expect(result).toEqual({
      tag: 'private',
      matchedRuleId: 'rule-generic-home',
      matchedRuleName: 'Any Home Departure',
    });
  });

  it('supports overnight wrap-around hour ranges (22 → 6)', () => {
    // 23:30 UTC -> matches 22..6
    const lateNight = evaluateAutoTagRules(
      {
        startedAt: Date.UTC(2026, 5, 15, 23, 30, 0),
        startLatitude: 37.7749,
        startLongitude: -122.4194,
        endLatitude: 37.7897,
        endLongitude: -122.4014,
      },
      geofences,
      rules,
    );
    expect(lateNight?.matchedRuleId).toBe('rule-night-shift');

    // 02:15 UTC -> also matches 22..6
    const earlyMorning = evaluateAutoTagRules(
      {
        startedAt: Date.UTC(2026, 5, 16, 2, 15, 0),
        startLatitude: 37.7749,
        startLongitude: -122.4194,
        endLatitude: 37.7897,
        endLongitude: -122.4014,
      },
      geofences,
      rules,
    );
    expect(earlyMorning?.matchedRuleId).toBe('rule-night-shift');
  });

  it('returns null when no enabled rule matches', () => {
    const result = evaluateAutoTagRules(
      {
        startedAt: Date.UTC(2026, 5, 15, 14, 0, 0),
        startLatitude: 38.0,
        startLongitude: -122.0,
        endLatitude: 38.1,
        endLongitude: -122.1,
      },
      geofences,
      rules,
    );
    expect(result).toBeNull();
  });
});
