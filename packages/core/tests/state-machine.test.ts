import { describe, expect, it } from 'vitest';
import {
  CostGovernor,
  DEFAULT_TESLA_PRICING,
  POLLING_PRESETS,
  VehicleStateMachine,
  haversineDistanceM,
  shouldRecordPosition,
  type CanonicalSnapshot,
  type Position,
} from '../src/index.js';

function makeSnapshot(
  overrides: Partial<CanonicalSnapshot> & { timestamp: number },
): CanonicalSnapshot {
  return {
    vehicleId: 'veh-1',
    source: 'poll',
    onlineState: 'online',
    ...overrides,
  };
}

describe('VehicleStateMachine', () => {
  it('computes Haversine distance accurately', () => {
    // ~1.11 km per 0.01 deg latitude
    const meters = haversineDistanceM(37.7749, -122.4194, 37.7849, -122.4194);
    expect(meters).toBeGreaterThan(1100);
    expect(meters).toBeLessThan(1125);
  });

  it('downsamples GPS positions by minimum interval or distance', () => {
    const config = { minPositionIntervalSec: 15, minPositionDistanceM: 50 };
    const p1: Position = {
      vehicleId: 'veh-1',
      timestamp: 1_000_000,
      latitude: 37.7749,
      longitude: -122.4194,
    };

    // First position is always recorded
    expect(shouldRecordPosition(null, p1, config)).toBe(true);

    // 5 seconds later, ~11m moved -> skip
    const pTooClose: Position = {
      ...p1,
      timestamp: 1_005_000,
      latitude: 37.775,
    };
    expect(shouldRecordPosition(p1, pTooClose, config)).toBe(false);

    // 15 seconds later, stationary -> record
    const pTimeElapsed: Position = {
      ...p1,
      timestamp: 1_015_000,
    };
    expect(shouldRecordPosition(p1, pTimeElapsed, config)).toBe(true);

    // 3 seconds later, ~111m moved -> record
    const pMovedFar: Position = {
      ...p1,
      timestamp: 1_003_000,
      latitude: 37.7759,
    };
    expect(shouldRecordPosition(p1, pMovedFar, config)).toBe(true);
  });

  it('opens, updates, and completes a Drive with distance, energy, and efficiency', () => {
    let seq = 0;
    const sm = new VehicleStateMachine({
      vehicleId: 'veh-1',
      nominalBatteryCapacityKwh: 75,
      idGenerator: () => `id-${++seq}`,
    });

    const t0 = 1_700_000_000_000;

    // Wake / online heartbeat -> parked
    const awake = sm.processOnlineState('online', t0);
    expect(awake.nextState).toBe('parked');
    expect(awake.stateChanged).toBe(true);

    // Start driving
    const d1 = sm.processSnapshot(
      makeSnapshot({
        timestamp: t0 + 10_000,
        battery: { soc: 80 },
        drive: { gear: 'D', speedKmh: 30, odometerKm: 1000.0 },
        location: { latitude: 37.7749, longitude: -122.4194 },
        climate: { outsideTempC: 20 },
      }),
    );
    expect(d1.nextState).toBe('driving');
    expect(d1.events.some((e) => e.type === 'drive_started')).toBe(true);
    expect(d1.positionToSave).not.toBeNull();
    expect(d1.nextPollDelaySec).toBe(POLLING_PRESETS.frugal.drivingIntervalSec);

    // Mid-drive snapshot (10 minutes later, 10 km driven, 78% SoC)
    const d2 = sm.processSnapshot(
      makeSnapshot({
        timestamp: t0 + 610_000,
        battery: { soc: 78 },
        drive: { gear: 'D', speedKmh: 90, odometerKm: 1010.0 },
        location: { latitude: 37.8649, longitude: -122.4194 },
        climate: { outsideTempC: 22 },
      }),
    );
    expect(d2.nextState).toBe('driving');
    expect(d2.drivesToSave[0]?.distanceKm).toBe(10);
    expect(d2.drivesToSave[0]?.maxSpeedKmh).toBe(90);

    // Shift to Park -> completes drive
    const d3 = sm.processSnapshot(
      makeSnapshot({
        timestamp: t0 + 910_000, // 900s = 15 min total
        battery: { soc: 76 }, // 4% of 75 kWh = 3.0 kWh used
        drive: { gear: 'P', speedKmh: 0, odometerKm: 1015.0 }, // 15 km
        location: { latitude: 37.9099, longitude: -122.4194 },
        climate: { outsideTempC: 24 },
      }),
    );
    expect(d3.nextState).toBe('parked');
    const completedEvent = d3.events.find((e) => e.type === 'drive_completed');
    expect(completedEvent).toBeDefined();
    if (completedEvent?.type === 'drive_completed') {
      expect(completedEvent.drive.status).toBe('completed');
      expect(completedEvent.drive.distanceKm).toBe(15);
      expect(completedEvent.drive.durationSec).toBe(900);
      expect(completedEvent.drive.energyUsedKwh).toBe(3);
      expect(completedEvent.drive.efficiencyWhPerKm).toBe(200);
      expect(completedEvent.drive.avgSpeedKmh).toBe(60);
      expect(completedEvent.drive.outsideTempAvgC).toBe(22);
    }
  });

  it('opens, tracks, and completes a DC ChargeSession', () => {
    let seq = 0;
    const sm = new VehicleStateMachine({
      vehicleId: 'veh-1',
      idGenerator: () => `chg-${++seq}`,
    });

    const t0 = 1_700_000_000_000;
    const c1 = sm.processSnapshot(
      makeSnapshot({
        timestamp: t0,
        battery: { soc: 20 },
        charging: {
          state: 'charging',
          powerKw: 150,
          energyAddedKwh: 1.5,
          fastChargerPresent: true,
        },
        location: { latitude: 37.77, longitude: -122.42 },
      }),
    );
    expect(c1.nextState).toBe('charging');
    expect(c1.events.some((e) => e.type === 'charge_started')).toBe(true);

    const c2 = sm.processSnapshot(
      makeSnapshot({
        timestamp: t0 + 600_000,
        battery: { soc: 55 },
        charging: {
          state: 'charging',
          powerKw: 110,
          energyAddedKwh: 26.0,
          fastChargerPresent: true,
        },
      }),
    );
    expect(c2.chargesToSave[0]?.maxPowerKw).toBe(150);
    expect(c2.chargesToSave[0]?.avgPowerKw).toBe(130);
    expect(c2.chargesToSave[0]?.chargerType).toBe('dc');

    const c3 = sm.processSnapshot(
      makeSnapshot({
        timestamp: t0 + 1_200_000,
        battery: { soc: 80 },
        charging: {
          state: 'complete',
          powerKw: 0,
          energyAddedKwh: 45.0,
        },
      }),
    );
    expect(c3.nextState).toBe('parked');
    const done = c3.events.find((e) => e.type === 'charge_completed');
    expect(done).toBeDefined();
    if (done?.type === 'charge_completed') {
      expect(done.chargeSession.status).toBe('completed');
      expect(done.chargeSession.startSoc).toBe(20);
      expect(done.chargeSession.endSoc).toBe(80);
      expect(done.chargeSession.energyAddedKwh).toBe(45);
      expect(done.chargeSession.maxPowerKw).toBe(150);
      expect(done.chargeSession.durationSec).toBe(1200);
    }
  });

  it('backs off while parked and stops polling so the car can sleep', () => {
    const sm = new VehicleStateMachine({ vehicleId: 'veh-1' });
    const config = POLLING_PRESETS.frugal; // [60, 120, 300, 600]
    const t0 = 1_700_000_000_000;

    // 1st parked snapshot -> attempt 0 -> 60s
    const r0 = sm.processSnapshot(makeSnapshot({ timestamp: t0, battery: { soc: 70 } }), config);
    expect(r0.nextState).toBe('parked');
    expect(r0.nextPollDelaySec).toBe(60);

    // 2nd parked snapshot -> attempt 1 -> 120s
    const r1 = sm.processSnapshot(makeSnapshot({ timestamp: t0 + 60_000 }), config);
    expect(r1.nextPollDelaySec).toBe(120);

    // 3rd -> 300s
    const r2 = sm.processSnapshot(makeSnapshot({ timestamp: t0 + 180_000 }), config);
    expect(r2.nextPollDelaySec).toBe(300);

    // 4th -> 600s
    const r3 = sm.processSnapshot(makeSnapshot({ timestamp: t0 + 480_000 }), config);
    expect(r3.nextPollDelaySec).toBe(600);

    // 5th -> backoff exhausted -> STOP polling (null)
    const r4 = sm.processSnapshot(makeSnapshot({ timestamp: t0 + 1_080_000 }), config);
    expect(r4.nextPollDelaySec).toBeNull();

    // Car falls asleep -> non-waking heartbeat returns null for vehicle_data polling
    const asleep = sm.processOnlineState('asleep', t0 + 1_800_000, config);
    expect(asleep.nextState).toBe('asleep');
    expect(asleep.nextPollDelaySec).toBeNull();
  });

  it('respects CostGovernor degraded and paused budget states', () => {
    const sm = new VehicleStateMachine({ vehicleId: 'veh-1' });
    const governor = new CostGovernor();
    const now = Date.UTC(2026, 5, 15, 12, 0, 0);

    const degradedStatus = governor.evaluateBudget({
      providerId: 'tesla-fleet',
      usageRecords: [
        {
          id: 'u1',
          providerId: 'tesla-fleet',
          callType: 'vehicle_data',
          count: 4250,
          estimatedCostUsd: 8.5, // 85% of $10 cap
          timestamp: now - 3600_000,
        },
      ],
      pricing: DEFAULT_TESLA_PRICING,
      nowMs: now,
    });
    expect(degradedStatus.level).toBe('degraded');

    const drivingDegraded = sm.processSnapshot(
      makeSnapshot({ timestamp: now, drive: { gear: 'D', speedKmh: 50 } }),
      POLLING_PRESETS.frugal,
      degradedStatus,
    );
    // 120s * 2 = 240s
    expect(drivingDegraded.nextPollDelaySec).toBe(240);

    const pausedStatus = governor.evaluateBudget({
      providerId: 'tesla-fleet',
      usageRecords: [
        {
          id: 'u2',
          providerId: 'tesla-fleet',
          callType: 'vehicle_data',
          count: 5000,
          estimatedCostUsd: 10.0, // 100% of $10 cap
          timestamp: now - 3600_000,
        },
      ],
      pricing: DEFAULT_TESLA_PRICING,
      nowMs: now,
    });
    expect(pausedStatus.level).toBe('paused');

    const drivingPaused = sm.processSnapshot(
      makeSnapshot({ timestamp: now + 60_000, drive: { gear: 'D', speedKmh: 50 } }),
      POLLING_PRESETS.frugal,
      pausedStatus,
    );
    expect(drivingPaused.nextPollDelaySec).toBeNull();
  });
});

describe('checks far apart (makers with a daily request limit)', () => {
  const MIN = 60_000;
  const T0 = Date.UTC(2026, 5, 1, 8);
  const config = { ...POLLING_PRESETS.frugal, sparse: true };
  const snap = (minute: number, soc: number, odometerKm: number, charging = false) =>
    makeSnapshot({
      timestamp: T0 + minute * MIN,
      battery: { soc },
      drive: { odometerKm },
      charging: charging ? { state: 'charging', powerKw: 11 } : { state: 'disconnected' },
    });
  const machine = () => new VehicleStateMachine({ vehicleId: 'veh-1', nominalBatteryCapacityKwh: 80 });

  it('counts a charge from the last check before it and marks its times approximate', () => {
    const m = machine();
    m.processSnapshot(snap(0, 40, 100), config);
    m.processSnapshot(snap(36, 45, 100, true), config);
    const { chargesToSave } = m.processSnapshot(snap(72, 50, 100), config);
    expect(chargesToSave).toHaveLength(1);
    expect(chargesToSave[0]).toMatchObject({
      status: 'completed',
      startedAt: T0,
      startSoc: 40,
      endSoc: 50,
      energyAddedKwh: 8,
      reconstructed: true,
    });
  });

  it('keeps a drive that began after a charge in the same gap', () => {
    const m = machine();
    m.processSnapshot(snap(0, 40, 100), config);
    m.processSnapshot(snap(36, 60, 100, true), config);
    const { chargesToSave, drivesToSave } = m.processSnapshot(snap(72, 55, 130), config);
    expect(chargesToSave).toMatchObject([{ status: 'completed', endSoc: 60, energyAddedKwh: 16 }]);
    expect(drivesToSave).toMatchObject([
      { distanceKm: 30, reconstructed: true, energyUsedKwh: null },
    ]);
  });

  it('splits two charges with a drive between them', () => {
    const m = machine();
    m.processSnapshot(snap(0, 40, 100, true), config);
    const { chargesToSave, drivesToSave } = m.processSnapshot(snap(36, 50, 130, true), config);
    expect(chargesToSave.map((c) => c.status)).toEqual(['completed', 'in_progress']);
    expect(chargesToSave[1]?.id).not.toBe(chargesToSave[0]?.id);
    expect(drivesToSave).toMatchObject([{ distanceKm: 30 }]);
  });

  it('leaves frequent checks as they were', () => {
    const m = machine();
    m.processSnapshot(snap(0, 40, 100));
    m.processSnapshot(snap(1, 41, 100, true));
    const { chargesToSave } = m.processSnapshot(snap(2, 42, 100));
    expect(chargesToSave[0]).toMatchObject({ startedAt: T0 + MIN, startSoc: 41 });
    expect(chargesToSave[0]?.reconstructed).toBeFalsy();
  });
});

it('estimates charged energy from the battery level when the car does not report it', () => {
  const m = new VehicleStateMachine({ vehicleId: 'veh-1', nominalBatteryCapacityKwh: 69 });
  const at = (timestamp: number, soc: number, state: 'charging' | 'complete') =>
    m.processSnapshot(makeSnapshot({ timestamp, battery: { soc }, charging: { state } }));
  at(1_000_000, 50, 'charging');
  const { chargesToSave } = at(1_060_000, 60, 'complete');
  expect(chargesToSave[0]).toMatchObject({ status: 'completed', energyAddedKwh: 6.9 });
});
