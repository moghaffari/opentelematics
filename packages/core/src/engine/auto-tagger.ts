import type { AutoTagRule, Drive, Geofence } from '../types/canonical.js';
import { findMatchingGeofence, isHourInRange } from './geofence.js';

export interface AutoTagMatch {
  tag: 'business' | 'private';
  matchedRuleId: string;
  matchedRuleName: string;
}

export type AutoTagDriveInput = Pick<
  Drive,
  'startedAt' | 'startLatitude' | 'startLongitude' | 'endLatitude' | 'endLongitude'
>;

/**
 * Evaluates enabled `AutoTagRule`s in descending `priority` order against a completed
 * (or in-progress) drive's start/end geofences, UTC weekday, and UTC hour range.
 */
export function evaluateAutoTagRules(
  drive: AutoTagDriveInput,
  geofences: readonly Geofence[],
  rules: readonly AutoTagRule[],
): AutoTagMatch | null {
  const enabledRules = rules
    .filter((r) => r.enabled)
    .sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt);

  if (enabledRules.length === 0) return null;

  const startGeo =
    drive.startLatitude != null && drive.startLongitude != null
      ? findMatchingGeofence(drive.startLatitude, drive.startLongitude, geofences)
      : null;

  const endGeo =
    drive.endLatitude != null && drive.endLongitude != null
      ? findMatchingGeofence(drive.endLatitude, drive.endLongitude, geofences)
      : null;

  const driveDate = new Date(drive.startedAt);
  const dayOfWeek = driveDate.getUTCDay();
  const hour = driveDate.getUTCHours();

  for (const rule of enabledRules) {
    if (rule.startGeofenceId !== null && startGeo?.id !== rule.startGeofenceId) {
      continue;
    }
    if (rule.endGeofenceId !== null && endGeo?.id !== rule.endGeofenceId) {
      continue;
    }
    if (
      rule.daysOfWeek !== null &&
      rule.daysOfWeek.length > 0 &&
      !rule.daysOfWeek.includes(dayOfWeek)
    ) {
      continue;
    }
    if (
      rule.startHour !== null &&
      rule.endHour !== null &&
      !isHourInRange(hour, rule.startHour, rule.endHour)
    ) {
      continue;
    }

    return {
      tag: rule.tag,
      matchedRuleId: rule.id,
      matchedRuleName: rule.name,
    };
  }

  return null;
}
