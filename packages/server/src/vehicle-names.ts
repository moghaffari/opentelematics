import { uniqueVehicleName, type StorageAdapter } from '@opentelematics/core';

export const UNIQUE_NAMES_SETTING_KEY = 'vehicles.unique_names.v1';

/**
 * One-time migration: gives every car a unique display name. Older cars keep
 * their names; later duplicates (by `createdAt`, then `id`) get " (2)", " (3)"…
 * Returns how many cars were renamed.
 */
export async function ensureUniqueVehicleNames(
  storage: StorageAdapter,
  now: number = Date.now(),
): Promise<number> {
  if (await storage.getSetting(UNIQUE_NAMES_SETTING_KEY)) return 0;

  const vehicles = [...(await storage.listVehicles())].sort(
    (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const taken: string[] = [];
  let renamed = 0;
  for (const vehicle of vehicles) {
    const name = uniqueVehicleName(vehicle.displayName, taken);
    if (name !== vehicle.displayName) {
      await storage.renameVehicle(vehicle.id, name, now);
      renamed++;
    }
    taken.push(name);
  }

  await storage.setSetting(UNIQUE_NAMES_SETTING_KEY, JSON.stringify({ renamed, at: now }), now);
  return renamed;
}

/** A free name for a car being added for the first time. */
export async function freeVehicleName(
  storage: StorageAdapter,
  desired: string,
  selfId?: string,
): Promise<string> {
  const taken = (await storage.listVehicles())
    .filter((vehicle) => vehicle.id !== selfId)
    .map((vehicle) => vehicle.displayName);
  return uniqueVehicleName(desired, taken);
}
