import {
  containsVin,
  normalizeVehicleName,
  uniqueVehicleName,
  type Vehicle,
} from '@opentelematics/core';
import { ToolError } from './errors.js';
import { cleanText } from './text.js';

function containsId(name: string, id: string | null | undefined): boolean {
  const value = id?.trim();
  return !!value && value.length >= 4 && name.toLowerCase().includes(value.toLowerCase());
}

function isUnsafe(v: Vehicle): boolean {
  // cleanText normalises and strips invisible characters first, so a VIN split by a soft
  // hyphen or written in full-width letters still counts.
  const cleaned = cleanText(v.displayName) ?? '';
  return (
    containsVin(v.displayName) ||
    cleaned.includes('[VIN]') ||
    cleaned.includes('[id]') ||
    containsId(v.displayName, v.vin) ||
    containsId(v.displayName, v.externalId) ||
    containsId(v.displayName, v.id)
  );
}

function byAge(a: Vehicle, b: Vehicle): number {
  return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Every car's name as AI answers show it, keyed by car id. */
export function aiSafeVehicleNames(all: readonly Vehicle[]): Map<string, string> {
  const names = new Map<string, string>();
  const taken: string[] = [];
  const ordered = [...all].sort(byAge);
  for (const v of ordered) {
    const cleaned = cleanText(v.displayName);
    if (!isUnsafe(v) && cleaned) {
      // Cleaning can make two stored names equal (ids become [id], long names are cut).
      const name = uniqueVehicleName(cleaned, taken);
      names.set(v.id, name);
      taken.push(name);
    }
  }
  for (const v of ordered) {
    if (names.has(v.id)) continue;
    const base = cleanText([v.make, v.model].filter(Boolean).join(' ')) ?? 'Car';
    const name = uniqueVehicleName(base, taken);
    names.set(v.id, name);
    taken.push(name);
  }
  return names;
}

/**
 * The car's name, or `make model` when the name holds a VIN or an id.
 * Unique among `all`.
 */
export function aiSafeVehicleName(v: Vehicle, all: readonly Vehicle[]): string {
  return aiSafeVehicleNames(all.some((x) => x.id === v.id) ? all : [...all, v]).get(v.id) ?? '';
}

/** Finds the car the AI named, by its stored or safe name. */
export function resolveCar(input: string | undefined, vehicles: readonly Vehicle[]): Vehicle {
  const names = aiSafeVehicleNames(vehicles);
  const list = [...vehicles].sort(byAge).map((v) => names.get(v.id)).join(', ');
  const wanted = typeof input === 'string' ? input.trim() : '';
  if (!wanted) {
    if (vehicles.length === 1) return vehicles[0]!;
    if (vehicles.length === 0) throw new ToolError('No cars yet.');
    throw new ToolError(`Several cars; name one: ${list}`);
  }
  const key = normalizeVehicleName(wanted);
  const match =
    vehicles.find((v) => normalizeVehicleName(names.get(v.id) ?? '') === key) ??
    vehicles.find(
      (v) => !isUnsafe(v) && names.get(v.id) === cleanText(v.displayName) && normalizeVehicleName(v.displayName) === key,
    );
  if (match) return match;
  const shown = (cleanText(wanted) ?? '').slice(0, 80);
  throw new ToolError(`No car called "${shown}". Cars: ${list || 'none'}`);
}
