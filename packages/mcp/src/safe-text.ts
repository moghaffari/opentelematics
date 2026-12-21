import type { Geofence, Vehicle } from '@opentelematics/core';
import { maskPlaceNames } from './places.js';
import { cleanText } from './text.js';

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Cleans owner-written text (notes, invoice numbers, receipt names) for an answer:
 * `cleanText`, then every car's VIN, id and provider id become "[id]", and place names
 * are masked as in `maskPlaceNames`. A 16-digit provider id is too short for the
 * generic code filter, so the cars' own ids are removed by value.
 */
export function makeTextScrubber(
  vehicles: readonly Vehicle[],
  geofences: readonly Geofence[],
): (s: string | null | undefined) => string | null {
  const ids = vehicles
    .flatMap((v) => [v.vin, v.externalId, v.id])
    .map((id) => id?.trim())
    .filter((id): id is string => !!id && id.length >= 4)
    .sort((a, b) => b.length - a.length);
  const idPattern = ids.length ? new RegExp(ids.map(escapeRegExp).join('|'), 'gi') : null;
  return (s) => {
    const text = cleanText(s);
    if (!text) return null;
    const masked = maskPlaceNames(idPattern ? text.replace(idPattern, '[id]') : text, geofences);
    return masked.trim() || null;
  };
}
