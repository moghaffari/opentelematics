import type {
  CanonicalSnapshot,
  ChargingTelemetry,
  ClosuresTelemetry,
  TiresTelemetry,
  VehicleInfo,
} from '@opentelematics/core';
import { HYUNDAI_BRAND_NAMES, type HyundaiBrand } from './api.js';

export interface HyundaiVehicle {
  vin?: string;
  nickname?: string;
  name?: string;
  type?: string;
  sellname?: string;
}

export interface HyundaiBatteries {
  charge?: {
    plugin?: string;
    status?: string;
    charging?: boolean;
    stateOfCharge?: number;
    batteryCapacity?: number;
    targetStateOfCharge?: { standard?: number; quick?: number };
    remainTime?: number;
  };
  timestamp?: string;
}

export interface HyundaiPowertrains {
  batteries?: Array<{ type?: string; remainRatio?: number }>;
  distanceToEmpties?: Array<{ type?: string; value?: string | number; unit?: string }>;
  timestamp?: string;
}

export interface HyundaiDriving {
  ignition?: { status?: string };
  odometer?: { value?: number; unit?: string };
  timestamp?: string;
}

interface Sides<T> {
  left?: T;
  right?: T;
}

export interface HyundaiStatus {
  /** First and second row. */
  doors?: Array<Sides<string>>;
  hood?: string;
  trunk?: string;
  /** Front and rear. */
  tire?: Array<Sides<number> & { unit?: string }>;
  warnings?: string[];
  outsideTemperature?: { value?: number; unit?: string };
  timestamp?: string;
}

export interface HyundaiLocation {
  location?: {
    latitude?: number;
    longitude?: number;
    altitude?: number;
    heading?: number;
    /** Map system; 0 is WGS84, the one GPS and our maps use. */
    type?: number;
  };
  timestamp?: string;
}

export interface HyundaiData {
  batteries?: HyundaiBatteries | null;
  powertrains?: HyundaiPowertrains | null;
  driving?: HyundaiDriving | null;
  status?: HyundaiStatus | null;
  locations?: HyundaiLocation | null;
}

const KM_PER_UNIT: Record<string, number> = { km: 1, mile: 1.609344, miles: 1.609344, meter: 0.001, feet: 0.0003048 };
const BAR_PER_PSI = 0.0689476;
const KJ_PER_KWH = 3600;
/** The parts arrive separately; a bigger gap means the car was used after its battery data. */
const OUTDATED_AFTER_MS = 10 * 60_000;

const round = (value: number, digits: number) => Number(value.toFixed(digits));

function number(value: unknown, min: number, max: number): number | undefined {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

function km(value: unknown, unit: string | undefined): number | undefined {
  const n = number(value, 0, 20_000_000);
  const factor = KM_PER_UNIT[unit ?? ''];
  return n === undefined || factor === undefined ? undefined : round(n * factor, 2);
}

/**
 * The documentation gives no unit. Its example, 273960, is 76.1 kWh when read as kilojoules, which
 * fits these cars; anything that gives no plausible battery is dropped. As this is a guess, it is
 * reported as an estimate that the owner's own value overrides.
 */
function capacityKwh(raw: unknown): number | undefined {
  const kwh = (number(raw, 1, 10_000_000) ?? 0) / KJ_PER_KWH;
  return kwh >= 1 && kwh <= 250 ? round(kwh, 1) : undefined;
}

function mapCharging(charge: HyundaiBatteries['charge'], soc: number | undefined): ChargingTelemetry | undefined {
  if (!charge) return undefined;
  const { plugin, status } = charge;
  const standard = number(charge.targetStateOfCharge?.standard, 1, 100);
  const quick = number(charge.targetStateOfCharge?.quick, 1, 100);
  const plugged = plugin === 'connected' ? true : plugin === 'disconnected' ? false : undefined;
  const wireless = status === 'wirelessCharging';

  // The charging status could be left over from before, so an unplugged cable decides
  if (plugged === false && !wireless) return { state: 'disconnected', portLatched: false };
  if (charge.charging === true || status === 'charging' || status === 'fastCharging' || wireless) {
    const fast = status === 'fastCharging';
    return {
      state: 'charging',
      chargeLimitSoc: fast ? quick : standard,
      minutesToFull: number(charge.remainTime, 0, 65_534),
      fastChargerPresent: fast,
      portLatched: plugged,
    };
  }
  if (!plugged) return { state: 'unknown' };
  // Afterwards nothing tells slow from fast charging. Stopping right at a limit is a finished
  // charge; stopping between the two limits is not.
  const limits = [standard, quick].filter((t): t is number => t !== undefined);
  const reached = limits.find((t) => soc !== undefined && Math.abs(soc - t) <= 1);
  if (reached !== undefined || (soc !== undefined && limits.length > 0 && soc >= Math.max(...limits))) {
    return { state: 'complete', chargeLimitSoc: reached ?? Math.max(...limits), portLatched: true };
  }
  const missed = limits.find((t) => t > (soc ?? 0));
  return { state: 'stopped', chargeLimitSoc: missed, portLatched: true };
}

function doorOpen(value: string | undefined): boolean | undefined {
  return value === 'open' ? true : value === 'closed' || value === 'locked' ? false : undefined;
}

function mapClosures(
  { doors, hood, trunk }: HyundaiStatus,
  ignition: string | undefined,
): ClosuresTelemetry | undefined {
  const all = [doors?.[0]?.left, doors?.[0]?.right, doors?.[1]?.left, doors?.[1]?.right];
  const known = all.filter((d) => doorOpen(d) !== undefined);
  const trunkOpen = doorOpen(trunk);
  const frunkOpen = doorOpen(hood);
  if (known.length === 0 && trunkOpen === undefined && frunkOpen === undefined) return undefined;
  const [fl, fr, rl, rr] = all.map(doorOpen);
  return {
    // "closed" is documented apart from "locked", so it means closed but not locked
    locked: known.length > 0 ? known.every((d) => d === 'locked') : undefined,
    doorsOpen: known.length > 0 ? { fl, fr, rl, rr } : undefined,
    trunkOpen,
    frunkOpen,
    // Without this, a car being driven would raise a "left unlocked" alert
    isUserPresent: ignition === 'on' ? true : ignition === 'off' ? false : undefined,
  };
}

function mapTires({ tire, warnings }: HyundaiStatus): TiresTelemetry | undefined {
  const bar = (raw: unknown, unit: string | undefined): number | undefined => {
    // 255 means invalid, and no real tyre reads 0
    const n = number(raw, 1, 254);
    if (n === undefined) return undefined;
    switch (unit?.toLowerCase()) {
      case 'psi':
        return round(n * BAR_PER_PSI, 2);
      case 'kpa': // sent in steps of 5 kPa
        return round((n * 5) / 100, 2);
      case 'bar': // sent in steps of 0.1 bar
        return round(n / 10, 2);
      default:
        return undefined;
    }
  };
  const corners = {
    fl: bar(tire?.[0]?.left, tire?.[0]?.unit),
    fr: bar(tire?.[0]?.right, tire?.[0]?.unit),
    rl: bar(tire?.[1]?.left, tire?.[1]?.unit),
    rr: bar(tire?.[1]?.right, tire?.[1]?.unit),
  };
  const pressureBar = Object.fromEntries(Object.entries(corners).filter(([, v]) => v !== undefined));
  const warning = warnings?.some((w) => w.startsWith('tirePressure'));
  if (Object.keys(pressureBar).length === 0 && !warning) return undefined;
  return { pressureBar, warning };
}

/** The maker's times are UTC. */
function timeOf(raw: string | undefined): number | undefined {
  const time = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(time) ? time : undefined;
}

/**
 * Builds a snapshot from the latest values the maker holds. `timestamp` is when we asked;
 * `extensions.reportedAt` is when the car last sent any of these values.
 *
 * Driving is deliberately not reported: checks are too far apart to time a drive, so drives are
 * rebuilt from the odometer instead.
 */
export function mapHyundaiToSnapshot(
  vehicleId: string,
  { batteries, powertrains, driving, status, locations }: HyundaiData,
  now: number,
): CanonicalSnapshot {
  const charge = batteries?.charge;
  const electricRange = powertrains?.distanceToEmpties?.find((d) => d.type === 'EV');
  const hasPlug = powertrains?.distanceToEmpties?.some((d) => d.type === 'EV' || d.type === 'PHEV');
  const drivingAt = timeOf(driving?.timestamp);
  const outdated = (reportedAt: number | undefined) =>
    drivingAt !== undefined && reportedAt !== undefined && drivingAt - reportedAt > OUTDATED_AFTER_MS;

  // The battery level comes twice; a hybrid without a plug has only a small buffer battery
  const readings = [
    { soc: number(charge?.stateOfCharge, 0, 100), at: timeOf(batteries?.timestamp) },
    {
      soc: hasPlug
        ? number(powertrains?.batteries?.find((b) => b.type === 'main')?.remainRatio, 0, 100)
        : undefined,
      at: timeOf(powertrains?.timestamp),
    },
  ].filter((r) => r.soc !== undefined);
  const reading = readings.find((r) => !outdated(r.at)) ?? readings[0];
  const soc = reading?.soc;
  const odometerKm = km(driving?.odometer?.value, driving?.odometer?.unit);

  const place = locations?.location;
  const latitude = number(place?.latitude, -90, 90);
  const longitude = number(place?.longitude, -180, 180);
  const hasPlace =
    latitude !== undefined &&
    longitude !== undefined &&
    (latitude !== 0 || longitude !== 0) &&
    (place?.type ?? 0) === 0;

  const outside = number(status?.outsideTemperature?.value, -60, 150);
  const outsideTempC =
    outside === undefined
      ? undefined
      : status?.outsideTemperature?.unit === 'F'
        ? round(((outside - 32) * 5) / 9, 1)
        : outside;

  const reportedTimes = [batteries, powertrains, driving, status, locations]
    .map((part) => timeOf(part?.timestamp))
    .filter((t): t is number => t !== undefined);

  return {
    vehicleId,
    timestamp: now,
    source: 'poll',
    onlineState: 'online',
    battery:
      soc === undefined
        ? undefined
        : {
            soc: round(soc, 2),
            rangeKm: km(electricRange?.value, electricRange?.unit),
          },
    charging: outdated(timeOf(batteries?.timestamp)) ? undefined : mapCharging(charge, soc),
    drive: odometerKm === undefined ? undefined : { odometerKm },
    location: hasPlace
      ? {
          latitude,
          longitude,
          heading: number(place?.heading, 0, 360),
          elevationM: number(place?.altitude, -500, 9000),
          gpsTimestamp: timeOf(locations?.timestamp),
        }
      : undefined,
    closures: status ? mapClosures(status, driving?.ignition?.status) : undefined,
    tires: status ? mapTires(status) : undefined,
    climate: outsideTempC === undefined ? undefined : { outsideTempC },
    extensions: {
      provider: 'pleos',
      reportedAt: reportedTimes.length > 0 ? Math.max(...reportedTimes) : undefined,
      estimatedCapacityKwh: capacityKwh(charge?.batteryCapacity),
      batteryOutdated: outdated(reading?.at),
    },
  };
}

export function mapHyundaiVehicleToInfo(
  brand: HyundaiBrand,
  vehicle: HyundaiVehicle & { vin: string },
): VehicleInfo {
  const make = HYUNDAI_BRAND_NAMES[brand];
  const model = vehicle.sellname?.trim() || null;
  return {
    externalId: vehicle.vin,
    vin: vehicle.vin,
    displayName: vehicle.nickname?.trim().slice(0, 60) || [make, model].filter(Boolean).join(' '),
    make,
    model,
    onlineState: 'online',
    extensions: { provider: 'pleos', propulsionType: vehicle.type ?? null },
  };
}
