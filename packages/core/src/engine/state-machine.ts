import type {
  BudgetStatus,
  CanonicalSnapshot,
  ChargerType,
  ChargeSession,
  DomainEvent,
  Drive,
  ParkingSession,
  PollingConfig,
  Position,
  VehicleOnlineState,
  VehicleState,
} from '../types/canonical.js';
import { POLLING_PRESETS } from './cost-governor.js';

const EARTH_RADIUS_M = 6_371_000;

/** Longer gaps (polling disabled, budget paused) may span many trips, so nothing is rebuilt. */
const MAX_RECONSTRUCT_GAP_MS = 6 * 60 * 60_000;
/** A parked battery can drift up by a point as it warms; a real charge adds more. */
const MIN_RECONSTRUCT_SOC_GAIN = 2;
const RECONSTRUCTED_DRIVE_NOTE_PREFIX = 'Reconstructed from odometer readings:';
const RECONSTRUCTED_DRIVE_NOTE =
  'Reconstructed from odometer readings: the drive happened between two checks, so its times are approximate and it has no route.';
const RECONSTRUCTED_CHARGE_NOTE_PREFIX = 'Reconstructed from battery readings:';
const RECONSTRUCTED_CHARGE_NOTE =
  'Reconstructed from battery readings: the charge happened between two checks, so its times are approximate.';

/** True for the note the app puts on drives it rebuilt, also when the owner added to it. */
export function isReconstructedDriveNote(notes: string | null | undefined): boolean {
  return typeof notes === 'string' && notes.startsWith(RECONSTRUCTED_DRIVE_NOTE_PREFIX);
}

/** The same for charges. */
export function isReconstructedChargeNote(notes: string | null | undefined): boolean {
  return typeof notes === 'string' && notes.startsWith(RECONSTRUCTED_CHARGE_NOTE_PREFIX);
}

/** Distance between two odometer readings, or 0 when a parked car may only have rounded up. */
function odometerGainKm(
  before: number | undefined,
  after: number | undefined,
  isDriving: boolean,
): number {
  if (before === undefined || after === undefined) return 0;
  const gain = after - before;
  if (isDriving) return Math.max(0, gain);
  // Some brands report whole kilometres, where a single step can be a late rounding update
  const minimum = Number.isInteger(before) && Number.isInteger(after) ? 2 : 0.5;
  return gain >= minimum ? gain : 0;
}

/** What changed while the vehicle was not being observed. */
interface UnobservedActivity {
  before: CanonicalSnapshot;
  /** Latest moment the vehicle is known to have still been parked. */
  since: number;
  distanceKm: number;
  socGain: number;
  /** A charge was running at the last check, and ended somewhere in this gap. */
  wasCharging: boolean;
}

/**
 * Computes great-circle distance in meters between two WGS84 coordinates.
 */
export function haversineDistanceM(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

/**
 * Downsampling filter for GPS positions to protect Cloudflare D1 write quotas.
 * Returns true if `next` should be persisted relative to `prev`.
 */
export function shouldRecordPosition(
  prev: Position | null,
  next: Position,
  config: Pick<PollingConfig, 'minPositionIntervalSec' | 'minPositionDistanceM'>,
): boolean {
  if (!prev) return true;
  const elapsedSec = (next.timestamp - prev.timestamp) / 1000;
  if (elapsedSec >= config.minPositionIntervalSec) {
    return true;
  }
  const distanceM = haversineDistanceM(
    prev.latitude,
    prev.longitude,
    next.latitude,
    next.longitude,
  );
  return distanceM >= config.minPositionDistanceM;
}

export interface VehicleMachineState {
  vehicleId: string;
  state: VehicleState;
  onlineState: VehicleOnlineState;
  parkedSince: number | null;
  parkedPollAttempt: number;
  asleepSince: number | null;
  activeDrive: Drive | null;
  activeCharge: ChargeSession | null;
  activeParking: ParkingSession | null;
  lastSnapshot: CanonicalSnapshot | null;
  lastPosition: Position | null;
  lastDrivePoint: { latitude: number; longitude: number } | null;
  driveHaversineKm: number;
  driveTempSum: number;
  driveTempSamples: number;
  chargePowerSum: number;
  chargePowerSamples: number;
  nominalBatteryCapacityKwh: number | null;
  lastUpdatedAt: number | null;
}

export interface StateTransitionResult {
  previousState: VehicleState;
  nextState: VehicleState;
  stateChanged: boolean;
  events: DomainEvent[];
  drivesToSave: Drive[];
  chargesToSave: ChargeSession[];
  parkingsToSave: ParkingSession[];
  positionToSave: Position | null;
  /**
   * Seconds until the next `vehicle_data` poll, or `null` if polling should STOP
   * (either because parked backoff finished so the car can sleep, or budget paused).
   */
  nextPollDelaySec: number | null;
}

export interface StateMachineOptions {
  vehicleId: string;
  initialState?: Partial<VehicleMachineState>;
  nominalBatteryCapacityKwh?: number | null;
  idGenerator?: () => string;
}

function defaultIdGenerator(): string {
  return crypto.randomUUID();
}

function classifySnapshotState(snapshot: CanonicalSnapshot): VehicleState {
  if (snapshot.onlineState === 'asleep') return 'asleep';
  if (snapshot.onlineState === 'offline') return 'offline';

  const gear = snapshot.drive?.gear;
  const speed = snapshot.drive?.speedKmh ?? 0;
  if (gear === 'D' || gear === 'R' || speed > 1) {
    return 'driving';
  }

  const chargeState = snapshot.charging?.state;
  const chargePower = snapshot.charging?.powerKw ?? 0;
  if (chargeState === 'charging' || chargeState === 'starting' || chargePower > 0.1) {
    return 'charging';
  }

  return 'parked';
}

function detectChargerType(snapshot: CanonicalSnapshot, current: ChargerType): ChargerType {
  if (snapshot.charging?.fastChargerPresent) return 'dc';
  const power = snapshot.charging?.powerKw ?? 0;
  if (power >= 25) return 'dc';
  if (power > 0 && current === 'unknown') return 'ac';
  return current;
}

export class VehicleStateMachine {
  private machine: VehicleMachineState;
  private readonly generateId: () => string;

  constructor(options: StateMachineOptions) {
    this.generateId = options.idGenerator ?? defaultIdGenerator;
    this.machine = {
      vehicleId: options.vehicleId,
      state: 'asleep',
      onlineState: 'asleep',
      parkedSince: null,
      parkedPollAttempt: 0,
      asleepSince: null,
      activeDrive: null,
      activeCharge: null,
      activeParking: null,
      lastSnapshot: null,
      lastPosition: null,
      lastDrivePoint: null,
      driveHaversineKm: 0,
      driveTempSum: 0,
      driveTempSamples: 0,
      chargePowerSum: 0,
      chargePowerSamples: 0,
      nominalBatteryCapacityKwh: options.nominalBatteryCapacityKwh ?? null,
      lastUpdatedAt: null,
      ...options.initialState,
    };
  }

  getState(): Readonly<VehicleMachineState> {
    return this.machine;
  }

  /** For a capacity the owner entered while the car was already being tracked. */
  setNominalBatteryCapacity(capacityKwh: number | null): void {
    this.machine.nominalBatteryCapacityKwh = capacityKwh;
  }

  /**
   * Computes the delay in seconds until the next `vehicle_data` poll.
   * Returns `null` when polling should STOP (e.g. car is asleep/offline,
   * parked backoff is exhausted so the car can sleep, or budget is paused).
   */
  getNextPollDelaySec(
    pollingConfig: PollingConfig = POLLING_PRESETS.frugal,
    budgetStatus?: BudgetStatus,
  ): number | null {
    if (budgetStatus && !budgetStatus.allowPolling) {
      return null;
    }

    const multiplier =
      budgetStatus && Number.isFinite(budgetStatus.pollingMultiplier)
        ? Math.max(1, budgetStatus.pollingMultiplier)
        : 1;

    switch (this.machine.state) {
      case 'asleep':
      case 'offline':
        // Never poll vehicle_data while asleep/offline; caller uses cheap non-waking heartbeat.
        return null;
      case 'driving':
        return Math.round(pollingConfig.drivingIntervalSec * multiplier);
      case 'charging':
        return Math.round(pollingConfig.chargingIntervalSec * multiplier);
      case 'parked': {
        const idx = this.machine.parkedPollAttempt;
        if (idx >= pollingConfig.parkedBackoffSec.length) {
          // Stop polling entirely so the vehicle can enter deep sleep.
          return null;
        }
        const baseDelay = pollingConfig.parkedBackoffSec[idx];
        return baseDelay === undefined ? null : Math.round(baseDelay * multiplier);
      }
    }
  }

  /**
   * Handles a non-waking online status heartbeat (`listVehicles` / `getOnlineState`).
   */
  processOnlineState(
    onlineState: VehicleOnlineState,
    timestamp: number = Date.now(),
    pollingConfig: PollingConfig = POLLING_PRESETS.frugal,
    budgetStatus?: BudgetStatus,
  ): StateTransitionResult {
    const previousState = this.machine.state;
    const events: DomainEvent[] = [];
    const drivesToSave: Drive[] = [];
    const chargesToSave: ChargeSession[] = [];
    const parkingsToSave: ParkingSession[] = [];

    this.machine.onlineState = onlineState;
    this.machine.lastUpdatedAt = timestamp;

    if (onlineState === 'asleep' || onlineState === 'offline') {
      const nextState: VehicleState = onlineState;
      this.closeActiveDrive(timestamp, null, drivesToSave, events);
      this.closeActiveCharge(timestamp, null, chargesToSave, events);

      if (onlineState === 'asleep' && this.machine.asleepSince === null) {
        this.machine.asleepSince = timestamp;
      }

      if (this.machine.activeParking) {
        this.updateActiveParkingDuration(timestamp);
        parkingsToSave.push({ ...this.machine.activeParking });
      }

      this.machine.state = nextState;
      this.machine.parkedPollAttempt = 0;

      if (previousState !== nextState) {
        events.push({
          type: 'state_changed',
          vehicleId: this.machine.vehicleId,
          previousState,
          nextState,
          timestamp,
        });
      }

      return {
        previousState,
        nextState,
        stateChanged: previousState !== nextState,
        events,
        drivesToSave,
        chargesToSave,
        parkingsToSave,
        positionToSave: null,
        nextPollDelaySec: this.getNextPollDelaySec(pollingConfig, budgetStatus),
      };
    }

    // Vehicle came online from asleep/offline -> transition to parked until snapshot arrives
    if (previousState === 'asleep' || previousState === 'offline') {
      if (this.machine.asleepSince !== null && this.machine.activeParking) {
        const asleepDeltaSec = Math.max(0, Math.round((timestamp - this.machine.asleepSince) / 1000));
        this.machine.activeParking.asleepDurationSec += asleepDeltaSec;
      }
      this.machine.asleepSince = null;
      this.machine.state = 'parked';
      this.machine.parkedSince = this.machine.parkedSince ?? timestamp;
      this.machine.parkedPollAttempt = 0;

      events.push({
        type: 'state_changed',
        vehicleId: this.machine.vehicleId,
        previousState,
        nextState: 'parked',
        timestamp,
      });

      return {
        previousState,
        nextState: 'parked',
        stateChanged: true,
        events,
        drivesToSave,
        chargesToSave,
        parkingsToSave,
        positionToSave: null,
        nextPollDelaySec: this.getNextPollDelaySec(pollingConfig, budgetStatus),
      };
    }

    return {
      previousState,
      nextState: this.machine.state,
      stateChanged: false,
      events,
      drivesToSave,
      chargesToSave,
      parkingsToSave,
      positionToSave: null,
      nextPollDelaySec: this.getNextPollDelaySec(pollingConfig, budgetStatus),
    };
  }

  /**
   * Processes a full `CanonicalSnapshot` from polling or streaming,
   * updating sessions, emitting domain events, and returning the next poll delay.
   */
  processSnapshot(
    snapshot: CanonicalSnapshot,
    pollingConfig: PollingConfig = POLLING_PRESETS.frugal,
    budgetStatus?: BudgetStatus,
  ): StateTransitionResult {
    const timestamp = snapshot.timestamp;
    const previousState = this.machine.state;
    const nextState = classifySnapshotState(snapshot);

    const events: DomainEvent[] = [];
    const drivesToSave: Drive[] = [];
    const chargesToSave: ChargeSession[] = [];
    const parkingsToSave: ParkingSession[] = [];
    let positionToSave: Position | null = null;

    if (snapshot.battery?.capacityKwh && snapshot.battery.capacityKwh > 0) {
      this.machine.nominalBatteryCapacityKwh = snapshot.battery.capacityKwh;
    }

    if (this.machine.asleepSince !== null && snapshot.onlineState === 'online') {
      if (this.machine.activeParking) {
        const asleepDeltaSec = Math.max(0, Math.round((timestamp - this.machine.asleepSince) / 1000));
        this.machine.activeParking.asleepDurationSec += asleepDeltaSec;
      }
      this.machine.asleepSince = null;
    }

    const unobserved = this.findUnobservedActivity(
      snapshot,
      nextState === 'driving',
      pollingConfig.sparse === true,
    );
    const leftCharger = unobserved !== null && unobserved.wasCharging && unobserved.distanceKm > 0;

    this.machine.onlineState = snapshot.onlineState;
    this.machine.lastSnapshot = snapshot;
    this.machine.lastUpdatedAt = timestamp;

    // Close sessions that no longer match nextState
    if (nextState !== 'driving' && this.machine.activeDrive) {
      this.closeActiveDrive(timestamp, snapshot, drivesToSave, events);
    }
    if ((nextState !== 'charging' || leftCharger) && this.machine.activeCharge) {
      // After a drive, this snapshot's battery level no longer belongs to the charge
      this.closeActiveCharge(timestamp, leftCharger ? null : snapshot, chargesToSave, events);
    }
    if (unobserved && unobserved.distanceKm > 0) {
      // The car left its spot: end that parking session with the readings from before the gap
      this.closeActiveParking(unobserved.since, unobserved.before, parkingsToSave, events);
      if (nextState !== 'driving') {
        this.reconstructDrive(unobserved, snapshot, drivesToSave, events);
      }
    }
    if (
      unobserved &&
      !unobserved.wasCharging &&
      unobserved.socGain >= MIN_RECONSTRUCT_SOC_GAIN &&
      nextState !== 'charging'
    ) {
      this.reconstructCharge(unobserved, snapshot, chargesToSave, events);
    }
    if ((nextState === 'driving' || nextState === 'charging') && this.machine.activeParking) {
      this.closeActiveParking(timestamp, snapshot, parkingsToSave, events);
    }

    // Open or update session for nextState
    if (nextState === 'driving') {
      this.machine.parkedSince = null;
      this.machine.parkedPollAttempt = 0;

      if (!this.machine.activeDrive) {
        this.openDrive(snapshot, drivesToSave, events, unobserved);
      } else {
        this.updateActiveDrive(snapshot, drivesToSave);
      }

      positionToSave = this.maybeBuildPosition(
        snapshot,
        this.machine.activeDrive?.id ?? null,
        pollingConfig,
      );
    } else if (nextState === 'charging') {
      this.machine.parkedSince = null;
      this.machine.parkedPollAttempt = 0;

      if (!this.machine.activeCharge) {
        this.openCharge(snapshot, chargesToSave, events, pollingConfig.sparse === true, unobserved);
      } else {
        this.updateActiveCharge(snapshot, chargesToSave);
      }
    } else if (nextState === 'parked') {
      if (previousState === 'parked') {
        this.machine.parkedPollAttempt += 1;
      } else {
        this.machine.parkedSince = timestamp;
        this.machine.parkedPollAttempt = 0;
      }

      if (!this.machine.activeParking) {
        this.openParking(snapshot, parkingsToSave, events);
      } else {
        this.updateActiveParking(snapshot, parkingsToSave);
      }
    } else {
      // asleep or offline
      if (nextState === 'asleep' && this.machine.asleepSince === null) {
        this.machine.asleepSince = timestamp;
      }
      this.machine.parkedPollAttempt = 0;
    }

    this.machine.state = nextState;

    if (previousState !== nextState) {
      events.push({
        type: 'state_changed',
        vehicleId: this.machine.vehicleId,
        previousState,
        nextState,
        timestamp,
      });
    }

    return {
      previousState,
      nextState,
      stateChanged: previousState !== nextState,
      events,
      drivesToSave,
      chargesToSave,
      parkingsToSave,
      positionToSave,
      nextPollDelaySec: this.getNextPollDelaySec(pollingConfig, budgetStatus),
    };
  }

  private findUnobservedActivity(
    snapshot: CanonicalSnapshot,
    isDriving: boolean,
    sparse: boolean,
  ): UnobservedActivity | null {
    const { lastSnapshot: before, activeDrive, activeCharge, state, lastUpdatedAt } = this.machine;
    if (!before || activeDrive || snapshot.onlineState !== 'online') return null;
    // With frequent checks a running charge leaves no time for anything else
    if (activeCharge && !sparse) return null;

    // While asleep, every status check proves the car was still parked
    const since =
      state === 'asleep' && lastUpdatedAt !== null
        ? Math.max(before.timestamp, lastUpdatedAt)
        : before.timestamp;
    const gapMs = snapshot.timestamp - since;
    if (gapMs <= 0 || gapMs > MAX_RECONSTRUCT_GAP_MS) return null;

    return {
      before,
      since,
      distanceKm: odometerGainKm(
        before.drive?.odometerKm,
        snapshot.drive?.odometerKm,
        isDriving,
      ),
      socGain: (snapshot.battery?.soc ?? 0) - (before.battery?.soc ?? Number.POSITIVE_INFINITY),
      wasCharging: activeCharge !== null,
    };
  }

  /** Records a whole drive that started and ended between two snapshots. */
  private reconstructDrive(
    { before, since, distanceKm, socGain, wasCharging }: UnobservedActivity,
    snapshot: CanonicalSnapshot,
    drivesToSave: Drive[],
    events: DomainEvent[],
  ): void {
    const startSoc = before.battery?.soc ?? null;
    const endSoc = snapshot.battery?.soc ?? null;
    const capacityKwh = snapshot.battery?.capacityKwh ?? this.machine.nominalBatteryCapacityKwh;
    // A battery level from before the drive says nothing about it
    const outdated =
      before.extensions?.batteryOutdated === true || snapshot.extensions?.batteryOutdated === true;
    // A charge in the same gap hides how much the drive itself used
    const energyUsedKwh =
      !outdated && startSoc !== null && endSoc !== null && capacityKwh && socGain <= 0 && !wasCharging
        ? Number((((startSoc - endSoc) / 100) * capacityKwh).toFixed(3))
        : null;

    const drive: Drive = {
      id: this.generateId(),
      vehicleId: this.machine.vehicleId,
      startedAt: since,
      endedAt: snapshot.timestamp,
      status: 'completed',
      startLatitude: before.location?.latitude ?? null,
      startLongitude: before.location?.longitude ?? null,
      endLatitude: snapshot.location?.latitude ?? null,
      endLongitude: snapshot.location?.longitude ?? null,
      startOdometerKm: before.drive?.odometerKm ?? null,
      endOdometerKm: snapshot.drive?.odometerKm ?? null,
      distanceKm: Number(distanceKm.toFixed(3)),
      durationSec: Math.round((snapshot.timestamp - since) / 1000),
      startSoc,
      endSoc,
      energyUsedKwh,
      efficiencyWhPerKm:
        energyUsedKwh !== null ? Number(((energyUsedKwh * 1000) / distanceKm).toFixed(1)) : null,
      maxSpeedKmh: null,
      avgSpeedKmh: null,
      outsideTempAvgC: snapshot.climate?.outsideTempC ?? null,
      tag: 'untagged',
      notes: RECONSTRUCTED_DRIVE_NOTE,
      reconstructed: true,
      createdAt: snapshot.timestamp,
      updatedAt: snapshot.timestamp,
    };
    drivesToSave.push(drive);
    events.push({
      type: 'drive_completed',
      vehicleId: this.machine.vehicleId,
      drive,
      timestamp: snapshot.timestamp,
    });
  }

  /** Records a whole charge that started and ended between two snapshots. */
  private reconstructCharge(
    { before, since, distanceKm, socGain }: UnobservedActivity,
    snapshot: CanonicalSnapshot,
    chargesToSave: ChargeSession[],
    events: DomainEvent[],
  ): void {
    const reported = snapshot.charging?.energyAddedKwh ?? 0;
    const capacityKwh = snapshot.battery?.capacityKwh ?? this.machine.nominalBatteryCapacityKwh;
    // Cars keep reporting the last session's energy, so an unchanged value is not this charge
    const energyAddedKwh =
      reported > 0 && reported !== before.charging?.energyAddedKwh
        ? reported
        : capacityKwh
          ? Number(((socGain / 100) * capacityKwh).toFixed(3))
          : 0;
    if (energyAddedKwh <= 0) return;

    const stayedPut = distanceKm === 0;
    const chargeSession: ChargeSession = {
      id: this.generateId(),
      vehicleId: this.machine.vehicleId,
      startedAt: since,
      endedAt: snapshot.timestamp,
      status: 'completed',
      latitude: stayedPut ? (snapshot.location?.latitude ?? null) : null,
      longitude: stayedPut ? (snapshot.location?.longitude ?? null) : null,
      startSoc: stayedPut ? (before.battery?.soc ?? null) : null,
      endSoc: snapshot.battery?.soc ?? null,
      energyAddedKwh,
      energyUsedKwh: null,
      maxPowerKw: 0,
      avgPowerKw: null,
      chargerType: 'unknown',
      durationSec: Math.round((snapshot.timestamp - since) / 1000),
      cost: null,
      currency: null,
      tariffName: null,
      tag: 'untagged',
      notes: RECONSTRUCTED_CHARGE_NOTE,
      reconstructed: true,
      invoiceNumber: null,
      receiptFilename: null,
      receiptMimeType: null,
      receiptData: null,
      createdAt: snapshot.timestamp,
      updatedAt: snapshot.timestamp,
    };
    chargesToSave.push(chargeSession);
    events.push({
      type: 'charge_completed',
      vehicleId: this.machine.vehicleId,
      chargeSession,
      timestamp: snapshot.timestamp,
    });
  }

  private openDrive(
    snapshot: CanonicalSnapshot,
    drivesToSave: Drive[],
    events: DomainEvent[],
    unobserved: UnobservedActivity | null,
  ): void {
    const id = this.generateId();
    // The drive began before this snapshot: count it from where the car was last seen parked
    const start = unobserved && unobserved.distanceKm > 0 ? unobserved.before : snapshot;
    const startedAt = start === snapshot ? snapshot.timestamp : unobserved!.since;
    const startSoc =
      unobserved && unobserved.socGain > 0 ? snapshot.battery?.soc : start.battery?.soc;
    const drive: Drive = {
      id,
      vehicleId: this.machine.vehicleId,
      startedAt,
      endedAt: null,
      status: 'in_progress',
      startLatitude: start.location?.latitude ?? null,
      startLongitude: start.location?.longitude ?? null,
      endLatitude: snapshot.location?.latitude ?? null,
      endLongitude: snapshot.location?.longitude ?? null,
      startOdometerKm: start.drive?.odometerKm ?? null,
      endOdometerKm: snapshot.drive?.odometerKm ?? null,
      distanceKm: start === snapshot ? 0 : Number(unobserved!.distanceKm.toFixed(3)),
      durationSec: Math.round((snapshot.timestamp - startedAt) / 1000),
      startSoc: startSoc ?? null,
      endSoc: snapshot.battery?.soc ?? null,
      energyUsedKwh: null,
      efficiencyWhPerKm: null,
      maxSpeedKmh: snapshot.drive?.speedKmh ?? 0,
      avgSpeedKmh: snapshot.drive?.speedKmh ?? 0,
      outsideTempAvgC: snapshot.climate?.outsideTempC ?? null,
      tag: 'untagged',
      notes: null,
      createdAt: snapshot.timestamp,
      updatedAt: snapshot.timestamp,
    };

    this.machine.activeDrive = drive;
    this.machine.driveHaversineKm = 0;
    this.machine.lastDrivePoint = snapshot.location
      ? { latitude: snapshot.location.latitude, longitude: snapshot.location.longitude }
      : null;
    this.machine.driveTempSum = snapshot.climate?.outsideTempC ?? 0;
    this.machine.driveTempSamples = snapshot.climate?.outsideTempC !== undefined ? 1 : 0;

    drivesToSave.push({ ...drive });
    events.push({
      type: 'drive_started',
      vehicleId: this.machine.vehicleId,
      driveId: id,
      timestamp: snapshot.timestamp,
    });
  }

  private updateActiveDrive(snapshot: CanonicalSnapshot, drivesToSave: Drive[]): void {
    const drive = this.machine.activeDrive;
    if (!drive) return;

    this.applySnapshotToDrive(drive, snapshot);
    drivesToSave.push({ ...drive });
  }

  private closeActiveDrive(
    timestamp: number,
    snapshot: CanonicalSnapshot | null,
    drivesToSave: Drive[],
    events: DomainEvent[],
  ): void {
    const drive = this.machine.activeDrive;
    if (!drive) return;

    if (snapshot) {
      this.applySnapshotToDrive(drive, snapshot);
    }

    drive.endedAt = timestamp;
    drive.status = 'completed';
    drive.durationSec = Math.max(0, Math.round((timestamp - drive.startedAt) / 1000));
    drive.updatedAt = timestamp;

    if (drive.durationSec > 0 && drive.distanceKm > 0) {
      drive.avgSpeedKmh = Number(((drive.distanceKm / drive.durationSec) * 3600).toFixed(2));
    }

    const completedDrive = { ...drive };
    drivesToSave.push(completedDrive);
    events.push({
      type: 'drive_completed',
      vehicleId: this.machine.vehicleId,
      drive: completedDrive,
      timestamp,
    });

    this.machine.activeDrive = null;
    this.machine.lastDrivePoint = null;
    this.machine.driveHaversineKm = 0;
    this.machine.driveTempSum = 0;
    this.machine.driveTempSamples = 0;
  }

  private applySnapshotToDrive(drive: Drive, snapshot: CanonicalSnapshot): void {
    if (snapshot.location) {
      if (this.machine.lastDrivePoint) {
        const segmentM = haversineDistanceM(
          this.machine.lastDrivePoint.latitude,
          this.machine.lastDrivePoint.longitude,
          snapshot.location.latitude,
          snapshot.location.longitude,
        );
        this.machine.driveHaversineKm += segmentM / 1000;
      }
      this.machine.lastDrivePoint = {
        latitude: snapshot.location.latitude,
        longitude: snapshot.location.longitude,
      };
      drive.endLatitude = snapshot.location.latitude;
      drive.endLongitude = snapshot.location.longitude;
    }

    if (snapshot.drive?.odometerKm !== undefined) {
      if (drive.startOdometerKm == null) {
        drive.startOdometerKm = snapshot.drive.odometerKm;
      }
      drive.endOdometerKm = snapshot.drive.odometerKm;
    }

    const odoDelta =
      drive.startOdometerKm != null && drive.endOdometerKm != null
        ? Math.max(0, drive.endOdometerKm - drive.startOdometerKm)
        : 0;
    drive.distanceKm = Number(
      (odoDelta > 0 ? odoDelta : this.machine.driveHaversineKm).toFixed(3),
    );

    drive.durationSec = Math.max(0, Math.round((snapshot.timestamp - drive.startedAt) / 1000));

    if (snapshot.drive?.speedKmh !== undefined) {
      drive.maxSpeedKmh = Math.max(drive.maxSpeedKmh ?? 0, snapshot.drive.speedKmh);
    }

    if (drive.durationSec > 0 && drive.distanceKm > 0) {
      drive.avgSpeedKmh = Number(((drive.distanceKm / drive.durationSec) * 3600).toFixed(2));
    }

    if (snapshot.battery?.soc !== undefined) {
      if (drive.startSoc == null) {
        drive.startSoc = snapshot.battery.soc;
      }
      drive.endSoc = snapshot.battery.soc;
    }

    const capacityKwh = snapshot.battery?.capacityKwh ?? this.machine.nominalBatteryCapacityKwh;
    if (
      capacityKwh != null &&
      capacityKwh > 0 &&
      drive.startSoc != null &&
      drive.endSoc != null
    ) {
      const socUsed = Math.max(0, drive.startSoc - drive.endSoc);
      const energyUsedKwh = Number(((socUsed / 100) * capacityKwh).toFixed(3));
      drive.energyUsedKwh = energyUsedKwh;
      if (drive.distanceKm > 0.05) {
        drive.efficiencyWhPerKm = Number(((energyUsedKwh * 1000) / drive.distanceKm).toFixed(1));
      }
    }

    if (snapshot.climate?.outsideTempC !== undefined) {
      this.machine.driveTempSum += snapshot.climate.outsideTempC;
      this.machine.driveTempSamples += 1;
      drive.outsideTempAvgC = Number(
        (this.machine.driveTempSum / this.machine.driveTempSamples).toFixed(1),
      );
    }

    drive.updatedAt = snapshot.timestamp;
  }

  private openCharge(
    snapshot: CanonicalSnapshot,
    chargesToSave: ChargeSession[],
    events: DomainEvent[],
    sparse: boolean,
    unobserved: UnobservedActivity | null,
  ): void {
    const id = this.generateId();
    // With checks far apart, count the charge from the last check that did not see it
    const gap = sparse && !unobserved?.wasCharging ? unobserved : null;
    const startSoc =
      gap && gap.distanceKm === 0 ? gap.before.battery?.soc : snapshot.battery?.soc;
    const powerKw = Math.max(0, snapshot.charging?.powerKw ?? 0);
    const session: ChargeSession = {
      id,
      vehicleId: this.machine.vehicleId,
      startedAt: gap?.since ?? snapshot.timestamp,
      endedAt: null,
      status: 'in_progress',
      latitude: snapshot.location?.latitude ?? null,
      longitude: snapshot.location?.longitude ?? null,
      startSoc: startSoc ?? null,
      endSoc: snapshot.battery?.soc ?? null,
      energyAddedKwh: Math.max(0, snapshot.charging?.energyAddedKwh ?? 0),
      energyUsedKwh: null,
      maxPowerKw: powerKw,
      avgPowerKw: powerKw > 0 ? powerKw : null,
      chargerType: detectChargerType(snapshot, 'unknown'),
      durationSec: 0,
      cost: null,
      currency: null,
      tariffName: null,
      tag: 'untagged',
      notes: sparse ? RECONSTRUCTED_CHARGE_NOTE : null,
      reconstructed: sparse,
      invoiceNumber: null,
      receiptFilename: null,
      receiptMimeType: null,
      receiptData: null,
      createdAt: snapshot.timestamp,
      updatedAt: snapshot.timestamp,
    };

    this.machine.activeCharge = session;
    this.machine.chargePowerSum = 0;
    this.machine.chargePowerSamples = 0;
    this.applySnapshotToCharge(session, snapshot);

    chargesToSave.push({ ...session });
    events.push({
      type: 'charge_started',
      vehicleId: this.machine.vehicleId,
      chargeSessionId: id,
      timestamp: snapshot.timestamp,
    });
  }

  private updateActiveCharge(
    snapshot: CanonicalSnapshot,
    chargesToSave: ChargeSession[],
  ): void {
    const session = this.machine.activeCharge;
    if (!session) return;

    this.applySnapshotToCharge(session, snapshot);
    chargesToSave.push({ ...session });
  }

  private closeActiveCharge(
    timestamp: number,
    snapshot: CanonicalSnapshot | null,
    chargesToSave: ChargeSession[],
    events: DomainEvent[],
  ): void {
    const session = this.machine.activeCharge;
    if (!session) return;

    if (snapshot) {
      this.applySnapshotToCharge(session, snapshot);
    }

    session.endedAt = timestamp;
    session.status = 'completed';
    session.durationSec = Math.max(0, Math.round((timestamp - session.startedAt) / 1000));
    session.updatedAt = timestamp;

    const completed = { ...session };
    chargesToSave.push(completed);
    events.push({
      type: 'charge_completed',
      vehicleId: this.machine.vehicleId,
      chargeSession: completed,
      timestamp,
    });

    this.machine.activeCharge = null;
    this.machine.chargePowerSum = 0;
    this.machine.chargePowerSamples = 0;
  }

  private applySnapshotToCharge(session: ChargeSession, snapshot: CanonicalSnapshot): void {
    if (snapshot.battery?.soc !== undefined) {
      if (session.startSoc == null) {
        session.startSoc = snapshot.battery.soc;
      }
      session.endSoc = snapshot.battery.soc;
    }

    if (snapshot.charging?.energyAddedKwh !== undefined) {
      session.energyAddedKwh = Math.max(session.energyAddedKwh, snapshot.charging.energyAddedKwh);
    } else if (session.startSoc != null && session.endSoc != null) {
      // Some makers report no energy, so estimate it from the battery level
      const capacityKwh = snapshot.battery?.capacityKwh ?? this.machine.nominalBatteryCapacityKwh;
      const gainKwh = ((session.endSoc - session.startSoc) / 100) * (capacityKwh ?? 0);
      session.energyAddedKwh = Math.max(session.energyAddedKwh, Number(gainKwh.toFixed(3)));
    }

    const powerKw = snapshot.charging?.powerKw ?? 0;
    if (powerKw > 0) {
      session.maxPowerKw = Math.max(session.maxPowerKw, powerKw);
      this.machine.chargePowerSum += powerKw;
      this.machine.chargePowerSamples += 1;
      session.avgPowerKw = Number(
        (this.machine.chargePowerSum / this.machine.chargePowerSamples).toFixed(2),
      );
    }

    session.chargerType = detectChargerType(snapshot, session.chargerType);
    session.durationSec = Math.max(0, Math.round((snapshot.timestamp - session.startedAt) / 1000));
    session.updatedAt = snapshot.timestamp;
  }

  private openParking(
    snapshot: CanonicalSnapshot,
    parkingsToSave: ParkingSession[],
    events: DomainEvent[],
  ): void {
    const id = this.generateId();
    const session: ParkingSession = {
      id,
      vehicleId: this.machine.vehicleId,
      startedAt: snapshot.timestamp,
      endedAt: null,
      status: 'in_progress',
      latitude: snapshot.location?.latitude ?? null,
      longitude: snapshot.location?.longitude ?? null,
      startSoc: snapshot.battery?.soc ?? null,
      endSoc: snapshot.battery?.soc ?? null,
      socLost: 0,
      durationSec: 0,
      sentryActive: Boolean(snapshot.closures?.sentryMode),
      asleepDurationSec: 0,
      createdAt: snapshot.timestamp,
      updatedAt: snapshot.timestamp,
    };

    this.machine.activeParking = session;
    parkingsToSave.push({ ...session });
    events.push({
      type: 'parking_started',
      vehicleId: this.machine.vehicleId,
      parkingSessionId: id,
      timestamp: snapshot.timestamp,
    });
  }

  private updateActiveParking(
    snapshot: CanonicalSnapshot,
    parkingsToSave: ParkingSession[],
  ): void {
    const session = this.machine.activeParking;
    if (!session) return;

    if (snapshot.battery?.soc !== undefined) {
      if (session.startSoc == null) {
        session.startSoc = snapshot.battery.soc;
      }
      session.endSoc = snapshot.battery.soc;
      if (session.startSoc != null) {
        session.socLost = Number(Math.max(0, session.startSoc - session.endSoc).toFixed(2));
      }
    }

    if (snapshot.closures?.sentryMode) {
      session.sentryActive = true;
    }

    this.updateActiveParkingDuration(snapshot.timestamp);
    parkingsToSave.push({ ...session });
  }

  private updateActiveParkingDuration(timestamp: number): void {
    const session = this.machine.activeParking;
    if (!session) return;
    session.durationSec = Math.max(0, Math.round((timestamp - session.startedAt) / 1000));
    session.updatedAt = timestamp;
  }

  private closeActiveParking(
    timestamp: number,
    snapshot: CanonicalSnapshot | null,
    parkingsToSave: ParkingSession[],
    events: DomainEvent[],
  ): void {
    const session = this.machine.activeParking;
    if (!session) return;

    if (snapshot?.battery?.soc !== undefined) {
      session.endSoc = snapshot.battery.soc;
      if (session.startSoc != null) {
        session.socLost = Number(Math.max(0, session.startSoc - session.endSoc).toFixed(2));
      }
    }

    session.endedAt = timestamp;
    session.status = 'completed';
    session.durationSec = Math.max(0, Math.round((timestamp - session.startedAt) / 1000));
    session.updatedAt = timestamp;

    const completed = { ...session };
    parkingsToSave.push(completed);
    events.push({
      type: 'parking_completed',
      vehicleId: this.machine.vehicleId,
      parkingSession: completed,
      timestamp,
    });

    this.machine.activeParking = null;
  }

  private maybeBuildPosition(
    snapshot: CanonicalSnapshot,
    driveId: string | null,
    pollingConfig: PollingConfig,
  ): Position | null {
    if (!snapshot.location) return null;

    const candidate: Position = {
      id: this.generateId(),
      vehicleId: this.machine.vehicleId,
      driveId,
      timestamp: snapshot.timestamp,
      latitude: snapshot.location.latitude,
      longitude: snapshot.location.longitude,
      heading: snapshot.location.heading ?? null,
      speedKmh: snapshot.drive?.speedKmh ?? null,
      powerKw: snapshot.drive?.powerKw ?? null,
      elevationM: snapshot.location.elevationM ?? null,
      soc: snapshot.battery?.soc ?? null,
      odometerKm: snapshot.drive?.odometerKm ?? null,
    };

    if (!shouldRecordPosition(this.machine.lastPosition, candidate, pollingConfig)) {
      return null;
    }

    this.machine.lastPosition = candidate;
    return candidate;
  }
}
