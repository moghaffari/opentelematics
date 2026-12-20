/**
 * Maps Smartcar API v2.0 JSON responses to OpenTelematics canonical types.
 */

import type {
  BatteryTelemetry,
  CanonicalSnapshot,
  ChargingState,
  ChargingTelemetry,
  DriveTelemetry,
  LocationTelemetry,
  SnapshotSource,
  TiresTelemetry,
  VehicleInfo,
  VehicleOnlineState,
} from '@opentelematics/core';

export interface SmartcarVehicleAttributes {
  id: string;
  make: string;
  model: string;
  year: number;
}

export interface SmartcarBatteryResponse {
  /** Estimated remaining range in kilometers (when `sc-unit-system: metric`). */
  range?: number | null;
  /** Fraction from 0.0 to 1.0 (e.g. 0.78 = 78%). */
  percentRemaining?: number | null;
}

export interface SmartcarChargeResponse {
  isPluggedIn?: boolean | null;
  state?: 'CHARGING' | 'FULLY_CHARGED' | 'NOT_CHARGING' | string | null;
}

export interface SmartcarOdometerResponse {
  /** Odometer reading in kilometers (when `sc-unit-system: metric`). */
  distance?: number | null;
}

export interface SmartcarLocationResponse {
  latitude: number;
  longitude: number;
}

export interface SmartcarTirePressureResponse {
  /** Tire pressures in kilopascals (kPa) when `sc-unit-system: metric`. */
  frontLeft?: number | null;
  frontRight?: number | null;
  backLeft?: number | null;
  backRight?: number | null;
}

export interface SmartcarSnapshotData {
  battery?: SmartcarBatteryResponse | null;
  charge?: SmartcarChargeResponse | null;
  odometer?: SmartcarOdometerResponse | null;
  location?: SmartcarLocationResponse | null;
  tires?: SmartcarTirePressureResponse | null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Converts Smartcar `percentRemaining` (`0..1`) to canonical SoC (`0..100`).
 */
export function smartcarPercentToSoc(percentRemaining: number): number {
  const scaled = percentRemaining <= 1 ? percentRemaining * 100 : percentRemaining;
  return round2(Math.min(100, Math.max(0, scaled)));
}

/**
 * Converts Smartcar tire pressure in kilopascals (`kPa`) to canonical `bar` (`1 bar = 100 kPa`).
 */
export function kpaToBar(kpa: number): number {
  return round2(kpa / 100);
}

export function mapSmartcarChargeState(charge?: SmartcarChargeResponse | null): ChargingState {
  if (!charge) return 'unknown';
  if (charge.isPluggedIn === false) return 'disconnected';
  switch (charge.state?.toUpperCase()) {
    case 'CHARGING':
      return 'charging';
    case 'FULLY_CHARGED':
      return 'complete';
    case 'NOT_CHARGING':
      return charge.isPluggedIn ? 'stopped' : 'disconnected';
    default:
      return 'unknown';
  }
}

export function mapSmartcarVehicleToInfo(
  attrs: SmartcarVehicleAttributes,
  vin?: string | null,
  onlineState: VehicleOnlineState = 'online',
): VehicleInfo {
  const displayName = [attrs.year, attrs.make, attrs.model].filter(Boolean).join(' ').trim();
  return {
    externalId: attrs.id,
    vin: vin ?? null,
    displayName: displayName || `Smartcar ${attrs.id}`,
    make: attrs.make,
    model: attrs.model,
    year: attrs.year,
    onlineState,
    extensions: {
      provider: 'smartcar',
    },
  };
}

export function mapSmartcarDataToSnapshot(
  vehicleId: string,
  data: SmartcarSnapshotData,
  source: SnapshotSource = 'poll',
  timestampMs: number = Date.now(),
  onlineState: VehicleOnlineState = 'online',
): CanonicalSnapshot {
  let battery: BatteryTelemetry | undefined;
  if (data.battery && typeof data.battery.percentRemaining === 'number') {
    battery = {
      soc: smartcarPercentToSoc(data.battery.percentRemaining),
      rangeKm:
        typeof data.battery.range === 'number' && data.battery.range >= 0
          ? round2(data.battery.range)
          : undefined,
    };
  }

  let charging: ChargingTelemetry | undefined;
  if (data.charge) {
    charging = {
      state: mapSmartcarChargeState(data.charge),
      portOpen: typeof data.charge.isPluggedIn === 'boolean' ? data.charge.isPluggedIn : undefined,
      portLatched:
        typeof data.charge.isPluggedIn === 'boolean' ? data.charge.isPluggedIn : undefined,
    };
  }

  let drive: DriveTelemetry | undefined;
  if (data.odometer && typeof data.odometer.distance === 'number') {
    drive = {
      odometerKm: Math.max(0, round2(data.odometer.distance)),
    };
  }

  let location: LocationTelemetry | undefined;
  if (
    data.location &&
    typeof data.location.latitude === 'number' &&
    typeof data.location.longitude === 'number'
  ) {
    location = {
      latitude: data.location.latitude,
      longitude: data.location.longitude,
      gpsTimestamp: timestampMs,
    };
  }

  let tires: TiresTelemetry | undefined;
  if (
    data.tires &&
    (typeof data.tires.frontLeft === 'number' ||
      typeof data.tires.frontRight === 'number' ||
      typeof data.tires.backLeft === 'number' ||
      typeof data.tires.backRight === 'number')
  ) {
    tires = {
      pressureBar: {
        fl: typeof data.tires.frontLeft === 'number' ? kpaToBar(data.tires.frontLeft) : undefined,
        fr: typeof data.tires.frontRight === 'number' ? kpaToBar(data.tires.frontRight) : undefined,
        rl: typeof data.tires.backLeft === 'number' ? kpaToBar(data.tires.backLeft) : undefined,
        rr: typeof data.tires.backRight === 'number' ? kpaToBar(data.tires.backRight) : undefined,
      },
    };
  }

  return {
    vehicleId,
    timestamp: timestampMs,
    source,
    onlineState,
    battery,
    charging,
    drive,
    location,
    tires,
    extensions: {
      provider: 'smartcar',
    },
  };
}
