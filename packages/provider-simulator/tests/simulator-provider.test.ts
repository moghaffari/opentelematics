import { describe, expect, it } from 'vitest';
import { runProviderConformanceSuite } from '@opentelematics/provider-conformance';
import { SimulatorProvider } from '../src/index.js';

describe('SimulatorProvider multi-brand demo & physics', () => {
  it('pre-seeds 2 multi-brand vehicles with distinct read-only capabilities', async () => {
    const sim = new SimulatorProvider({ initialNowMs: 1_735_000_000_000 });
    const vehicles = await sim.listVehicles();
    expect(vehicles).toHaveLength(2);

    const modelY = vehicles.find((v) => v.externalId === 'sim-model-y')!;
    const ex40 = vehicles.find((v) => v.externalId === 'sim-ex40')!;
    expect(modelY.make).toBe('Tesla');
    expect(ex40.make).toBe('Volvo');

    const yCaps = sim.capabilities({
      id: 'v-y',
      providerId: sim.id,
      externalId: modelY.externalId,
    });
    const iCaps = sim.capabilities({
      id: 'v-i',
      providerId: sim.id,
      externalId: ex40.externalId,
    });

    expect(yCaps).toContain('tires');
    expect(yCaps).toContain('software');
    expect(yCaps).toContain('location');
    expect(iCaps).toContain('tires');
    expect(iCaps).not.toContain('location');
    expect(iCaps).not.toContain('software');
  });

  it('simulates driving along the scenic GPS loop with odometer increment and SoC drain', async () => {
    const sim = new SimulatorProvider({ initialNowMs: 1_735_000_000_000 });
    const ref = { id: 'v-y', providerId: sim.id, externalId: 'sim-model-y' };

    const before = await sim.getSnapshot(ref);
    sim.triggerDrive('sim-model-y');
    sim.tick('sim-model-y', 300); // 5 minutes driving

    const after = await sim.getSnapshot(ref);
    expect(after.drive?.gear).toBe('D');
    expect(after.drive?.speedKmh).toBeGreaterThan(0);
    expect(after.drive?.odometerKm).toBeGreaterThan(before.drive!.odometerKm!);
    expect(after.battery!.soc).toBeLessThan(before.battery!.soc);
    expect(after.location?.latitude).not.toBe(before.location?.latitude);
  });

  it('simulates AC 11kW charging and DC fast-charge taper curve above 80% SoC', async () => {
    const sim = new SimulatorProvider({ initialNowMs: 1_735_000_000_000 });
    const ref = { id: 'v-i', providerId: sim.id, externalId: 'sim-ex40' };

    // AC 11kW charging
    sim.triggerCharge('sim-ex40', false, 85);
    const acStart = await sim.getSnapshot(ref);
    expect(acStart.charging?.state).toBe('charging');
    expect(acStart.charging?.powerKw).toBe(11);

    sim.tick('sim-ex40', 1800); // 30 mins AC
    const acMid = await sim.getSnapshot(ref);
    expect(acMid.battery!.soc).toBeGreaterThan(acStart.battery!.soc);
    expect(acMid.charging!.energyAddedKwh).toBeGreaterThan(0);

    // DC fast charge & verify taper above 80% SoC
    sim.triggerCharge('sim-ex40', true, 95);
    const dcLow = await sim.getSnapshot(ref);
    const powerBefore80 = dcLow.charging!.powerKw!;

    // Charge until past 82% SoC
    for (let i = 0; i < 20; i += 1) {
      sim.tick('sim-ex40', 120);
    }
    const dcHigh = await sim.getSnapshot(ref);
    expect(dcHigh.battery!.soc).toBeGreaterThan(80);
    expect(dcHigh.charging!.powerKw!).toBeLessThan(powerBefore80);
  });

  it('gives the EX40 only what the real Volvo provider reports, and caps its DC power', async () => {
    const sim = new SimulatorProvider({ initialNowMs: 1_735_000_000_000 });
    const ref = { id: 'v-v', providerId: sim.id, externalId: 'sim-ex40' };
    const snap = await sim.getSnapshot(ref);
    expect(snap.battery).toBeDefined();
    expect(snap.location).toBeUndefined();
    expect(snap.climate).toBeUndefined();
    expect(snap.software).toBeUndefined();

    sim.triggerCharge('sim-ex40', true, 95);
    sim.tick('sim-ex40', 1);
    const dc = await sim.getSnapshot(ref);
    expect(dc.charging?.powerKw).toBeLessThanOrEqual(200);
  });

  it('supports sleep state without waking on getOnlineState', async () => {
    const sim = new SimulatorProvider({ initialNowMs: 1_735_000_000_000 });
    const ref = { id: 'v-y', providerId: sim.id, externalId: 'sim-model-y' };

    sim.triggerSleep('sim-model-y');
    expect(await sim.getOnlineState(ref)).toBe('asleep');
    expect(await sim.getOnlineState(ref)).toBe('asleep');
  });
});

// Run reusable Provider Conformance Suite against SimulatorProvider
runProviderConformanceSuite(
  'SimulatorProvider',
  () => new SimulatorProvider({ initialNowMs: 1_735_000_000_000 }),
  {
    putVehicleToSleep: (provider, vehicle) => {
      (provider as SimulatorProvider).triggerSleep(vehicle.externalId);
    },
  },
);
