/**
 * Maps Tesla Fleet API JSON payloads (`vehicles`, `vehicle_data`) to OpenTelematics
 * canonical brand-agnostic types (`VehicleInfo`, `CanonicalSnapshot`).
 */

import type {
  BatteryTelemetry,
  CanonicalSnapshot,
  ChargingState,
  ChargingTelemetry,
  ClimateTelemetry,
  ClosuresTelemetry,
  DriveTelemetry,
  LocationTelemetry,
  ShiftGear,
  SnapshotSource,
  SoftwareTelemetry,
  SoftwareUpdateStatus,
  TiresTelemetry,
  VehicleInfo,
  VehicleOnlineState,
} from '@opentelematics/core';

const MILES_TO_KM = 1.609344;

export interface TeslaVehicleSummary {
  id: number | string;
  id_s?: string;
  vehicle_id?: number;
  vin?: string | null;
  display_name?: string | null;
  state?: string | null;
  in_service?: boolean;
  api_version?: number;
  color?: string | null;
  vehicle_config?: {
    car_type?: string | null;
    trim_badging?: string | null;
    exterior_color?: string | null;
    wheel_type?: string | null;
  };
}

export interface TeslaChargeState {
  battery_level?: number | null;
  usable_battery_level?: number | null;
  battery_range?: number | null;
  ideal_battery_range?: number | null;
  est_battery_range?: number | null;
  battery_heater_on?: boolean | null;
  charging_state?: string | null;
  charger_power?: number | null;
  charger_voltage?: number | null;
  charger_actual_current?: number | null;
  charge_current_request_max?: number | null;
  charger_phases?: number | null;
  charge_energy_added?: number | null;
  charge_limit_soc?: number | null;
  minutes_to_full_charge?: number | null;
  fast_charger_present?: boolean | null;
  fast_charger_type?: string | null;
  charge_port_door_open?: boolean | null;
  charge_port_latch?: string | null;
  charge_rate?: number | null;
  scheduled_charging_mode?: string | null;
  timestamp?: number | null;
}

export interface TeslaClimateState {
  inside_temp?: number | null;
  outside_temp?: number | null;
  is_climate_on?: boolean | null;
  driver_temp_setting?: number | null;
  passenger_temp_setting?: number | null;
  defrost_mode?: number | null;
  seat_heater_left?: number | null;
  seat_heater_right?: number | null;
  steering_wheel_heater?: boolean | null;
  cabin_overheat_protection?: string | null;
  is_preconditioning?: boolean | null;
  timestamp?: number | null;
}

export interface TeslaDriveState {
  shift_state?: string | null;
  speed?: number | null;
  power?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  heading?: number | null;
  gps_as_of?: number | null;
  native_latitude?: number | null;
  native_longitude?: number | null;
  timestamp?: number | null;
}

export interface TeslaVehicleState {
  odometer?: number | null;
  locked?: boolean | null;
  sentry_mode?: boolean | null;
  sentry_mode_available?: boolean | null;
  valet_mode?: boolean | null;
  df?: number | null;
  pf?: number | null;
  dr?: number | null;
  pr?: number | null;
  fd_window?: number | null;
  fp_window?: number | null;
  rd_window?: number | null;
  rp_window?: number | null;
  rt?: number | null;
  ft?: number | null;
  is_user_present?: boolean | null;
  tpms_pressure_fl?: number | null;
  tpms_pressure_fr?: number | null;
  tpms_pressure_rl?: number | null;
  tpms_pressure_rr?: number | null;
  tpms_soft_warning_fl?: boolean | null;
  tpms_soft_warning_fr?: boolean | null;
  tpms_soft_warning_rl?: boolean | null;
  tpms_soft_warning_rr?: boolean | null;
  tpms_hard_warning_fl?: boolean | null;
  tpms_hard_warning_fr?: boolean | null;
  tpms_hard_warning_rl?: boolean | null;
  tpms_hard_warning_rr?: boolean | null;
  car_version?: string | null;
  software_update?: {
    status?: string | null;
    version?: string | null;
    download_perc?: number | null;
    install_perc?: number | null;
  } | null;
  timestamp?: number | null;
}

export interface TeslaVehicleConfig {
  car_type?: string | null;
  trim_badging?: string | null;
  exterior_color?: string | null;
  wheel_type?: string | null;
  charge_port_type?: string | null;
  eu_vehicle?: boolean | null;
  timestamp?: number | null;
}

export interface TeslaVehicleData extends TeslaVehicleSummary {
  charge_state?: TeslaChargeState | null;
  climate_state?: TeslaClimateState | null;
  drive_state?: TeslaDriveState | null;
  vehicle_state?: TeslaVehicleState | null;
  vehicle_config?: TeslaVehicleConfig;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function milesToKm(miles: number): number {
  return round2(miles * MILES_TO_KM);
}

export function mphToKmh(mph: number): number {
  return round2(mph * MILES_TO_KM);
}

export function fahrenheitToCelsius(fahrenheit: number): number {
  return round2(((fahrenheit - 32) * 5) / 9);
}

export function mapTeslaOnlineState(state?: string | null): VehicleOnlineState {
  switch (state?.toLowerCase()) {
    case 'online':
      return 'online';
    case 'asleep':
      return 'asleep';
    default:
      return 'offline';
  }
}

export function mapTeslaChargeState(state?: string | null): ChargingState {
  switch (state) {
    case 'Disconnected':
      return 'disconnected';
    case 'Stopped':
      return 'stopped';
    case 'Starting':
      return 'starting';
    case 'Charging':
      return 'charging';
    case 'Complete':
      return 'complete';
    case 'NoPower':
      return 'no_power';
    default:
      return 'unknown';
  }
}

export function mapTeslaShiftState(shift?: string | null): ShiftGear | null {
  if (shift === 'P' || shift === 'R' || shift === 'N' || shift === 'D') {
    return shift;
  }
  return null;
}

export function mapTeslaSoftwareUpdateStatus(status?: string | null): SoftwareUpdateStatus {
  switch (status?.toLowerCase()) {
    case 'available':
      return 'available';
    case 'downloading':
    case 'downloading_wifi_wait':
      return 'downloading';
    case 'scheduled':
      return 'scheduled';
    case 'installing':
      return 'installing';
    default:
      return 'none';
  }
}

function formatTeslaModel(carType?: string | null): string | null {
  if (!carType) return null;
  const map: Record<string, string> = {
    models: 'Model S',
    models2: 'Model S',
    modelx: 'Model X',
    model3: 'Model 3',
    modely: 'Model Y',
    cybertruck: 'Cybertruck',
  };
  return map[carType.toLowerCase()] ?? carType;
}

export function mapTeslaVehicleToInfo(raw: TeslaVehicleSummary): VehicleInfo {
  const externalId = raw.id_s ?? String(raw.id);
  const model = formatTeslaModel(raw.vehicle_config?.car_type);
  const trim = raw.vehicle_config?.trim_badging ?? null;
  const color = raw.vehicle_config?.exterior_color ?? raw.color ?? null;

  return {
    externalId,
    vin: raw.vin ?? null,
    displayName: raw.display_name?.trim() || model || `Tesla ${externalId}`,
    make: 'Tesla',
    model,
    trim,
    color,
    onlineState: mapTeslaOnlineState(raw.state),
    extensions: {
      teslaVehicleId: raw.vehicle_id,
      apiVersion: raw.api_version,
      inService: raw.in_service,
      carType: raw.vehicle_config?.car_type ?? null,
      wheelType: raw.vehicle_config?.wheel_type ?? null,
    },
  };
}

export function mapTeslaVehicleDataToSnapshot(
  vehicleId: string,
  raw: TeslaVehicleData,
  source: SnapshotSource = 'poll',
  fallbackTimestampMs: number = Date.now(),
): CanonicalSnapshot {
  const cs = raw.charge_state ?? undefined;
  const cl = raw.climate_state ?? undefined;
  const ds = raw.drive_state ?? undefined;
  const vs = raw.vehicle_state ?? undefined;
  const vc = raw.vehicle_config ?? undefined;

  const timestamps = [cs?.timestamp, cl?.timestamp, ds?.timestamp, vs?.timestamp].filter(
    (t): t is number => typeof t === 'number' && t > 0,
  );
  const timestamp = timestamps.length > 0 ? Math.max(...timestamps) : fallbackTimestampMs;

  let battery: BatteryTelemetry | undefined;
  if (cs && typeof cs.battery_level === 'number') {
    battery = {
      soc: Math.min(100, Math.max(0, cs.battery_level)),
      usableSoc:
        typeof cs.usable_battery_level === 'number'
          ? Math.min(100, Math.max(0, cs.usable_battery_level))
          : undefined,
      rangeKm: typeof cs.battery_range === 'number' ? milesToKm(cs.battery_range) : undefined,
      idealRangeKm:
        typeof cs.ideal_battery_range === 'number' ? milesToKm(cs.ideal_battery_range) : undefined,
      estRangeKm:
        typeof cs.est_battery_range === 'number' ? milesToKm(cs.est_battery_range) : undefined,
      heaterActive: typeof cs.battery_heater_on === 'boolean' ? cs.battery_heater_on : undefined,
    };
  }

  let charging: ChargingTelemetry | undefined;
  if (cs) {
    charging = {
      state: mapTeslaChargeState(cs.charging_state),
      powerKw: typeof cs.charger_power === 'number' ? cs.charger_power : undefined,
      voltage: typeof cs.charger_voltage === 'number' ? cs.charger_voltage : undefined,
      currentA: typeof cs.charger_actual_current === 'number' ? cs.charger_actual_current : undefined,
      maxCurrentA:
        typeof cs.charge_current_request_max === 'number'
          ? cs.charge_current_request_max
          : undefined,
      phases: typeof cs.charger_phases === 'number' ? cs.charger_phases : undefined,
      energyAddedKwh:
        typeof cs.charge_energy_added === 'number' ? cs.charge_energy_added : undefined,
      chargeLimitSoc: typeof cs.charge_limit_soc === 'number' ? cs.charge_limit_soc : undefined,
      minutesToFull:
        typeof cs.minutes_to_full_charge === 'number' ? cs.minutes_to_full_charge : undefined,
      fastChargerPresent:
        typeof cs.fast_charger_present === 'boolean' ? cs.fast_charger_present : undefined,
      fastChargerType: cs.fast_charger_type ?? undefined,
      portOpen: typeof cs.charge_port_door_open === 'boolean' ? cs.charge_port_door_open : undefined,
      portLatched:
        typeof cs.charge_port_latch === 'string'
          ? cs.charge_port_latch === 'Engaged'
          : undefined,
    };
  }

  let climate: ClimateTelemetry | undefined;
  if (cl) {
    climate = {
      insideTempC: typeof cl.inside_temp === 'number' ? cl.inside_temp : undefined,
      outsideTempC: typeof cl.outside_temp === 'number' ? cl.outside_temp : undefined,
      isClimateOn: typeof cl.is_climate_on === 'boolean' ? cl.is_climate_on : undefined,
      driverTempSettingC:
        typeof cl.driver_temp_setting === 'number' ? cl.driver_temp_setting : undefined,
      passengerTempSettingC:
        typeof cl.passenger_temp_setting === 'number' ? cl.passenger_temp_setting : undefined,
      defrostMode: typeof cl.defrost_mode === 'number' ? cl.defrost_mode > 0 : undefined,
      seatHeaterLeft: typeof cl.seat_heater_left === 'number' ? cl.seat_heater_left : undefined,
      seatHeaterRight: typeof cl.seat_heater_right === 'number' ? cl.seat_heater_right : undefined,
      steeringWheelHeater:
        typeof cl.steering_wheel_heater === 'boolean' ? cl.steering_wheel_heater : undefined,
      cabinOverheatProtection:
        typeof cl.cabin_overheat_protection === 'string'
          ? cl.cabin_overheat_protection !== 'Off'
          : undefined,
      preconditioning:
        typeof cl.is_preconditioning === 'boolean' ? cl.is_preconditioning : undefined,
    };
  }

  let drive: DriveTelemetry | undefined;
  if (ds || typeof vs?.odometer === 'number') {
    drive = {
      gear: ds ? mapTeslaShiftState(ds.shift_state) : undefined,
      speedKmh:
        typeof ds?.speed === 'number'
          ? mphToKmh(ds.speed)
          : ds?.shift_state === null || ds?.shift_state === 'P'
            ? 0
            : undefined,
      powerKw: typeof ds?.power === 'number' ? ds.power : undefined,
      odometerKm: typeof vs?.odometer === 'number' ? milesToKm(vs.odometer) : undefined,
    };
  }

  let location: LocationTelemetry | undefined;
  const lat = ds?.latitude ?? ds?.native_latitude;
  const lon = ds?.longitude ?? ds?.native_longitude;
  if (typeof lat === 'number' && typeof lon === 'number') {
    location = {
      latitude: lat,
      longitude: lon,
      heading: typeof ds?.heading === 'number' ? ds.heading : undefined,
      gpsTimestamp: typeof ds?.gps_as_of === 'number' ? ds.gps_as_of * 1000 : undefined,
    };
  }

  let closures: ClosuresTelemetry | undefined;
  if (vs) {
    closures = {
      locked: typeof vs.locked === 'boolean' ? vs.locked : undefined,
      sentryMode: typeof vs.sentry_mode === 'boolean' ? vs.sentry_mode : undefined,
      doorsOpen: {
        fl: typeof vs.df === 'number' ? vs.df > 0 : undefined,
        fr: typeof vs.pf === 'number' ? vs.pf > 0 : undefined,
        rl: typeof vs.dr === 'number' ? vs.dr > 0 : undefined,
        rr: typeof vs.pr === 'number' ? vs.pr > 0 : undefined,
      },
      windowsOpen: {
        fl: typeof vs.fd_window === 'number' ? vs.fd_window > 0 : undefined,
        fr: typeof vs.fp_window === 'number' ? vs.fp_window > 0 : undefined,
        rl: typeof vs.rd_window === 'number' ? vs.rd_window > 0 : undefined,
        rr: typeof vs.rp_window === 'number' ? vs.rp_window > 0 : undefined,
      },
      trunkOpen: typeof vs.rt === 'number' ? vs.rt > 0 : undefined,
      frunkOpen: typeof vs.ft === 'number' ? vs.ft > 0 : undefined,
      isUserPresent: typeof vs.is_user_present === 'boolean' ? vs.is_user_present : undefined,
    };
  }

  let tires: TiresTelemetry | undefined;
  if (
    vs &&
    (typeof vs.tpms_pressure_fl === 'number' ||
      typeof vs.tpms_pressure_fr === 'number' ||
      typeof vs.tpms_pressure_rl === 'number' ||
      typeof vs.tpms_pressure_rr === 'number')
  ) {
    const warning = Boolean(
      vs.tpms_soft_warning_fl ||
        vs.tpms_soft_warning_fr ||
        vs.tpms_soft_warning_rl ||
        vs.tpms_soft_warning_rr ||
        vs.tpms_hard_warning_fl ||
        vs.tpms_hard_warning_fr ||
        vs.tpms_hard_warning_rl ||
        vs.tpms_hard_warning_rr,
    );
    tires = {
      pressureBar: {
        fl: typeof vs.tpms_pressure_fl === 'number' ? vs.tpms_pressure_fl : undefined,
        fr: typeof vs.tpms_pressure_fr === 'number' ? vs.tpms_pressure_fr : undefined,
        rl: typeof vs.tpms_pressure_rl === 'number' ? vs.tpms_pressure_rl : undefined,
        rr: typeof vs.tpms_pressure_rr === 'number' ? vs.tpms_pressure_rr : undefined,
      },
      warning,
    };
  }

  let software: SoftwareTelemetry | undefined;
  if (vs && (vs.car_version || vs.software_update)) {
    software = {
      version: vs.car_version ?? undefined,
      updateStatus: mapTeslaSoftwareUpdateStatus(vs.software_update?.status),
      updateVersion: vs.software_update?.version || undefined,
    };
  }

  const extensions: Record<string, unknown> = {
    provider: 'tesla-fleet',
    teslaId: raw.id_s ?? String(raw.id),
    apiVersion: raw.api_version,
    sentryModeAvailable: vs?.sentry_mode_available,
    valetMode: vs?.valet_mode,
    chargeRateMph: cs?.charge_rate,
    scheduledChargingMode: cs?.scheduled_charging_mode,
    carType: vc?.car_type,
    trimBadging: vc?.trim_badging,
    exteriorColor: vc?.exterior_color,
    wheelType: vc?.wheel_type,
    chargePortType: vc?.charge_port_type,
  };

  return {
    vehicleId,
    timestamp,
    source,
    onlineState: mapTeslaOnlineState(raw.state),
    battery,
    charging,
    climate,
    drive,
    location,
    closures,
    tires,
    software,
    extensions,
  };
}
