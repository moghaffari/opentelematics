import { describe, expect, it } from 'vitest';
import {
  evaluateChargeAlert,
  type AlertConfig,
  type CanonicalSnapshot,
  type ChargeSession,
  type ChargingState,
  type VehicleState,
} from '../src/index.js';

function evaluate({
  charging = 'complete' as ChargingState,
  soc = 80,
  limit = 80 as number | null,
  state = 'parked' as VehicleState,
  session = {} as Partial<ChargeSession>,
  config = {} as Partial<AlertConfig>,
} = {}) {
  return evaluateChargeAlert({
    vehicleId: 'v1',
    session: {
      id: 'c1', startSoc: 40, endSoc: soc, energyAddedKwh: 30.04, maxPowerKw: 11, ...session,
    } as ChargeSession,
    snapshot: {
      battery: { soc },
      charging: { state: charging, chargeLimitSoc: limit ?? undefined },
    } as CanonicalSnapshot,
    state,
    config,
    nowMs: 1000,
  });
}

describe('evaluateChargeAlert', () => {
  it('reports a completed charge', () => {
    expect(evaluate()).toMatchObject({
      type: 'charge_complete',
      severity: 'info',
      message: 'Battery is at 80%, 30 kWh added.',
      createdAt: 1000,
    });
  });

  it('counts a charge that stopped at its limit as complete', () => {
    expect(evaluate({ charging: 'stopped', soc: 79 })?.type).toBe('charge_complete');
    expect(evaluate({ charging: 'unknown', soc: 80 })?.type).toBe('charge_complete');
  });

  it('warns when charging stops below the limit', () => {
    expect(evaluate({ charging: 'stopped', soc: 55 })).toMatchObject({
      type: 'charge_stopped',
      severity: 'warning',
      message: 'Charging stopped at 55%, below the 80% limit.',
    });
    expect(evaluate({ charging: 'no_power', soc: 55 })?.message).toBe(
      'The charger has no power. Charging stopped at 55%, below the 80% limit.',
    );
    expect(evaluate({ charging: 'stopped', soc: 55, limit: null })?.message).toBe(
      'Charging stopped at 55%.',
    );
  });

  it('stays quiet when the cable was unplugged, the car drives, or the reason is unknown', () => {
    expect(evaluate({ charging: 'disconnected', soc: 55 })).toBeNull();
    expect(evaluate({ charging: 'disconnected', soc: 80 })).toBeNull();
    expect(evaluate({ state: 'driving' })).toBeNull();
    expect(evaluate({ charging: 'unknown', soc: 55 })).toBeNull();
  });

  it('ignores a car waiting for its scheduled charge, and small top-ups', () => {
    const waiting = { startSoc: 55, energyAddedKwh: 0, maxPowerKw: 0 };
    expect(evaluate({ charging: 'stopped', soc: 55, session: waiting })).toBeNull();
    const topUp = { startSoc: 79, energyAddedKwh: 0.6 };
    expect(evaluate({ session: topUp })).toBeNull();
  });

  it('can be switched off separately', () => {
    expect(evaluate({ config: { notifyChargeComplete: false } })).toBeNull();
    expect(evaluate({ charging: 'stopped', soc: 55, config: { notifyChargeComplete: false } })).not.toBeNull();
    expect(evaluate({ charging: 'stopped', soc: 55, config: { notifyChargeStopped: false } })).toBeNull();
  });
});
