/** Maps BMW CarData responses to OpenTelematics' brand-independent types. */

import type {
  CanonicalSnapshot,
  ChargeRecord,
  ChargingState,
  ChargingTelemetry,
  VehicleInfo,
} from '@opentelematics/core';

export interface BmwTelematicEntry {
  /** BMW sends numbers and booleans as text. */
  value?: string | null;
  unit?: string | null;
  /** When the car sent this value, which can be long ago. */
  timestamp?: string | null;
}

export type BmwTelematicData = Record<string, BmwTelematicEntry | null | undefined>;

export interface BmwBasicData {
  brand?: string | null;
  modelName?: string | null;
  constructionDate?: string | null;
  colourDescription?: string | null;
  propulsionType?: string | null;
  hvsMaxEnergyAbsolute?: string | number | null;
}

const EV = 'vehicle.drivetrain.electricEngine';
const BATTERY = 'vehicle.powertrain.electric.battery';
const GPS = 'vehicle.cabin.infotainment.navigation.currentLocation';
const DOOR = 'vehicle.cabin.door';
const WINDOW = 'vehicle.cabin.window';
const AXLE = 'vehicle.chassis.axle';

const KEY = {
  soc: 'vehicle.drivetrain.batteryManagement.header',
  socDisplayed: `${BATTERY}.stateOfCharge.displayed`,
  socTarget: `${BATTERY}.stateOfCharge.target`,
  range: `${EV}.kombiRemainingElectricRange`,
  odometer: 'vehicle.vehicle.travelledDistance',
  charging: `${EV}.charging.status`,
  power: `${BATTERY}.charging.power`,
  minutesToFull: `${EV}.charging.timeToFullyCharged`,
  voltage: `${EV}.charging.acVoltage`,
  current: `${EV}.charging.acAmpere`,
  phases: `${EV}.charging.phaseNumber`,
  plugged: 'vehicle.powertrain.tractionBattery.charging.port.anyPosition.isPlugged',
  port: 'vehicle.body.chargingPort.status',
  portDc: 'vehicle.body.chargingPort.dcStatus',
  latitude: `${GPS}.latitude`,
  longitude: `${GPS}.longitude`,
  heading: `${GPS}.heading`,
  altitude: `${GPS}.altitude`,
  lock: `${DOOR}.lock.status`,
  doorStatus: `${DOOR}.status`,
  trunk: 'vehicle.body.trunk.isOpen',
  hood: 'vehicle.body.hood.isOpen',
} as const;

const CORNERS = {
  fl: { seat: 'row1.driver', wheel: 'row1.wheel.left' },
  fr: { seat: 'row1.passenger', wheel: 'row1.wheel.right' },
  rl: { seat: 'row2.driver', wheel: 'row2.wheel.left' },
  rr: { seat: 'row2.passenger', wheel: 'row2.wheel.right' },
} as const;
type Corner = keyof typeof CORNERS;
const CORNER_IDS = Object.keys(CORNERS) as Corner[];

const doorKey = (c: Corner) => `${DOOR}.${CORNERS[c].seat}.isOpen`;
const windowKey = (c: Corner) => `${WINDOW}.${CORNERS[c].seat}.status`;
const tyreKey = (c: Corner) => `${AXLE}.${CORNERS[c].wheel}.tire.pressure`;
const tyreTargetKey = (c: Corner) => `${tyreKey(c)}Target`;

/** Every field the app asks BMW for. Changing this needs a new container name. */
export const BMW_DESCRIPTORS: readonly string[] = [
  ...Object.values(KEY),
  ...CORNER_IDS.flatMap((c) => [doorKey(c), windowKey(c), tyreKey(c), tyreTargetKey(c)]),
];

/** Enough for charge, distance and place; used when BMW no longer accepts one of the others. */
export const BMW_ESSENTIAL_DESCRIPTORS: readonly string[] = [
  KEY.soc,
  KEY.range,
  KEY.odometer,
  KEY.charging,
  KEY.port,
  KEY.latitude,
  KEY.longitude,
];

/** Below this share of the recommended pressure a tyre counts as low. */
const LOW_TYRE_RATIO = 0.8;
const KM_PER_MILE = 1.609344;

const round2 = (value: number) => Math.round(value * 100) / 100;

function timeOf(entry: BmwTelematicEntry | null | undefined): number | null {
  const ms = Date.parse(entry?.timestamp ?? '');
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/** A value as upper-case text, or undefined for BMW's placeholders. */
function text(data: BmwTelematicData, key: string): string | undefined {
  const raw = data[key]?.value;
  if (raw === null || raw === undefined) return undefined;
  const value = String(raw).trim().toUpperCase().replace(/^ASN_/, '');
  return ['', '-NA-', 'NA', 'NULL', 'INVALID', 'UNKNOWN', 'ISUNKNOWN'].includes(value)
    ? undefined
    : value;
}

function number(data: BmwTelematicData, key: string): number | undefined {
  const value = text(data, key);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function nonNegative(data: BmwTelematicData, key: string): number | undefined {
  const value = number(data, key);
  return value !== undefined && value >= 0 ? value : undefined;
}

function distanceKm(data: BmwTelematicData, key: string): number | undefined {
  const value = nonNegative(data, key);
  if (value === undefined) return undefined;
  const isMiles = /^mi/i.test(data[key]?.unit?.trim() ?? '');
  return round2(isMiles ? value * KM_PER_MILE : value);
}

/** Yes/no fields arrive as true/false or as OPEN/CLOSED, depending on the car. */
function flag(data: BmwTelematicData, key: string): boolean | undefined {
  switch (text(data, key)) {
    case 'TRUE':
    case 'ISTRUE':
    case 'OPEN':
    case 'INTERMEDIATE':
    case 'CONNECTED':
      return true;
    case 'FALSE':
    case 'ISFALSE':
    case 'CLOSED':
    case 'DISCONNECTED':
      return false;
    default:
      return undefined;
  }
}

/** Of several fields with the same meaning, the one the car sent last. */
function newest<T>(
  data: BmwTelematicData,
  keys: readonly string[],
  read: (data: BmwTelematicData, key: string) => T | undefined,
): T | undefined {
  return keys
    .map((key) => ({ value: read(data, key), time: timeOf(data[key]) ?? 0 }))
    .filter((entry) => entry.value !== undefined)
    .sort((a, b) => b.time - a.time)[0]?.value;
}

function byCorner<T>(read: (corner: Corner) => T | undefined): Partial<Record<Corner, T>> | undefined {
  const entries = CORNER_IDS.map((c) => [c, read(c)] as const).filter(([, v]) => v !== undefined);
  return entries.length > 0 ? (Object.fromEntries(entries) as Partial<Record<Corner, T>>) : undefined;
}

function chargingState(status: string | undefined, plugged: boolean | undefined): ChargingState {
  // The charging status can go stale, so an unplugged cable decides
  if (plugged === false) return 'disconnected';
  switch (status) {
    case 'CHARGINGACTIVE':
      return 'charging';
    case 'INITIALIZATION':
      return 'starting';
    case 'CHARGINGENDED':
      return 'complete';
    case 'CHARGINGPAUSED':
    case 'CHARGINGINTERRUPTED':
      return 'stopped';
    case 'CHARGINGERROR':
    case 'CHARGINGDISRUPTED':
      return 'no_power';
    case 'NOCHARGING':
      return plugged ? 'stopped' : 'disconnected';
    default:
      return plugged ? 'stopped' : 'unknown';
  }
}

function mapCharging(data: BmwTelematicData): ChargingTelemetry | undefined {
  const status = text(data, KEY.charging);
  const plugged = newest(data, [KEY.plugged, KEY.port], flag);
  if (status === undefined && plugged === undefined) return undefined;

  const state = chargingState(status, plugged);
  const charging: ChargingTelemetry = {
    state,
    chargeLimitSoc: nonNegative(data, KEY.socTarget),
    portOpen: plugged,
    portLatched: plugged,
  };
  // Outside a charge these are left over from the last one
  if (state === 'charging' || state === 'starting') {
    const watts = nonNegative(data, KEY.power);
    const phases = Number(text(data, KEY.phases)?.match(/^([123])-PHASE/)?.[1]);
    charging.powerKw = watts === undefined ? undefined : round2(watts / 1000);
    charging.minutesToFull = nonNegative(data, KEY.minutesToFull);
    charging.voltage = nonNegative(data, KEY.voltage);
    charging.currentA = nonNegative(data, KEY.current);
    charging.phases = phases || undefined;
    charging.fastChargerPresent = flag(data, KEY.portDc);
  }
  return charging;
}

function isLocked(data: BmwTelematicData, key: string): boolean | undefined {
  switch (text(data, key)) {
    case 'SECURED':
    case 'LOCKED':
      return true;
    case 'UNLOCKED':
    case 'SELECTIVE-LOCKED':
    case 'SELECTIVELOCKED':
      return false;
    default:
      return undefined;
  }
}

/**
 * Builds a snapshot from the latest values BMW holds. `timestamp` is when we asked;
 * `extensions.reportedAt` is when the car last sent any of these values.
 *
 * Driving is deliberately not reported: checks are too far apart to time a drive, so drives are
 * rebuilt from the odometer instead.
 */
export function mapBmwTelematicsToSnapshot(
  vehicleId: string,
  data: BmwTelematicData,
  now: number,
): CanonicalSnapshot {
  const soc = newest(data, [KEY.soc, KEY.socDisplayed], nonNegative);
  const odometerKm = distanceKm(data, KEY.odometer);
  const latitude = number(data, KEY.latitude);
  const longitude = number(data, KEY.longitude);
  const pressureBar = byCorner((c) => {
    const kPa = nonNegative(data, tyreKey(c));
    return kPa ? round2(kPa / 100) : undefined;
  });
  const reportedTimes = Object.values(data)
    .map(timeOf)
    .filter((t): t is number => t !== null);

  return {
    vehicleId,
    timestamp: now,
    source: 'poll',
    onlineState: 'online',
    battery:
      soc === undefined
        ? undefined
        : { soc: round2(Math.min(100, soc)), rangeKm: distanceKm(data, KEY.range) },
    charging: mapCharging(data),
    drive: odometerKm === undefined ? undefined : { odometerKm },
    location:
      latitude !== undefined &&
      longitude !== undefined &&
      Math.abs(latitude) <= 90 &&
      Math.abs(longitude) <= 180
        ? {
            latitude,
            longitude,
            heading: number(data, KEY.heading),
            elevationM: number(data, KEY.altitude),
            gpsTimestamp: timeOf(data[KEY.latitude]) ?? undefined,
          }
        : undefined,
    closures: {
      locked: newest(data, [KEY.lock, KEY.doorStatus], isLocked),
      doorsOpen: byCorner((c) => flag(data, doorKey(c))),
      windowsOpen: byCorner((c) => flag(data, windowKey(c))),
      trunkOpen: flag(data, KEY.trunk),
      frunkOpen: flag(data, KEY.hood),
    },
    tires: pressureBar && {
      pressureBar,
      warning: CORNER_IDS.some((c) => {
        const actual = nonNegative(data, tyreKey(c));
        const target = nonNegative(data, tyreTargetKey(c));
        return Boolean(actual && target && actual < target * LOW_TYRE_RATIO);
      }),
    },
    extensions: {
      provider: 'bmw-cardata',
      reportedAt: reportedTimes.length > 0 ? Math.max(...reportedTimes) : undefined,
    },
  };
}

export function mapBmwBasicDataToInfo(vin: string, basic: BmwBasicData): VehicleInfo {
  const make = basic.brand?.trim() || 'BMW';
  const model = basic.modelName?.trim() || null;
  const year = Number(basic.constructionDate?.match(/\b(?:19|20)\d{2}\b/)?.[0]) || null;
  const capacity = Number(basic.hvsMaxEnergyAbsolute);
  return {
    externalId: vin,
    vin,
    displayName: [year, make, model].filter(Boolean).join(' '),
    make,
    model,
    year,
    color: basic.colourDescription?.trim() || null,
    onlineState: 'online',
    extensions: {
      provider: 'bmw-cardata',
      propulsionType: basic.propulsionType ?? null,
      batteryCapacityKwh: capacity > 0 ? capacity : null,
    },
  };
}

/** The parts of BMW's charging history entry that are used. Times are in seconds. */
export interface BmwChargingSession {
  startTime?: number;
  endTime?: number;
  totalChargingDurationSec?: number;
  displayedStartSoc?: number;
  displayedSoc?: number;
  energyConsumedFromPowerGridKwh?: number;
  chargingLocation?: {
    formattedAddress?: string;
    latitude?: number;
    longitude?: number;
    mapMatchedLatitude?: number;
    mapMatchedLongitude?: number;
  };
  chargingBlocks?: Array<{ startTime?: number; endTime?: number; averagePowerGridKw?: number }>;
}

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** Returns `null` for a charge that is still running or has no usable times. */
export function mapBmwChargingSession(
  session: BmwChargingSession,
  includeLocation = true,
): ChargeRecord | null {
  const start = finite(session.startTime);
  const end = finite(session.endTime);
  if (!start || !end || end <= start) return null;

  const blocks: ChargeRecord['blocks'] = [];
  for (const block of session.chargingBlocks ?? []) {
    const from = finite(block.startTime);
    const to = finite(block.endTime);
    const powerKw = finite(block.averagePowerGridKw);
    if (from === null || to === null || powerKw === null || to <= from || powerKw <= 0) continue;
    blocks.push({ startedAt: from * 1000, endedAt: to * 1000, powerKw });
  }
  blocks.sort((a, b) => a.startedAt - b.startedAt);

  const place = includeLocation ? session.chargingLocation : undefined;
  const latitude = finite(place?.mapMatchedLatitude) ?? finite(place?.latitude);
  const longitude = finite(place?.mapMatchedLongitude) ?? finite(place?.longitude);
  const hasPoint = latitude !== null && longitude !== null;
  const chargingSec = finite(session.totalChargingDurationSec);
  return {
    startedAt: start * 1000,
    endedAt: end * 1000,
    chargingSec: chargingSec && chargingSec > 0 ? Math.min(chargingSec, end - start) : end - start,
    startSoc: finite(session.displayedStartSoc),
    endSoc: finite(session.displayedSoc),
    gridEnergyKwh: finite(session.energyConsumedFromPowerGridKwh),
    blocks,
    latitude: hasPoint ? latitude : null,
    longitude: hasPoint ? longitude : null,
    address: place?.formattedAddress?.trim().slice(0, 300) || null,
  };
}
