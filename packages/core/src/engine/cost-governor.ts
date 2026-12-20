import type { PricingModel } from '../ports/provider.js';
import type {
  ApiCallType,
  ApiUsageRecord,
  BudgetConfig,
  BudgetStatus,
  BudgetStatusLevel,
  PollingConfig,
  PollingProfileId,
} from '../types/canonical.js';

/**
 * Default Tesla Fleet API pricing model (USD).
 * Versioned so changes can be loaded from config without code modifications.
 */
export const DEFAULT_TESLA_PRICING: PricingModel = {
  version: '2025-01',
  currency: 'USD',
  monthlyCreditUsd: 10,
  costPerCall: {
    vehicle_data: 1 / 500, // $0.002 per request
    wake_up: 1 / 50, // $0.02 per request
    command: 1 / 1000, // $0.001 per request
    vehicle_list: 0, // Non-waking heartbeat
    stream_signal: 1 / 150_000, // ~$0.00000667 per signal
  },
  notes: 'Illustrative Tesla Fleet API pay-per-use rates (~$10 monthly credit).',
};

export const DEFAULT_BUDGET_CONFIG: BudgetConfig = {
  monthlyCreditUsd: 10,
  monthlyHardCapUsd: 10,
  warningThresholdPct: 60,
  degradeThresholdPct: 80,
  pauseThresholdPct: 100,
  billingCycleDay: 1,
};

export const POLLING_PRESETS: Record<Exclude<PollingProfileId, 'custom'>, PollingConfig> = {
  frugal: {
    profile: 'frugal',
    drivingIntervalSec: 120,
    chargingIntervalSec: 300,
    parkedBackoffSec: [60, 120, 300, 600],
    parkedCheckIntervalSec: 1200,
    asleepCheckIntervalSec: 60,
    minPositionIntervalSec: 15,
    minPositionDistanceM: 50,
  },
  balanced: {
    profile: 'balanced',
    drivingIntervalSec: 60,
    chargingIntervalSec: 120,
    parkedBackoffSec: [60, 120, 300, 600],
    parkedCheckIntervalSec: 1200,
    asleepCheckIntervalSec: 60,
    minPositionIntervalSec: 15,
    minPositionDistanceM: 50,
  },
  detailed: {
    profile: 'detailed',
    drivingIntervalSec: 30,
    chargingIntervalSec: 60,
    parkedBackoffSec: [60, 120, 300, 600],
    parkedCheckIntervalSec: 1200,
    asleepCheckIntervalSec: 60,
    minPositionIntervalSec: 10,
    minPositionDistanceM: 25,
  },
};

export interface CostEstimateAssumptions {
  /** Average hours driven per day (default 1.5). */
  drivingHoursPerDay: number;
  /** Average hours charging per day (default 2.0). */
  chargingHoursPerDay: number;
  /** Average parking transitions per day that trigger backoff polls (default 4). */
  parkedTransitionsPerDay: number;
  /** Average hours per day parked but awake, e.g. Sentry Mode (default 2). */
  parkedAwakeHoursPerDay: number;
  /** Days in a month (default 30). */
  daysPerMonth: number;
  /** Average wakes per month (default 0: the app never wakes cars). */
  wakesPerMonth: number;
  /** Average remote commands per month (default 0: the app sends none). */
  commandsPerMonth: number;
}

export const DEFAULT_COST_ASSUMPTIONS: CostEstimateAssumptions = {
  drivingHoursPerDay: 1.5,
  chargingHoursPerDay: 2.0,
  parkedTransitionsPerDay: 4,
  parkedAwakeHoursPerDay: 2,
  daysPerMonth: 30,
  wakesPerMonth: 0,
  commandsPerMonth: 0,
};

export interface MonthlyCostEstimate {
  profile: PollingProfileId;
  estimatedVehicleDataCalls: number;
  estimatedWakes: number;
  estimatedCommands: number;
  estimatedMonthlyCostUsd: number;
  monthlyCreditUsd: number;
  withinCredit: boolean;
  remainingCreditUsd: number;
}

export interface CallPermission {
  allowed: boolean;
  reason?: string;
}

function createEmptyCallsByType(): Record<ApiCallType, number> {
  return {
    vehicle_data: 0,
    wake_up: 0,
    command: 0,
    vehicle_list: 0,
    stream_signal: 0,
  };
}

/**
 * Computes the UTC billing cycle `[periodStart, periodEnd)` containing `nowMs`.
 */
export function getBillingPeriod(
  nowMs: number,
  billingCycleDay = 1,
): { periodStart: number; periodEnd: number } {
  const clampedDay = Math.max(1, Math.min(28, Math.floor(billingCycleDay)));
  const now = new Date(nowMs);
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();

  const currentMonthStart = Date.UTC(year, month, clampedDay, 0, 0, 0, 0);
  if (nowMs >= currentMonthStart) {
    const nextMonthStart = Date.UTC(year, month + 1, clampedDay, 0, 0, 0, 0);
    return { periodStart: currentMonthStart, periodEnd: nextMonthStart };
  }

  const prevMonthStart = Date.UTC(year, month - 1, clampedDay, 0, 0, 0, 0);
  return { periodStart: prevMonthStart, periodEnd: currentMonthStart };
}

export class CostGovernor {
  calculateCallCost(
    callType: ApiCallType,
    count: number,
    pricing: PricingModel = DEFAULT_TESLA_PRICING,
  ): number {
    const unitCost = pricing.costPerCall[callType] ?? 0;
    return Number((unitCost * Math.max(0, count)).toFixed(6));
  }

  createUsageRecord(params: {
    id: string;
    providerId: string;
    vehicleId?: string | null;
    callType: ApiCallType;
    count?: number;
    timestamp?: number;
    pricing?: PricingModel;
  }): ApiUsageRecord {
    const count = params.count ?? 1;
    const pricing = params.pricing ?? DEFAULT_TESLA_PRICING;
    return {
      id: params.id,
      providerId: params.providerId,
      vehicleId: params.vehicleId ?? null,
      callType: params.callType,
      count,
      estimatedCostUsd: this.calculateCallCost(params.callType, count, pricing),
      timestamp: params.timestamp ?? Date.now(),
    };
  }

  evaluateBudget(params: {
    providerId: string;
    usageRecords: readonly ApiUsageRecord[];
    pricing?: PricingModel;
    budget?: Partial<BudgetConfig>;
    nowMs?: number;
  }): BudgetStatus {
    const nowMs = params.nowMs ?? Date.now();
    const pricing = params.pricing ?? DEFAULT_TESLA_PRICING;
    const config: BudgetConfig = {
      ...DEFAULT_BUDGET_CONFIG,
      monthlyCreditUsd: pricing.monthlyCreditUsd,
      ...params.budget,
    };

    const { periodStart, periodEnd } = getBillingPeriod(nowMs, config.billingCycleDay);
    const callsByType = createEmptyCallsByType();

    let mtdSpendUsd = 0;
    for (const record of params.usageRecords) {
      if (record.providerId !== params.providerId) continue;
      if (record.timestamp < periodStart || record.timestamp >= periodEnd) continue;
      callsByType[record.callType] = (callsByType[record.callType] ?? 0) + record.count;
      mtdSpendUsd += record.estimatedCostUsd;
    }

    const totalPeriodMs = Math.max(1, periodEnd - periodStart);
    const elapsedMs = Math.max(nowMs - periodStart, 3_600_000); // floor 1 hour for stability
    const clampedElapsedMs = Math.min(elapsedMs, totalPeriodMs);
    const eomProjectedUsd = (mtdSpendUsd / clampedElapsedMs) * totalPeriodMs;

    const hardCap = Math.max(0, config.monthlyHardCapUsd);
    const capUtilizationPct = hardCap > 0 ? (mtdSpendUsd / hardCap) * 100 : mtdSpendUsd > 0 ? 100 : 0;
    const remainingCreditUsd = Math.max(0, config.monthlyCreditUsd - mtdSpendUsd);

    let level: BudgetStatusLevel = 'ok';
    let allowPolling = true;
    let allowWake = true;
    let pollingMultiplier = 1;

    if (capUtilizationPct >= config.pauseThresholdPct) {
      level = 'paused';
      allowPolling = false;
      allowWake = false;
      pollingMultiplier = Number.POSITIVE_INFINITY;
    } else if (capUtilizationPct >= config.degradeThresholdPct) {
      level = 'degraded';
      allowPolling = true;
      allowWake = true;
      pollingMultiplier = 2;
    } else if (
      capUtilizationPct >= config.warningThresholdPct ||
      (hardCap > 0 && eomProjectedUsd > hardCap)
    ) {
      level = 'warning';
      allowPolling = true;
      allowWake = true;
      pollingMultiplier = 1;
    }

    return {
      level,
      providerId: params.providerId,
      periodStart,
      periodEnd,
      mtdSpendUsd: Number(mtdSpendUsd.toFixed(4)),
      eomProjectedUsd: Number(eomProjectedUsd.toFixed(4)),
      monthlyCreditUsd: config.monthlyCreditUsd,
      remainingCreditUsd: Number(remainingCreditUsd.toFixed(4)),
      monthlyHardCapUsd: hardCap,
      capUtilizationPct: Number(capUtilizationPct.toFixed(2)),
      callsByType,
      allowPolling,
      allowWake,
      pollingMultiplier,
    };
  }

  canMakeCall(
    callType: ApiCallType,
    status: BudgetStatus,
    options?: { userInitiated?: boolean },
  ): CallPermission {
    if (callType === 'vehicle_list') {
      return { allowed: true };
    }

    if (status.level === 'paused') {
      if (callType === 'command' && options?.userInitiated) {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: `Monthly API budget cap ($${status.monthlyHardCapUsd.toFixed(2)}) reached (${status.capUtilizationPct.toFixed(1)}%). Polling paused.`,
      };
    }

    if (callType === 'wake_up' && !status.allowWake && !options?.userInitiated) {
      return {
        allowed: false,
        reason: 'Automatic wake_up calls are disabled by budget policy.',
      };
    }

    return { allowed: true };
  }

  getPreset(profile: Exclude<PollingProfileId, 'custom'>): PollingConfig {
    const preset = POLLING_PRESETS[profile];
    return {
      ...preset,
      parkedBackoffSec: [...preset.parkedBackoffSec],
    };
  }

  estimateMonthlyCost(
    profileOrConfig: Exclude<PollingProfileId, 'custom'> | PollingConfig,
    pricing: PricingModel = DEFAULT_TESLA_PRICING,
    assumptions: Partial<CostEstimateAssumptions> = {},
  ): MonthlyCostEstimate {
    const config =
      typeof profileOrConfig === 'string' ? this.getPreset(profileOrConfig) : profileOrConfig;
    const a: CostEstimateAssumptions = { ...DEFAULT_COST_ASSUMPTIONS, ...assumptions };

    const drivingCallsPerDay = (a.drivingHoursPerDay * 3600) / Math.max(1, config.drivingIntervalSec);
    const chargingCallsPerDay =
      (a.chargingHoursPerDay * 3600) / Math.max(1, config.chargingIntervalSec);
    const parkedCallsPerDay =
      a.parkedTransitionsPerDay * config.parkedBackoffSec.length +
      (a.parkedAwakeHoursPerDay * 3600) / Math.max(1, config.parkedCheckIntervalSec);

    const estimatedVehicleDataCalls = Math.round(
      (drivingCallsPerDay + chargingCallsPerDay + parkedCallsPerDay) * a.daysPerMonth,
    );

    const dataCost = this.calculateCallCost('vehicle_data', estimatedVehicleDataCalls, pricing);
    const wakeCost = this.calculateCallCost('wake_up', a.wakesPerMonth, pricing);
    const commandCost = this.calculateCallCost('command', a.commandsPerMonth, pricing);
    const totalCost = Number((dataCost + wakeCost + commandCost).toFixed(2));
    const remainingCreditUsd = Number(Math.max(0, pricing.monthlyCreditUsd - totalCost).toFixed(2));

    return {
      profile: config.profile,
      estimatedVehicleDataCalls,
      estimatedWakes: a.wakesPerMonth,
      estimatedCommands: a.commandsPerMonth,
      estimatedMonthlyCostUsd: totalCost,
      monthlyCreditUsd: pricing.monthlyCreditUsd,
      withinCredit: totalCost <= pricing.monthlyCreditUsd,
      remainingCreditUsd,
    };
  }
}
