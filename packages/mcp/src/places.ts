import { findMatchingGeofence, type Geofence } from '@opentelematics/core';
import { cleanText } from './text.js';

export const UNNAMED_PLACE = 'unnamed place';

/** The place's name for AI answers. Hidden places are "unnamed place". */
export function placeName(geofence: Geofence | null | undefined): string {
  if (!geofence || geofence.hiddenFromAi) return UNNAMED_PLACE;
  return cleanText(geofence.aiName) ?? cleanText(geofence.name) ?? UNNAMED_PLACE;
}

/** The name of the closest place containing the point, or "unnamed place". */
export function placeForPoint(
  lat: number | null | undefined,
  lon: number | null | undefined,
  geofences: readonly Geofence[],
): string {
  if (typeof lat !== 'number' || typeof lon !== 'number') return UNNAMED_PLACE;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return UNNAMED_PLACE;
  // A point inside any hidden place stays unnamed, even inside a bigger visible place.
  const hidden = geofences.filter((g) => g.hiddenFromAi);
  if (findMatchingGeofence(lat, lon, hidden)) return UNNAMED_PLACE;
  return placeName(findMatchingGeofence(lat, lon, geofences));
}
