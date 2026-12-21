import type { StorageAdapter } from '@opentelematics/core';

/** The read-only part of storage the tools may use. */
export type McpReadPort = Pick<
  StorageAdapter,
  | 'listVehicles'
  | 'getLatestSnapshot'
  | 'listDrives'
  | 'listChargeSessions'
  | 'listParkingSessions'
  | 'listGeofences'
  | 'listDailyRangeEstimates'
>;

export interface McpToolContext {
  storage: McpReadPort;
  /** Scopes of the calling token, for example `read:location`. */
  scopes: ReadonlySet<string>;
  /** IANA time zone for local days and times. */
  timeZone: string;
  now: number;
}
