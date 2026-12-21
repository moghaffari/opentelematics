import { isValidTimeZone, type StorageAdapter } from '@opentelematics/core';

export const TIME_ZONE_SETTING_KEY = 'app.time_zone';
export const DEFAULT_TIME_ZONE = 'UTC';

/** The owner's IANA time zone, used for local days and times. `UTC` when unset or invalid. */
export async function loadTimeZone(storage: Pick<StorageAdapter, 'getSetting'>): Promise<string> {
  const setting = await storage.getSetting(TIME_ZONE_SETTING_KEY);
  if (!setting) return DEFAULT_TIME_ZONE;
  try {
    const parsed = JSON.parse(setting.valueJson) as unknown;
    return typeof parsed === 'string' && isValidTimeZone(parsed) ? parsed : DEFAULT_TIME_ZONE;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}
