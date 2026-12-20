/**
 * Maps Volvo Cars Connected Vehicle API v2 & Energy API v2 JSON responses
 * into OpenTelematics canonical brand-agnostic types.
 */

import type {
  BatteryTelemetry,
  CanonicalSnapshot,
  ChargingState,
  ChargingTelemetry,
  ClosuresTelemetry,
  DriveTelemetry,
  SnapshotSource,
  TiresTelemetry,
  VehicleInfo,
  VehicleOnlineState,
} from '@opentelematics/core';

export interface VolvoValueNode<T = unknown> {
  value?: T | null;
  unit?: string;
  timestamp?: string;
  status?: string;
}

export interface VolvoVehicleListItem {
  vin: string;
}

export interface VolvoVehicleDetails {
  vin: string;
  modelYear?: number | null;
  descriptions?: {
    model?: string | null;
    upholstery?: string | null;
    steering?: string | null;
  } | null;
  externalColour?: string | null;
  fuelType?: string | null;
  batteryCapacityKWH?: number | null;
}

export interface VolvoEnergyState {
  batteryChargeLevel?: VolvoValueNode<number> | null;
  electricRange?: VolvoValueNode<number> | null;
  chargingStatus?: VolvoValueNode<string> | null;
  chargingConnectionStatus?: VolvoValueNode<string> | null;
  chargingPower?: VolvoValueNode<number> | null;
  chargingPowerStatus?: VolvoValueNode<string> | null;
  estimatedChargingTimeToTargetBatteryChargeLevel?: VolvoValueNode<number> | null;
  targetBatteryChargeLevel?: VolvoValueNode<number> | null;
  chargingCurrentLimit?: VolvoValueNode<number> | null;
}

export interface VolvoOdometerData {
  odometer?: VolvoValueNode<number> | null;
}

export interface VolvoDoorsData {
  centralLock?: VolvoValueNode<string> | null;
  frontLeftDoor?: VolvoValueNode<string> | null;
  frontRightDoor?: VolvoValueNode<string> | null;
  rearLeftDoor?: VolvoValueNode<string> | null;
  rearRightDoor?: VolvoValueNode<string> | null;
  hood?: VolvoValueNode<string> | null;
  tailgate?: VolvoValueNode<string> | null;
}

export interface VolvoWindowsData {
  frontLeftWindow?: VolvoValueNode<string> | null;
  frontRightWindow?: VolvoValueNode<string> | null;
  rearLeftWindow?: VolvoValueNode<string> | null;
  rearRightWindow?: VolvoValueNode<string> | null;
}

export interface VolvoTyresData {
  frontLeft?: VolvoValueNode<string | number> | null;
  frontRight?: VolvoValueNode<string | number> | null;
  rearLeft?: VolvoValueNode<string | number> | null;
  rearRight?: VolvoValueNode<string | number> | null;
}

export interface VolvoSnapshotData {
  energy?: VolvoEnergyState | null;
  odometer?: VolvoOdometerData | null;
  doors?: VolvoDoorsData | null;
  windows?: VolvoWindowsData | null;
  tyres?: VolvoTyresData | null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function parseTimestampMs(iso?: string): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function isOpenValue(val?: string | null): boolean | undefined {
  if (!val) return undefined;
  const upper = val.toUpperCase();
  if (upper === 'OPEN' || upper === 'AJAR') return true;
  if (upper === 'CLOSED') return false;
  return undefined;
}

function parsePowerKw(node?: VolvoValueNode<number> | null): number | undefined {
  if (!node || typeof node.value !== 'number') return undefined;
  const unit = node.unit?.toLowerCase();
  if (unit === 'w' || unit === 'watt' || unit === 'watts') {
    return round2(node.value / 1000);
  }
  return round2(node.value);
}

function parseTirePressureBar(node?: VolvoValueNode<string | number> | null): number | undefined {
  if (!node || typeof node.value !== 'number') return undefined;
  const unit = node.unit?.toLowerCase();
  if (unit === 'kpa') {
    return round2(node.value / 100);
  }
  if (unit === 'psi') {
    return round2(node.value * 0.0689476);
  }
  // If numeric without unit and > 15, assume kPa; otherwise bar
  return node.value > 15 ? round2(node.value / 100) : round2(node.value);
}

function isTireWarning(node?: VolvoValueNode<string | number> | null): boolean {
  if (!node || typeof node.value !== 'string') return false;
  const upper = node.value.toUpperCase();
  return upper !== 'NO_WARNING' && upper !== 'UNSPECIFIED' && upper.includes('PRESSURE');
}

export function mapVolvoChargingStatus(energy?: VolvoEnergyState | null): ChargingState {
  if (!energy) return 'unknown';
  const conn = energy.chargingConnectionStatus?.value?.toUpperCase();
  if (conn === 'DISCONNECTED') return 'disconnected';
  if (conn === 'FAULT') return 'no_power';

  switch (energy.chargingStatus?.value?.toUpperCase()) {
    case 'CHARGING':
      return 'charging';
    case 'DONE':
    case 'COMPLETE':
      return 'complete';
    case 'IDLE':
    case 'STOPPED':
      return conn && conn.startsWith('CONNECTED') ? 'stopped' : 'disconnected';
    case 'ERROR':
      return 'no_power';
    default:
      return 'unknown';
  }
}

export function mapVolvoVehicleToInfo(
  details: VolvoVehicleDetails,
  onlineState: VehicleOnlineState = 'online',
): VehicleInfo {
  const model = details.descriptions?.model?.trim() || null;
  const year = typeof details.modelYear === 'number' ? details.modelYear : null;
  const displayName = [year, 'Volvo', model].filter(Boolean).join(' ').trim();

  return {
    externalId: details.vin,
    vin: details.vin,
    displayName: displayName || 'Volvo Vehicle',
    make: 'Volvo',
    model,
    year,
    color: details.externalColour ?? null,
    onlineState,
    extensions: {
      provider: 'volvo-connected',
      fuelType: details.fuelType ?? null,
      batteryCapacityKwh: details.batteryCapacityKWH ?? null,
    },
  };
}

export function mapVolvoDataToSnapshot(
  vehicleId: string,
  data: VolvoSnapshotData,
  source: SnapshotSource = 'poll',
  fallbackTimestampMs: number = Date.now(),
  onlineState: VehicleOnlineState = 'online',
): CanonicalSnapshot {
  const timestamps = [
    parseTimestampMs(data.energy?.batteryChargeLevel?.timestamp),
    parseTimestampMs(data.energy?.chargingStatus?.timestamp),
    parseTimestampMs(data.odometer?.odometer?.timestamp),
    parseTimestampMs(data.doors?.centralLock?.timestamp),
    parseTimestampMs(data.windows?.frontLeftWindow?.timestamp),
    parseTimestampMs(data.tyres?.frontLeft?.timestamp),
  ].filter((t): t is number => t !== null);

  const timestamp = timestamps.length > 0 ? Math.max(...timestamps) : fallbackTimestampMs;

  let battery: BatteryTelemetry | undefined;
  if (data.energy && typeof data.energy.batteryChargeLevel?.value === 'number') {
    battery = {
      soc: round2(Math.min(100, Math.max(0, data.energy.batteryChargeLevel.value))),
      rangeKm:
        typeof data.energy.electricRange?.value === 'number' &&
        data.energy.electricRange.value >= 0
          ? round2(data.energy.electricRange.value)
          : undefined,
    };
  }

  let charging: ChargingTelemetry | undefined;
  if (data.energy) {
    const conn = data.energy.chargingConnectionStatus?.value?.toUpperCase();
    const isConnected = conn ? conn.startsWith('CONNECTED') : undefined;
    charging = {
      state: mapVolvoChargingStatus(data.energy),
      powerKw: parsePowerKw(data.energy.chargingPower),
      maxCurrentA:
        typeof data.energy.chargingCurrentLimit?.value === 'number'
          ? data.energy.chargingCurrentLimit.value
          : undefined,
      chargeLimitSoc:
        typeof data.energy.targetBatteryChargeLevel?.value === 'number'
          ? data.energy.targetBatteryChargeLevel.value
          : undefined,
      minutesToFull:
        typeof data.energy.estimatedChargingTimeToTargetBatteryChargeLevel?.value === 'number'
          ? data.energy.estimatedChargingTimeToTargetBatteryChargeLevel.value
          : undefined,
      fastChargerPresent: conn === 'CONNECTED_DC' ? true : conn === 'CONNECTED_AC' ? false : undefined,
      portOpen: isConnected,
      portLatched: isConnected,
    };
  }

  let drive: DriveTelemetry | undefined;
  if (data.odometer && typeof data.odometer.odometer?.value === 'number') {
    drive = {
      odometerKm: Math.max(0, round2(data.odometer.odometer.value)),
    };
  }

  let closures: ClosuresTelemetry | undefined;
  if (data.doors || data.windows) {
    const centralLock = data.doors?.centralLock?.value?.toUpperCase();
    closures = {
      locked:
        centralLock === 'LOCKED' ? true : centralLock === 'UNLOCKED' ? false : undefined,
      doorsOpen: data.doors
        ? {
            fl: isOpenValue(data.doors.frontLeftDoor?.value),
            fr: isOpenValue(data.doors.frontRightDoor?.value),
            rl: isOpenValue(data.doors.rearLeftDoor?.value),
            rr: isOpenValue(data.doors.rearRightDoor?.value),
          }
        : undefined,
      windowsOpen: data.windows
        ? {
            fl: isOpenValue(data.windows.frontLeftWindow?.value),
            fr: isOpenValue(data.windows.frontRightWindow?.value),
            rl: isOpenValue(data.windows.rearLeftWindow?.value),
            rr: isOpenValue(data.windows.rearRightWindow?.value),
          }
        : undefined,
      trunkOpen: isOpenValue(data.doors?.tailgate?.value),
      frunkOpen: isOpenValue(data.doors?.hood?.value),
    };
  }

  let tires: TiresTelemetry | undefined;
  if (data.tyres) {
    const fl = parseTirePressureBar(data.tyres.frontLeft);
    const fr = parseTirePressureBar(data.tyres.frontRight);
    const rl = parseTirePressureBar(data.tyres.rearLeft);
    const rr = parseTirePressureBar(data.tyres.rearRight);
    const warning =
      isTireWarning(data.tyres.frontLeft) ||
      isTireWarning(data.tyres.frontRight) ||
      isTireWarning(data.tyres.rearLeft) ||
      isTireWarning(data.tyres.rearRight);

    tires = {
      pressureBar:
        fl !== undefined || fr !== undefined || rl !== undefined || rr !== undefined
          ? { fl, fr, rl, rr }
          : undefined,
      warning,
    };
  }

  return {
    vehicleId,
    timestamp,
    source,
    onlineState,
    battery,
    charging,
    drive,
    closures,
    tires,
    extensions: {
      provider: 'volvo-connected',
      chargingPowerStatus: data.energy?.chargingPowerStatus?.value ?? undefined,
    },
  };
}
