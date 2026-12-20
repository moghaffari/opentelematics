import type {
  AuthStrategy,
  CanonicalSnapshot,
  Capability,
  ChargingState,
  PricingModel,
  SnapshotOptions,
  VehicleInfo,
  VehicleOnlineState,
  VehicleProvider,
  VehicleRef,
} from '@opentelematics/core';
import { SCENIC_BAY_LOOP, sampleRouteAtDistance } from './route.js';

export type SimulatedMode = 'parked' | 'driving' | 'charging' | 'asleep';

export interface SimulatedVehicleSeed {
  externalId: string;
  vin: string;
  displayName: string;
  make: string;
  model: string;
  year: number;
  trim: string;
  color: string;
  capabilities: Capability[];
  batteryCapacityKwh: number;
  ratedRangeKm: number;
  initialSoc: number;
  initialOdometerKm: number;
  initialRouteKm?: number;
  softwareVersion?: string;
  initialMode?: SimulatedMode;
  /** Peak DC fast-charge power in kW; the shared taper curve is capped at this. Default 250. */
  maxDcKw?: number;
}

interface SimulatedVehicleState {
  seed: SimulatedVehicleSeed;
  mode: SimulatedMode;
  onlineState: VehicleOnlineState;
  soc: number;
  odometerKm: number;
  routeDistanceKm: number;
  latitude: number;
  longitude: number;
  heading: number;
  elevationM: number;
  speedKmh: number;
  drivePowerKw: number;
  // Charging
  chargingState: ChargingState;
  isDcFastCharge: boolean;
  chargerPowerKw: number;
  chargerVoltage: number;
  chargerCurrentA: number;
  chargeLimitSoc: number;
  energyAddedKwh: number;
  // Climate
  insideTempC: number;
  outsideTempC: number;
  isClimateOn: boolean;
  driverTempSettingC: number;
  passengerTempSettingC: number;
  // Closures & Tires
  locked: boolean;
  sentryMode: boolean;
  tirePressureBar: { fl: number; fr: number; rl: number; rr: number };
}

export interface SimulatorProviderOptions {
  /** Initial epoch ms for the deterministic simulation clock. */
  initialNowMs?: number;
  /** Optional custom vehicle seeds; defaults to 2 multi-brand demo vehicles. */
  vehicles?: SimulatedVehicleSeed[];
}

export const SIMULATOR_PRICING: PricingModel = {
  version: '1.0.0',
  currency: 'USD',
  monthlyCreditUsd: 0,
  costPerCall: {
    vehicle_data: 0,
    wake_up: 0,
    command: 0,
    stream_signal: 0,
    vehicle_list: 0,
  },
  notes: 'Local deterministic vehicle simulator — $0 API cost.',
};

export const DEFAULT_SIMULATOR_VEHICLES: readonly SimulatedVehicleSeed[] = [
  {
    externalId: 'sim-model-y',
    vin: '5YJYGDEE0RF000001',
    displayName: 'Model Y Long Range',
    make: 'Tesla',
    model: 'Model Y',
    year: 2024,
    trim: 'Long Range AWD',
    color: 'Ultra Red',
    capabilities: [
      'location',
      'battery',
      'charging',
      'climate',
      'closures',
      'tires',
      'software',
    ],
    batteryCapacityKwh: 75,
    ratedRangeKm: 533,
    initialSoc: 78,
    initialOdometerKm: 18420.5,
    initialRouteKm: 0,
    softwareVersion: '2025.8.6',
    initialMode: 'parked',
  },
  {
    externalId: 'sim-ex40',
    vin: 'YV1XZEFV0R2000002',
    displayName: 'EX40 Twin Motor',
    make: 'Volvo',
    model: 'EX40',
    year: 2024,
    trim: 'Twin Motor Performance',
    color: 'Sage Green',
    // Mirrors what the real Volvo provider reports today (EU Data Act scopes):
    // battery, charging, closures and tyres, but no location, climate or software.
    capabilities: ['battery', 'charging', 'closures', 'tires'],
    batteryCapacityKwh: 79,
    ratedRangeKm: 500,
    initialSoc: 62,
    initialOdometerKm: 11250.0,
    initialRouteKm: 6.5,
    initialMode: 'parked',
    maxDcKw: 200,
  },
];

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Realistic DC fast-charge taper curve (250 kW peak, tapering above 55% and sharply above 80% SoC).
 */
function computeDcChargePowerKw(soc: number): number {
  if (soc < 20) return 245;
  if (soc < 40) return 210;
  if (soc < 55) return 165;
  if (soc < 70) return 115;
  if (soc < 80) return 78;
  if (soc < 90) return 42;
  return 18;
}

/**
 * Deterministic, reproducible, strictly READ-ONLY Vehicle Simulator provider.
 * Implements `VehicleProvider` without `execute` or `wake`, while exposing demo
 * simulation controls (`triggerDrive`, `triggerCharge`, `triggerPark`, `triggerSleep`, `tick`)
 * for local Demo Mode and automated testing.
 */
export class SimulatorProvider implements VehicleProvider {
  readonly id = 'simulator';
  readonly name = 'Vehicle Simulator';
  readonly auth: AuthStrategy = 'none';
  readonly official = true;
  readonly pricing: PricingModel = SIMULATOR_PRICING;

  private nowMs: number;
  private readonly vehicles = new Map<string, SimulatedVehicleState>();

  constructor(options: SimulatorProviderOptions = {}) {
    this.nowMs = options.initialNowMs ?? Date.now();
    const seeds = options.vehicles ?? DEFAULT_SIMULATOR_VEHICLES;

    for (const seed of seeds) {
      const routeKm = seed.initialRouteKm ?? 0;
      const pos = sampleRouteAtDistance(SCENIC_BAY_LOOP, routeKm);
      const mode = seed.initialMode ?? 'parked';

      this.vehicles.set(seed.externalId, {
        seed,
        mode,
        onlineState: mode === 'asleep' ? 'asleep' : 'online',
        soc: seed.initialSoc,
        odometerKm: seed.initialOdometerKm,
        routeDistanceKm: routeKm,
        latitude: pos.latitude,
        longitude: pos.longitude,
        heading: pos.heading,
        elevationM: pos.elevationM,
        speedKmh: 0,
        drivePowerKw: 0,
        chargingState: 'disconnected',
        isDcFastCharge: false,
        chargerPowerKw: 0,
        chargerVoltage: 0,
        chargerCurrentA: 0,
        chargeLimitSoc: 80,
        energyAddedKwh: 0,
        insideTempC: 21.5,
        outsideTempC: 17.0,
        isClimateOn: false,
        driverTempSettingC: 21.0,
        passengerTempSettingC: 21.0,
        locked: true,
        sentryMode: false,
        tirePressureBar: { fl: 2.9, fr: 2.9, rl: 2.9, rr: 2.85 },
      });
    }
  }

  // --- VehicleProvider (strictly read-only) ---

  capabilities(vehicle: VehicleRef): Capability[] {
    const state = this.getStateOrThrow(vehicle.externalId);
    return [...state.seed.capabilities];
  }

  async listVehicles(): Promise<VehicleInfo[]> {
    return Array.from(this.vehicles.values()).map((s) => ({
      externalId: s.seed.externalId,
      vin: s.seed.vin,
      displayName: s.seed.displayName,
      make: s.seed.make,
      model: s.seed.model,
      year: s.seed.year,
      trim: s.seed.trim,
      color: s.seed.color,
      onlineState: s.onlineState,
      extensions: {
        simulatedMode: s.mode,
        batteryCapacityKwh: s.seed.batteryCapacityKwh,
      },
    }));
  }

  /**
   * Sleep-safe online state check — never alters vehicle sleep state.
   */
  async getOnlineState(vehicle: VehicleRef): Promise<VehicleOnlineState> {
    const state = this.getStateOrThrow(vehicle.externalId);
    return state.onlineState;
  }

  async getSnapshot(vehicle: VehicleRef, opts?: SnapshotOptions): Promise<CanonicalSnapshot> {
    const s = this.getStateOrThrow(vehicle.externalId);
    const caps = new Set(s.seed.capabilities);
    const rangeKm = round2((s.soc / 100) * s.seed.ratedRangeKm);

    const remainingKwh = Math.max(
      0,
      ((s.chargeLimitSoc - s.soc) / 100) * s.seed.batteryCapacityKwh,
    );
    const minutesToFull =
      s.mode === 'charging' && s.chargerPowerKw > 0
        ? Math.ceil((remainingKwh / s.chargerPowerKw) * 60)
        : 0;

    const snapshot: CanonicalSnapshot = {
      vehicleId: vehicle.id,
      timestamp: this.nowMs,
      source: 'poll',
      onlineState: s.onlineState,
      battery: caps.has('battery')
        ? {
            soc: round2(s.soc),
            usableSoc: round2(Math.max(0, s.soc - 1)),
            rangeKm,
            idealRangeKm: round2(rangeKm * 1.04),
            estRangeKm: round2(rangeKm * 0.94),
            capacityKwh: s.seed.batteryCapacityKwh,
            heaterActive: s.mode === 'charging' && s.isDcFastCharge && s.soc < 30,
          }
        : undefined,
      charging: caps.has('charging')
        ? {
            state: s.chargingState,
            powerKw: round2(s.chargerPowerKw),
            voltage: s.chargerVoltage,
            currentA: s.chargerCurrentA,
            maxCurrentA: s.isDcFastCharge ? 500 : 48,
            phases: s.isDcFastCharge ? 0 : 1,
            energyAddedKwh: round2(s.energyAddedKwh),
            chargeLimitSoc: s.chargeLimitSoc,
            minutesToFull,
            fastChargerPresent: s.isDcFastCharge,
            fastChargerType: s.isDcFastCharge ? 'CCS' : undefined,
            portOpen: s.chargingState !== 'disconnected',
            portLatched: s.chargingState === 'charging' || s.chargingState === 'complete',
          }
        : undefined,
      climate: caps.has('climate')
        ? {
            insideTempC: round2(s.insideTempC),
            outsideTempC: round2(s.outsideTempC),
            isClimateOn: s.isClimateOn,
            driverTempSettingC: s.driverTempSettingC,
            passengerTempSettingC: s.passengerTempSettingC,
            defrostMode: false,
            preconditioning: s.isClimateOn && s.mode === 'parked',
          }
        : undefined,
      drive: {
        gear: s.mode === 'driving' ? 'D' : 'P',
        speedKmh: round2(s.speedKmh),
        powerKw: round2(s.drivePowerKw),
        odometerKm: round2(s.odometerKm),
      },
      location:
        caps.has('location') && opts?.includeLocation !== false
          ? {
              latitude: s.latitude,
              longitude: s.longitude,
              heading: s.heading,
              elevationM: s.elevationM,
              accuracyM: 4,
              gpsTimestamp: this.nowMs,
            }
          : undefined,
      closures: caps.has('closures')
        ? {
            locked: s.locked,
            sentryMode: s.sentryMode,
            doorsOpen: { fl: false, fr: false, rl: false, rr: false },
            windowsOpen: { fl: false, fr: false, rl: false, rr: false },
            trunkOpen: false,
            frunkOpen: false,
            isUserPresent: s.mode === 'driving',
          }
        : undefined,
      tires: caps.has('tires')
        ? {
            pressureBar: { ...s.tirePressureBar },
            warning: false,
          }
        : undefined,
      software: caps.has('software') && s.seed.softwareVersion
        ? {
            version: s.seed.softwareVersion,
            updateStatus: 'none',
          }
        : undefined,
      extensions: {
        provider: 'simulator',
        simulatedMode: s.mode,
      },
    };

    return snapshot;
  }

  // --- Demo Mode Simulation Controls ---

  getSimulatedMode(externalId: string): SimulatedMode {
    return this.getStateOrThrow(externalId).mode;
  }

  getNowMs(): number {
    return this.nowMs;
  }

  triggerDrive(externalId: string): void {
    const s = this.getStateOrThrow(externalId);
    s.mode = 'driving';
    s.onlineState = 'online';
    s.locked = true;
    s.chargingState = 'disconnected';
    s.isDcFastCharge = false;
    s.chargerPowerKw = 0;
    s.chargerVoltage = 0;
    s.chargerCurrentA = 0;
    s.isClimateOn = true;

    const pos = sampleRouteAtDistance(SCENIC_BAY_LOOP, s.routeDistanceKm);
    s.speedKmh = pos.speedKmh;
    s.drivePowerKw = round2(14 + pos.speedKmh * 0.22);
  }

  triggerCharge(externalId: string, dc = false, chargeLimitSoc = 90): void {
    const s = this.getStateOrThrow(externalId);
    s.mode = 'charging';
    s.onlineState = 'online';
    s.speedKmh = 0;
    s.drivePowerKw = 0;
    s.isDcFastCharge = dc;
    s.chargeLimitSoc = Math.min(100, Math.max(50, chargeLimitSoc));
    s.energyAddedKwh = 0;
    s.chargingState = s.soc >= s.chargeLimitSoc ? 'complete' : 'charging';
    this.updateChargerElectricals(s);
  }

  triggerPark(externalId: string): void {
    const s = this.getStateOrThrow(externalId);
    s.mode = 'parked';
    s.onlineState = 'online';
    s.speedKmh = 0;
    s.drivePowerKw = 0;
    s.chargingState = 'disconnected';
    s.isDcFastCharge = false;
    s.chargerPowerKw = 0;
    s.chargerVoltage = 0;
    s.chargerCurrentA = 0;
    s.isClimateOn = false;
  }

  triggerSleep(externalId: string): void {
    const s = this.getStateOrThrow(externalId);
    this.triggerPark(externalId);
    s.mode = 'asleep';
    s.onlineState = 'asleep';
  }

  /**
   * Advances simulation time and physics for a single vehicle by `seconds`.
   */
  tick(externalId: string, seconds: number): void {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    this.nowMs += Math.round(seconds * 1000);
    const s = this.getStateOrThrow(externalId);
    this.advanceVehiclePhysics(s, seconds);
  }

  /**
   * Advances simulation time and physics for all simulated vehicles by `seconds`.
   */
  tickAll(seconds: number): void {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    this.nowMs += Math.round(seconds * 1000);
    for (const s of this.vehicles.values()) {
      this.advanceVehiclePhysics(s, seconds);
    }
  }

  private advanceVehiclePhysics(s: SimulatedVehicleState, seconds: number): void {
    const hours = seconds / 3600;

    if (s.mode === 'driving') {
      const currentPos = sampleRouteAtDistance(SCENIC_BAY_LOOP, s.routeDistanceKm);
      const distanceDeltaKm = currentPos.speedKmh * hours;
      s.routeDistanceKm += distanceDeltaKm;
      s.odometerKm = round2(s.odometerKm + distanceDeltaKm);

      const nextPos = sampleRouteAtDistance(SCENIC_BAY_LOOP, s.routeDistanceKm);
      s.latitude = nextPos.latitude;
      s.longitude = nextPos.longitude;
      s.heading = nextPos.heading;
      s.elevationM = nextPos.elevationM;
      s.speedKmh = nextPos.speedKmh;

      // Energy consumption: ~165 Wh/km base + elevation grade adjustment
      const gradeFactor = nextPos.elevationDeltaM > 0 ? 1.18 : nextPos.elevationDeltaM < 0 ? 0.82 : 1.0;
      const energyUsedKwh = distanceDeltaKm * 0.165 * gradeFactor;
      s.drivePowerKw = round2(hours > 0 ? energyUsedKwh / hours : 0);

      const socDrop = (energyUsedKwh / s.seed.batteryCapacityKwh) * 100;
      s.soc = Math.max(5, round2(s.soc - socDrop));

      // Gently converge cabin temperature toward target
      s.insideTempC += (s.driverTempSettingC - s.insideTempC) * Math.min(1, seconds / 180);

      if (s.soc <= 5) {
        this.triggerPark(s.seed.externalId);
      }
      return;
    }

    if (s.mode === 'charging') {
      if (s.soc >= s.chargeLimitSoc) {
        s.chargingState = 'complete';
        s.chargerPowerKw = 0;
        s.chargerCurrentA = 0;
        return;
      }

      this.updateChargerElectricals(s);
      const maxEnergyNeededKwh = ((s.chargeLimitSoc - s.soc) / 100) * s.seed.batteryCapacityKwh;
      const energyDeliveredKwh = Math.min(maxEnergyNeededKwh, s.chargerPowerKw * hours);
      s.energyAddedKwh = round2(s.energyAddedKwh + energyDeliveredKwh);
      s.soc = Math.min(
        s.chargeLimitSoc,
        round2(s.soc + (energyDeliveredKwh / s.seed.batteryCapacityKwh) * 100),
      );

      if (s.soc >= s.chargeLimitSoc) {
        s.chargingState = 'complete';
        s.chargerPowerKw = 0;
        s.chargerCurrentA = 0;
      } else {
        this.updateChargerElectricals(s);
      }
      return;
    }

    if (s.mode === 'parked') {
      // Minimal idle / sentry drain; cabin drifts toward outside temp
      const idleKw = s.sentryMode ? 0.28 : 0.03;
      const socDrop = ((idleKw * hours) / s.seed.batteryCapacityKwh) * 100;
      s.soc = Math.max(0, round2(s.soc - socDrop));
      s.insideTempC += (s.outsideTempC - s.insideTempC) * Math.min(1, seconds / 1200);
      return;
    }

    // asleep: ultra-low drain (~0.01 kW)
    const sleepDrop = ((0.01 * hours) / s.seed.batteryCapacityKwh) * 100;
    s.soc = Math.max(0, round2(s.soc - sleepDrop));
  }

  private updateChargerElectricals(s: SimulatedVehicleState): void {
    if (s.chargingState !== 'charging') {
      s.chargerPowerKw = 0;
      s.chargerCurrentA = 0;
      s.chargerVoltage = s.isDcFastCharge ? 400 : 240;
      return;
    }

    if (s.isDcFastCharge) {
      const powerKw = Math.min(computeDcChargePowerKw(s.soc), s.seed.maxDcKw ?? 250);
      s.chargerPowerKw = powerKw;
      s.chargerVoltage = 400;
      s.chargerCurrentA = Math.round((powerKw * 1000) / s.chargerVoltage);
    } else {
      // 11 kW Level 2 AC (240V * 46A)
      s.chargerPowerKw = 11.0;
      s.chargerVoltage = 240;
      s.chargerCurrentA = 46;
    }
  }

  private getStateOrThrow(externalId: string): SimulatedVehicleState {
    const state = this.vehicles.get(externalId);
    if (!state) {
      throw new Error(`Simulated vehicle "${externalId}" not found`);
    }
    return state;
  }
}
