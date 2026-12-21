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

/**
 * A stored street address for `read:location` answers. Null when it holds a
 * hidden place's name, because the poller copies place names into addresses.
 */
export function safeAddress(
  address: string | null | undefined,
  geofences: readonly Geofence[],
): string | null {
  const text = cleanText(address);
  if (!text) return null;
  const lower = text.toLowerCase();
  for (const g of geofences) {
    if (!g.hiddenFromAi) continue;
    for (const name of [g.name, g.aiName]) {
      const hidden = cleanText(name)?.toLowerCase();
      if (hidden && lower.includes(hidden)) return null;
    }
  }
  return text;
}

/** A session's place: its saved place, unless the point lies in a hidden one. */
export function placeForSession(
  geofenceId: string | null | undefined,
  lat: number | null | undefined,
  lon: number | null | undefined,
  geofences: readonly Geofence[],
): string {
  const saved = geofenceId ? geofences.find((g) => g.id === geofenceId) : undefined;
  if (!saved) return placeForPoint(lat, lon, geofences);
  if (typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon)) {
    if (findMatchingGeofence(lat, lon, geofences.filter((g) => g.hiddenFromAi))) return UNNAMED_PLACE;
  }
  return placeName(saved);
}
