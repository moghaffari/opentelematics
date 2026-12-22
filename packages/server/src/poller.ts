import {
  CostGovernor,
  DEFAULT_ALERT_CONFIG,
  DEFAULT_BUDGET_CONFIG,
  DEFAULT_TESLA_PRICING,
  VehicleStateMachine,
  calculateChargeCost,
  evaluateAutoTagRules,
  evaluateBudgetAlert,
  evaluateSnapshotAlerts,
  findMatchingGeofence,
  findMatchingTariff,
  getBillingPeriod,
  type AlertConfig,
  type BudgetConfig,
  type BudgetStatus,
  type CanonicalSnapshot,
  type PrivacyConfig,
  type StateTransitionResult,
  type Vehicle,
  type VehicleOnlineState,
} from '@opentelematics/core';
import { deliverNotification, notifyVehicleAlerts } from './notifications.js';
import {
  ERROR_RETRY_MS,
  loadPollSchedule,
  savePollSchedule,
  withTickTolerance,
} from './poll-schedule.js';
import { resolvePollingConfig } from './polling-config.js';
import type { ServerDeps } from './types.js';

export const BUDGET_CONFIG_SETTING_KEY = 'cost_governor.budget_config';
export const ALERT_CONFIG_SETTING_KEY = 'alerts.config';
export const PRIVACY_CONFIG_SETTING_KEY = 'privacy.config';

/** Manual updates a day when the maker limits requests; more would starve the regular checks. */
const MAX_LIMITED_MANUAL_POLLS = 5;

export const DEFAULT_PRIVACY_CONFIG: PrivacyConfig = {
  pauseLocationLogging: false,
  retentionDays: null,
};

export async function loadPrivacyConfig(
  deps: Pick<ServerDeps, 'storage'>,
): Promise<PrivacyConfig> {
  const setting = await deps.storage.getSetting(PRIVACY_CONFIG_SETTING_KEY);
  if (!setting) {
    return { ...DEFAULT_PRIVACY_CONFIG };
  }
  try {
    const parsed = JSON.parse(setting.valueJson) as Partial<PrivacyConfig>;
    return {
      pauseLocationLogging: Boolean(parsed.pauseLocationLogging),
      retentionDays:
        typeof parsed.retentionDays === 'number' &&
        Number.isFinite(parsed.retentionDays) &&
        parsed.retentionDays > 0
          ? Math.floor(parsed.retentionDays)
          : null,
    };
  } catch {
    return { ...DEFAULT_PRIVACY_CONFIG };
  }
}

export async function loadAlertConfig(deps: Pick<ServerDeps, 'storage'>): Promise<AlertConfig> {
  const setting = await deps.storage.getSetting(ALERT_CONFIG_SETTING_KEY);
  if (!setting) {
    return { ...DEFAULT_ALERT_CONFIG };
  }
  try {
    const parsed = JSON.parse(setting.valueJson) as Partial<AlertConfig>;
    return { ...DEFAULT_ALERT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_ALERT_CONFIG };
  }
}

export async function loadBudgetConfig(deps: Pick<ServerDeps, 'storage'>): Promise<BudgetConfig> {
  const setting = await deps.storage.getSetting(BUDGET_CONFIG_SETTING_KEY);
  if (!setting) {
    return { ...DEFAULT_BUDGET_CONFIG };
  }
  try {
    const parsed = JSON.parse(setting.valueJson) as Partial<BudgetConfig>;
    return { ...DEFAULT_BUDGET_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_BUDGET_CONFIG };
  }
}

export async function getOrCreateStateMachine(
  deps: Pick<ServerDeps, 'storage' | 'stateMachines'>,
  vehicle: Vehicle,
): Promise<VehicleStateMachine> {
  const map = deps.stateMachines;
  const existing = map?.get(vehicle.id);
  if (existing) {
    return existing;
  }

  const [lastSnapshot, activeDrive, activeCharge, activeParking, schedule] = await Promise.all([
    deps.storage.getLatestSnapshot(vehicle.id),
    deps.storage.getActiveDrive(vehicle.id),
    deps.storage.getActiveChargeSession(vehicle.id),
    deps.storage.getActiveParkingSession(vehicle.id),
    loadPollSchedule(deps, vehicle.id),
  ]);

  const machine = new VehicleStateMachine({
    vehicleId: vehicle.id,
    nominalBatteryCapacityKwh: vehicle.nominalBatteryCapacityKwh ?? null,
    initialState: {
      state: vehicle.state,
      onlineState: vehicle.onlineState,
      lastSnapshot,
      activeDrive,
      activeCharge,
      activeParking,
      parkedPollAttempt: vehicle.state === 'parked' ? (schedule?.parkedPollAttempt ?? 0) : 0,
      // Sleep checks refresh only `updatedAt`; it tells us how recently the car was still parked
      lastUpdatedAt:
        vehicle.state === 'asleep' ? vehicle.updatedAt : (vehicle.lastSeenAt ?? vehicle.updatedAt),
    },
  });

  map?.set(vehicle.id, machine);
  return machine;
}

export interface PollVehicleResult {
  polled: boolean;
  skipped: boolean;
  reason?: string;
  onlineState: VehicleOnlineState;
  vehicle: Vehicle;
  snapshot?: CanonicalSnapshot;
  transition?: StateTransitionResult;
  nextPollDelaySec: number | null;
}

export interface PollOptions {
  source?: 'poll' | 'manual';
  /** Only check the non-waking online status; never request `vehicle_data`. */
  statusOnly?: boolean;
}

/**
 * Strictly READ-ONLY, sleep-safe poll for a single vehicle.
 *
 * 1. Calls `provider.getOnlineState(vehicle)` first (non-waking).
 * 2. If `asleep` or `offline`, refuses to call `getSnapshot` and NEVER calls `wake`.
 * 3. Checks `CostGovernor` budget before making a `vehicle_data` call.
 * 4. Runs `VehicleStateMachine.processSnapshot`, persists sessions/positions/snapshots,
 *    and publishes realtime events.
 */
export async function pollVehicleOnce(
  deps: ServerDeps,
  vehicle: Vehicle,
  options?: PollOptions,
): Promise<PollVehicleResult> {
  const now = deps.now ? deps.now() : Date.now();
  const dailyLimit = deps.providers.get(vehicle.providerId)?.dailyRequestLimit;
  if (dailyLimit && options?.source === 'manual') {
    const slot = await deps.storage.consumeRateLimit(
      `manual_poll:${vehicle.providerId}`,
      MAX_LIMITED_MANUAL_POLLS,
      24 * 60 * 60_000,
      now,
    );
    // Returned before the schedule is touched, so a refusal cannot delay the next check
    if (!slot.allowed) {
      return {
        polled: false,
        skipped: true,
        reason: `The maker allows only ${dailyLimit} requests a day, so manual updates are limited to ${MAX_LIMITED_MANUAL_POLLS} a day. The car keeps updating on its own.`,
        onlineState: vehicle.onlineState,
        vehicle,
        nextPollDelaySec: null,
      };
    }
  }
  const { machine, result } = await executePoll(deps, vehicle, now, options);

  const config = await resolvePollingConfig(deps, result.vehicle);
  const previous = await loadPollSchedule(deps, vehicle.id);
  const parkedPollAttempt = machine?.getState().parkedPollAttempt ?? previous?.parkedPollAttempt ?? 0;

  let quietUntil: number | null = null;
  if (result.onlineState === 'online') {
    if (options?.statusOnly) {
      quietUntil = previous?.quietUntil ?? null;
    } else if (
      result.transition?.nextState === 'parked' &&
      parkedPollAttempt >= config.parkedBackoffSec.length
    ) {
      quietUntil = now + withTickTolerance(config.parkedCheckIntervalSec * 1000);
    }
  }

  await savePollSchedule(
    deps,
    vehicle.id,
    {
      nextCheckAt:
        now + withTickTolerance((result.nextPollDelaySec ?? config.asleepCheckIntervalSec) * 1000),
      quietUntil,
      parkedPollAttempt,
    },
    now,
  );
  return result;
}

/**
 * Scheduler entry point for every runtime: call it as often as you like, it polls only when
 * the vehicle is due. Returns `null` when nothing was due. Rethrows after scheduling a retry.
 */
export async function pollVehicleIfDue(
  deps: ServerDeps,
  vehicle: Vehicle,
): Promise<PollVehicleResult | null> {
  const now = deps.now ? deps.now() : Date.now();
  const schedule = await loadPollSchedule(deps, vehicle.id);
  if (schedule && now < schedule.nextCheckAt) return null;

  const statusOnly = schedule?.quietUntil != null && now < schedule.quietUntil;
  try {
    return await pollVehicleOnce(deps, vehicle, { source: 'poll', statusOnly });
  } catch (err) {
    // Retrying every minute would use up a daily request limit
    const retryMs = deps.providers.get(vehicle.providerId)?.dailyRequestLimit
      ? (await resolvePollingConfig(deps, vehicle)).parkedCheckIntervalSec * 1000
      : ERROR_RETRY_MS;
    await savePollSchedule(
      deps,
      vehicle.id,
      {
        quietUntil: schedule?.quietUntil ?? null,
        parkedPollAttempt: schedule?.parkedPollAttempt ?? 0,
        nextCheckAt: now + withTickTolerance(retryMs),
      },
      now,
    );
    throw err;
  }
}

async function executePoll(
  deps: ServerDeps,
  vehicle: Vehicle,
  now: number,
  options?: PollOptions,
): Promise<{ machine: VehicleStateMachine | null; result: PollVehicleResult }> {
  const provider = deps.providers.get(vehicle.providerId);
  if (!provider) {
    return {
      machine: null,
      result: {
        polled: false,
        skipped: true,
        reason: `Provider "${vehicle.providerId}" is not registered`,
        onlineState: vehicle.onlineState,
        vehicle,
        nextPollDelaySec: null,
      },
    };
  }

  const governor = deps.costGovernor ?? new CostGovernor();
  const pricing = provider.pricing ?? DEFAULT_TESLA_PRICING;
  const budgetConfig = await loadBudgetConfig(deps);
  const usageRecords = await deps.storage.listApiUsage(provider.id, {
    from: getBillingPeriod(now, budgetConfig.billingCycleDay).periodStart,
  });
  const budgetStatus = governor.evaluateBudget({
    providerId: provider.id,
    usageRecords,
    pricing,
    budget: budgetConfig,
    nowMs: now,
  });

  const pollingConfig = await resolvePollingConfig(deps, vehicle);
  const machine = await getOrCreateStateMachine(deps, vehicle);

  // Step 1: Non-waking online state check
  const onlineState = await provider.getOnlineState(vehicle);

  if (onlineState === 'asleep' || onlineState === 'offline') {
    const transition = machine.processOnlineState(onlineState, now, pollingConfig, budgetStatus);
    const updatedVehicle: Vehicle = {
      ...vehicle,
      onlineState,
      state: transition.nextState,
      updatedAt: now,
    };

    await persistTransition(deps, updatedVehicle, null, transition);

    return {
      machine,
      result: {
        polled: false,
        skipped: true,
        reason: `Vehicle is ${onlineState}; read-only mode never wakes sleeping or offline vehicles.`,
        onlineState,
        vehicle: updatedVehicle,
        transition,
        nextPollDelaySec: transition.nextPollDelaySec,
      },
    };
  }

  if (options?.statusOnly) {
    return {
      machine,
      result: {
        polled: false,
        skipped: true,
        reason: 'Parked: leaving the vehicle undisturbed so it can fall asleep.',
        onlineState,
        vehicle,
        nextPollDelaySec: null,
      },
    };
  }

  // Step 2: Cost Governor budget gate
  const permission = governor.canMakeCall('vehicle_data', budgetStatus, {
    userInitiated: options?.source === 'manual',
  });
  if (!permission.allowed) {
    await raiseBudgetPausedAlert(deps, vehicle, budgetStatus, now);
    return {
      machine,
      result: {
        polled: false,
        skipped: true,
        reason: permission.reason ?? 'Polling paused by Cost Governor',
        onlineState,
        vehicle,
        nextPollDelaySec: null,
      },
    };
  }

  // Step 3: Fetch snapshot (read-only), respecting Location Privacy config
  const privacyConfig = await loadPrivacyConfig(deps);
  const snapshot = await provider.getSnapshot(vehicle, {
    includeLocation: !privacyConfig.pauseLocationLogging,
  });
  if (privacyConfig.pauseLocationLogging) {
    delete snapshot.location;
  }
  if (options?.source === 'manual') {
    snapshot.source = 'manual';
  }
  if (!snapshot.id) {
    snapshot.id = crypto.randomUUID();
  }

  // Record API usage
  const usageRecord = governor.createUsageRecord({
    id: crypto.randomUUID(),
    providerId: provider.id,
    vehicleId: vehicle.id,
    callType: 'vehicle_data',
    count: 1,
    timestamp: snapshot.timestamp,
    pricing,
  });
  await deps.storage.recordApiUsage(usageRecord);

  // Step 4: State machine transition & persistence
  const transition = machine.processSnapshot(snapshot, pollingConfig, budgetStatus);
  const updatedVehicle: Vehicle = {
    ...vehicle,
    onlineState: snapshot.onlineState,
    state: transition.nextState,
    odometerKm: snapshot.drive?.odometerKm ?? vehicle.odometerKm ?? null,
    nominalBatteryCapacityKwh:
      snapshot.battery?.capacityKwh ?? vehicle.nominalBatteryCapacityKwh ?? null,
    lastSeenAt: snapshot.timestamp,
    updatedAt: now,
  };

  await persistTransition(deps, updatedVehicle, snapshot, transition, budgetStatus, now);

  return {
    machine,
    result: {
      polled: true,
      skipped: false,
      onlineState: snapshot.onlineState,
      vehicle: updatedVehicle,
      snapshot,
      transition,
      nextPollDelaySec: transition.nextPollDelaySec,
    },
  };
}

const BUDGET_ALERT_INTERVAL_MS = 24 * 60 * 60_000;

/** Tracking stops silently at the cap, so tell the owner once a day while it lasts. */
async function raiseBudgetPausedAlert(
  deps: ServerDeps,
  vehicle: Vehicle,
  budgetStatus: BudgetStatus,
  now: number,
): Promise<void> {
  if (budgetStatus.level !== 'paused') return;
  const alert = evaluateBudgetAlert({ vehicleId: vehicle.id, budgetStatus, nowMs: now });
  if (!alert) return;
  const slot = await deps.storage.consumeRateLimit(
    `alert:budget_paused:${budgetStatus.providerId}`,
    1,
    BUDGET_ALERT_INTERVAL_MS,
    now,
  );
  if (!slot.allowed) return;

  await deps.storage.insertAlert(alert);
  deps.eventHub?.emit({ type: 'alert', alert, timestamp: alert.createdAt });
  await deliverNotification(deps, await loadAlertConfig(deps), {
    title: alert.title,
    body: alert.message,
    severity: alert.severity,
    code: alert.type,
  });
}

export async function persistTransition(
  deps: Pick<ServerDeps, 'storage' | 'realtime' | 'eventHub' | 'demoMode' | 'fetchImpl'>,
  vehicle: Vehicle,
  snapshot: CanonicalSnapshot | null,
  transition: StateTransitionResult,
  budgetStatus?: BudgetStatus,
  nowMs: number = Date.now(),
): Promise<void> {
  await deps.storage.upsertVehicle(vehicle);

  if (snapshot) {
    await deps.storage.saveSnapshot(snapshot);
    deps.eventHub?.emit({
      type: 'snapshot',
      vehicleId: vehicle.id,
      snapshot,
      timestamp: snapshot.timestamp,
    });
  } else if (transition.stateChanged) {
    deps.eventHub?.emit({
      type: 'state',
      vehicleId: vehicle.id,
      state: vehicle.state,
      onlineState: vehicle.onlineState,
      timestamp: nowMs,
    });
  }
  if (transition.positionToSave) {
    await deps.storage.savePosition(transition.positionToSave);
  }
  const needsAutoTag = transition.drivesToSave.some(
    (d) => d.status === 'completed' && d.tag === 'untagged',
  );
  const needsTariffLookup = transition.chargesToSave.some(
    (c) => c.status === 'completed' && c.cost == null && c.energyAddedKwh > 0,
  );
  const [geofences, autoTagRules, tariffs] =
    needsAutoTag || needsTariffLookup
      ? await Promise.all([
          deps.storage.listGeofences(),
          needsAutoTag ? deps.storage.listAutoTagRules() : Promise.resolve([]),
          needsTariffLookup ? deps.storage.listTariffs() : Promise.resolve([]),
        ])
      : [[], [], []];

  for (const drive of transition.drivesToSave) {
    let enrichedDrive = drive;
    if (drive.status === 'completed' && drive.tag === 'untagged' && autoTagRules.length > 0) {
      const match = evaluateAutoTagRules(drive, geofences, autoTagRules);
      if (match) {
        enrichedDrive = { ...drive, tag: match.tag };
      }
    }
    await deps.storage.upsertDrive(enrichedDrive);
  }

  for (const charge of transition.chargesToSave) {
    let enriched = charge;
    if (charge.status === 'completed' && charge.cost == null && charge.energyAddedKwh > 0) {
      let geofenceId = charge.geofenceId ?? null;
      let address = charge.address ?? null;
      if (geofenceId === null && charge.latitude != null && charge.longitude != null) {
        const matchedGeofence = findMatchingGeofence(charge.latitude, charge.longitude, geofences);
        if (matchedGeofence) {
          geofenceId = matchedGeofence.id;
          if (!address) {
            address = matchedGeofence.name;
          }
        }
      }
      const matchedTariff = findMatchingTariff(geofenceId, tariffs);
      if (matchedTariff) {
        const calc = calculateChargeCost(charge.energyAddedKwh, matchedTariff, {
          startedAt: charge.startedAt,
          endedAt: charge.endedAt ?? undefined,
        });
        enriched = {
          ...charge,
          geofenceId,
          address,
          cost: calc.cost,
          currency: calc.currency,
          tariffName: calc.tariffName,
        };
      } else if (geofenceId !== charge.geofenceId || address !== charge.address) {
        enriched = { ...charge, geofenceId, address };
      }
    }
    await deps.storage.upsertChargeSession(enriched);
  }

  for (const parking of transition.parkingsToSave) {
    await deps.storage.upsertParkingSession(parking);
  }

  // Evaluate snapshot alerts and persist any triggered alert records
  if (snapshot) {
    const alertConfig = await loadAlertConfig(deps);
    const alerts = evaluateSnapshotAlerts({
      vehicleId: vehicle.id,
      snapshot,
      state: transition.nextState,
      config: alertConfig,
      budgetStatus,
      nowMs,
    });
    for (const alert of alerts) {
      await deps.storage.insertAlert(alert);
      deps.eventHub?.emit({
        type: 'alert',
        alert,
        timestamp: alert.createdAt,
      });
    }
    await notifyVehicleAlerts(deps, vehicle, alerts, alertConfig, nowMs);
  }

  if (deps.realtime) {
    if (snapshot) {
      await deps.realtime.publish(vehicle.id, {
        type: 'snapshot',
        vehicleId: vehicle.id,
        snapshot,
        timestamp: snapshot.timestamp,
      });
    }
    for (const event of transition.events) {
      await deps.realtime.publish(vehicle.id, event);
    }
  }
}
