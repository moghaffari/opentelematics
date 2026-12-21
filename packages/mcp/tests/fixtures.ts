import type {
  ChargeSession,
  Drive,
  Geofence,
  ParkingSession,
  Vehicle,
} from '@opentelematics/core';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import type { McpToolContext } from '../src/index.js';

/** 2026-07-01 12:00 UTC. */
export const NOW = Date.UTC(2026, 6, 1, 12);
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export const TESLA_ID = '7c1e3f0a-1b2c-4d5e-8f90-a1b2c3d4e5f6';
export const VOLVO_ID = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';
export const EMPTY_ID = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';
export const TESLA_VIN = '5YJYGDEE1MF000001';
export const VOLVO_VIN = 'YV1XZK9V1N2000002';
export const TESLA_EXTERNAL = '1492931234567890';
export const VOLVO_EXTERNAL = 'volvo-ext-778899';
export const HOME_ID = 'f1e2d3c4-b5a6-4978-8a6b-5c4d3e2f1a0b';
export const OFFICE_ID = 'a9b8c7d6-e5f4-4a3b-9c2d-1e0f9a8b7c6d';
export const FIRMWARE = '2026.20.3.1';

/** Home is hidden from AI and its name holds the street address. */
export const HOME = { lat: 52.52, lon: 13.405 };
export const OFFICE = { lat: 52.5, lon: 13.3 };

function vehicle(id: string, extra: Partial<Vehicle>): Vehicle {
  return {
    id,
    providerId: 'tesla-fleet',
    externalId: id,
    vin: null,
    displayName: 'Car',
    make: 'Tesla',
    model: 'Model Y',
    year: 2024,
    capabilities: [],
    onlineState: 'online',
    state: 'parked',
    pollingProfile: 'frugal',
    pollingEnabled: true,
    lastSeenAt: NOW - HOUR,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

export function drive(vehicleId: string, startedAt: number, extra: Partial<Drive> = {}): Drive {
  return {
    id: crypto.randomUUID(),
    vehicleId,
    startedAt,
    endedAt: startedAt + 30 * 60_000,
    status: 'completed',
    startLatitude: HOME.lat,
    startLongitude: HOME.lon,
    startAddress: 'Home – Musterstr. 5',
    endLatitude: OFFICE.lat,
    endLongitude: OFFICE.lon,
    endAddress: 'Office',
    distanceKm: 12.345678,
    durationSec: 1800,
    startSoc: 80,
    endSoc: 77,
    energyUsedKwh: 2.123456,
    efficiencyWhPerKm: 172.0002,
    tag: 'untagged',
    notes: null,
    createdAt: startedAt,
    updatedAt: startedAt,
    ...extra,
  };
}

export function charge(
  vehicleId: string,
  startedAt: number,
  extra: Partial<ChargeSession> = {},
): ChargeSession {
  return {
    id: crypto.randomUUID(),
    vehicleId,
    startedAt,
    endedAt: startedAt + 2 * HOUR,
    status: 'completed',
    latitude: OFFICE.lat,
    longitude: OFFICE.lon,
    address: 'Office',
    geofenceId: OFFICE_ID,
    startSoc: 20,
    endSoc: 80,
    energyAddedKwh: 40.123456,
    maxPowerKw: 11.04,
    chargerType: 'ac',
    durationSec: 7200,
    cost: 12.3456,
    currency: 'EUR',
    tariffName: 'Work',
    tag: 'untagged',
    notes: null,
    invoiceNumber: null,
    createdAt: startedAt,
    updatedAt: startedAt,
    ...extra,
  };
}

export function parking(
  vehicleId: string,
  startedAt: number,
  hours: number,
  socLost: number,
  extra: Partial<ParkingSession> = {},
): ParkingSession {
  return {
    id: crypto.randomUUID(),
    vehicleId,
    startedAt,
    endedAt: startedAt + hours * HOUR,
    status: 'completed',
    latitude: HOME.lat,
    longitude: HOME.lon,
    address: 'Home – Musterstr. 5',
    geofenceId: HOME_ID,
    startSoc: 80,
    endSoc: 80 - socLost,
    socLost,
    durationSec: hours * 3600,
    sentryActive: false,
    asleepDurationSec: hours * 3600,
    createdAt: startedAt,
    updatedAt: startedAt,
    ...extra,
  };
}

export interface Fixture {
  storage: SqliteStorageAdapter;
  ctx(scopes?: string[], timeZone?: string): McpToolContext;
  /** Every id, VIN and external id in the database. */
  secrets: string[];
  close(): void;
}

/** Two cars with a little history, and an empty third car. */
export async function createFixture(): Promise<Fixture> {
  const driver = new NodeSqliteSqlDriver(':memory:');
  await runMigrations(driver);
  const storage = new SqliteStorageAdapter(driver);

  const places: Geofence[] = [
    {
      id: HOME_ID,
      name: 'Home – Musterstr. 5',
      latitude: HOME.lat,
      longitude: HOME.lon,
      radiusM: 150,
      hiddenFromAi: true,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: OFFICE_ID,
      name: 'Office',
      aiName: 'Work',
      latitude: OFFICE.lat,
      longitude: OFFICE.lon,
      radiusM: 150,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  for (const p of places) await storage.upsertGeofence(p);

  await storage.upsertVehicle(
    vehicle(TESLA_ID, {
      externalId: TESLA_EXTERNAL,
      vin: TESLA_VIN,
      displayName: `Tesla ${TESLA_EXTERNAL}`,
      state: 'charging',
      createdAt: 1,
    }),
  );
  await storage.upsertVehicle(
    vehicle(VOLVO_ID, {
      providerId: 'volvo',
      externalId: VOLVO_EXTERNAL,
      vin: VOLVO_VIN,
      displayName: 'Blue EX40',
      make: 'Volvo',
      model: 'EX40',
      year: 2025,
      state: 'asleep',
      onlineState: 'asleep',
      createdAt: 2,
    }),
  );
  await storage.upsertVehicle(
    vehicle(EMPTY_ID, { displayName: 'New car', lastSeenAt: null, state: 'offline', createdAt: 3 }),
  );

  await storage.saveSnapshot({
    vehicleId: TESLA_ID,
    timestamp: NOW - HOUR,
    source: 'poll',
    onlineState: 'online',
    battery: { soc: 64.4, rangeKm: 301.66 },
    location: { latitude: HOME.lat, longitude: HOME.lon },
    software: { version: FIRMWARE },
  });
  await storage.saveSnapshot({
    vehicleId: VOLVO_ID,
    timestamp: NOW - 2 * HOUR,
    source: 'poll',
    onlineState: 'asleep',
    battery: { soc: 81, rangeKm: 350 },
  });

  const secrets = [
    TESLA_ID,
    VOLVO_ID,
    EMPTY_ID,
    TESLA_VIN,
    VOLVO_VIN,
    TESLA_EXTERNAL,
    VOLVO_EXTERNAL,
    HOME_ID,
    OFFICE_ID,
    FIRMWARE,
  ];

  return {
    storage,
    secrets,
    ctx: (scopes = [], timeZone = 'Europe/Berlin') => ({
      storage,
      scopes: new Set(scopes),
      timeZone,
      now: NOW,
    }),
    close: () => driver.close(),
  };
}

const UUID_START = /[0-9a-f]{8}-[0-9a-f]{4}-/i;
const VIN_LIKE = /(?<![A-Za-z0-9])(?=[0-9]*[A-Z])[A-HJ-NPR-Z0-9]{17}(?![A-Za-z0-9])/;

/** Returns what leaked: ids, VINs, firmware, uuids or long decimals. */
export function leaksIn(json: string, secrets: readonly string[]): string[] {
  const found = secrets.filter((s) => json.includes(s));
  if (UUID_START.test(json)) found.push('uuid');
  if (VIN_LIKE.test(json)) found.push('vin-like');
  if (/\d\.\d{5,}/.test(json)) found.push('long decimal');
  return found;
}
