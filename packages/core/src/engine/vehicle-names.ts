/** Longest name the dashboard accepts. */
export const MAX_VEHICLE_NAME_LENGTH = 80;

/**
 * Car names are how people (and AI assistants) refer to cars, so they must be
 * unique once case, spacing and Unicode look-alikes are ignored.
 */
export function normalizeVehicleName(name: string): string {
  return name.normalize('NFKC').replace(/\p{Cf}/gu, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Returns `desired`, or `desired (2)`, `desired (3)`, … whichever is free first. */
export function uniqueVehicleName(desired: string, takenNames: readonly string[]): string {
  const taken = new Set(takenNames.map(normalizeVehicleName));
  if (!taken.has(normalizeVehicleName(desired))) return desired;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const candidate = desired.slice(0, MAX_VEHICLE_NAME_LENGTH - suffix.length).trimEnd() + suffix;
    if (!taken.has(normalizeVehicleName(candidate))) return candidate;
  }
}
