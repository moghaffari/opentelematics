import { describe, expect, it } from 'vitest';
import {
  CostGovernor,
  DEFAULT_TESLA_PRICING,
  type ApiUsageRecord,
} from '../src/index.js';

describe('CostGovernor', () => {
  const governor = new CostGovernor();
  const midMonth = Date.UTC(2026, 4, 16, 0, 0, 0); // May 16 (halfway through 31-day month)

  it('calculates per-call costs using provider pricing model', () => {
    expect(governor.calculateCallCost('vehicle_data', 500, DEFAULT_TESLA_PRICING)).toBe(1);
    expect(governor.calculateCallCost('wake_up', 50, DEFAULT_TESLA_PRICING)).toBe(1);
    expect(governor.calculateCallCost('command', 1000, DEFAULT_TESLA_PRICING)).toBe(1);
    expect(governor.calculateCallCost('vehicle_list', 1000, DEFAULT_TESLA_PRICING)).toBe(0);
  });

  it('evaluates ok, warning, degraded, and paused budget levels', () => {
    const mkUsage = (usd: number, count = 100): ApiUsageRecord[] => [
      {
        id: 'u-1',
        providerId: 'tesla-fleet',
        callType: 'vehicle_data',
        count,
        estimatedCostUsd: usd,
        timestamp: midMonth - 86_400_000,
      },
    ];

    // $3.00 halfway through month -> projected ~$6.20 -> ok
    const ok = governor.evaluateBudget({
      providerId: 'tesla-fleet',
      usageRecords: mkUsage(3.0, 1500),
      nowMs: midMonth,
    });
    expect(ok.level).toBe('ok');
    expect(ok.allowPolling).toBe(true);
    expect(ok.pollingMultiplier).toBe(1);
    expect(ok.remainingCreditUsd).toBe(7);

    // $6.50 -> warning (>= 60%)
    const warning = governor.evaluateBudget({
      providerId: 'tesla-fleet',
      usageRecords: mkUsage(6.5, 3250),
      nowMs: midMonth,
    });
    expect(warning.level).toBe('warning');
    expect(warning.pollingMultiplier).toBe(1);

    // $8.20 -> degraded (>= 80%, halves polling frequency)
    const degraded = governor.evaluateBudget({
      providerId: 'tesla-fleet',
      usageRecords: mkUsage(8.2, 4100),
      nowMs: midMonth,
    });
    expect(degraded.level).toBe('degraded');
    expect(degraded.allowPolling).toBe(true);
    expect(degraded.pollingMultiplier).toBe(2);

    // $10.00 -> paused (>= 100%)
    const paused = governor.evaluateBudget({
      providerId: 'tesla-fleet',
      usageRecords: mkUsage(10.0, 5000),
      nowMs: midMonth,
    });
    expect(paused.level).toBe('paused');
    expect(paused.allowPolling).toBe(false);
    expect(paused.allowWake).toBe(false);

    // Call permission checks when paused
    expect(governor.canMakeCall('vehicle_data', paused).allowed).toBe(false);
    expect(governor.canMakeCall('wake_up', paused).allowed).toBe(false);
    expect(governor.canMakeCall('vehicle_list', paused).allowed).toBe(true);
    expect(governor.canMakeCall('command', paused, { userInitiated: true }).allowed).toBe(true);
  });

  it('estimates monthly cost for frugal, balanced, and detailed presets', () => {
    const frugal = governor.estimateMonthlyCost('frugal', DEFAULT_TESLA_PRICING);
    const balanced = governor.estimateMonthlyCost('balanced', DEFAULT_TESLA_PRICING);
    const detailed = governor.estimateMonthlyCost('detailed', DEFAULT_TESLA_PRICING);

    expect(frugal.withinCredit).toBe(true);
    expect(frugal.estimatedMonthlyCostUsd).toBeLessThanOrEqual(10);
    expect(balanced.estimatedMonthlyCostUsd).toBeGreaterThan(frugal.estimatedMonthlyCostUsd);
    expect(detailed.estimatedMonthlyCostUsd).toBeGreaterThan(balanced.estimatedMonthlyCostUsd);
    expect(detailed.withinCredit).toBe(false);
  });
});
