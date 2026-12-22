import { describe, expect, it } from 'vitest';
import type {
  AuthStrategy,
  Capability,
  VehicleOnlineState,
  VehicleProvider,
  VehicleRef,
} from '@opentelematics/core';

export const VALID_AUTH_STRATEGIES: readonly AuthStrategy[] = [
  'oauth2-pkce',
  'oauth2-device-code',
  'api-key',
  'username-password-unofficial',
  'none',
];

export const VALID_ONLINE_STATES: readonly VehicleOnlineState[] = [
  'online',
  'asleep',
  'offline',
];

export const READ_ONLY_CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>([
  'location',
  'battery',
  'charging',
  'charging.history',
  'climate',
  'closures',
  'tires',
  'software',
  'stream',
  'energy',
]);

export interface ConformanceSuiteOptions {
  /** Optional hook to place a vehicle into asleep state to verify non-waking getOnlineState. */
  putVehicleToSleep?: (provider: VehicleProvider, vehicle: VehicleRef) => Promise<void> | void;
}

/**
 * Reusable Vitest conformance suite validating any read-only `VehicleProvider`
 * implementation against the OpenTelematics contract.
 */
export function runProviderConformanceSuite(
  name: string,
  createProvider: () => VehicleProvider | Promise<VehicleProvider>,
  options: ConformanceSuiteOptions = {},
): void {
  describe(`VehicleProvider Read-Only Conformance: ${name}`, () => {
    it('exposes valid metadata, pricing, and strictly read-only contract', async () => {
      const provider = await createProvider();

      expect(typeof provider.id).toBe('string');
      expect(provider.id.trim().length).toBeGreaterThan(0);
      expect(typeof provider.name).toBe('string');
      expect(provider.name.trim().length).toBeGreaterThan(0);
      expect(VALID_AUTH_STRATEGIES).toContain(provider.auth);
      expect(typeof provider.official).toBe('boolean');

      // Strictly read-only: must not expose mutating command or wake methods
      expect(provider.execute).toBeUndefined();
      expect(provider.wake).toBeUndefined();

      if (provider.pricing) {
        expect(provider.pricing.currency).toBe('USD');
        expect(provider.pricing.monthlyCreditUsd).toBeGreaterThanOrEqual(0);
        for (const cost of Object.values(provider.pricing.costPerCall)) {
          expect(typeof cost).toBe('number');
          expect(cost).toBeGreaterThanOrEqual(0);
        }
      }
    });

    it('listVehicles() returns well-formed VehicleInfo entries', async () => {
      const provider = await createProvider();
      const vehicles = await provider.listVehicles();

      expect(Array.isArray(vehicles)).toBe(true);
      expect(vehicles.length).toBeGreaterThan(0);

      for (const v of vehicles) {
        expect(typeof v.externalId).toBe('string');
        expect(v.externalId.length).toBeGreaterThan(0);
        expect(typeof v.displayName).toBe('string');
        expect(v.displayName.length).toBeGreaterThan(0);
        expect(typeof v.make).toBe('string');
        expect(v.make.length).toBeGreaterThan(0);
        expect(VALID_ONLINE_STATES).toContain(v.onlineState);
      }
    });

    it('capabilities() returns unique, strictly read-only telemetry capabilities', async () => {
      const provider = await createProvider();
      const vehicles = await provider.listVehicles();
      const first = vehicles[0]!;
      const ref: VehicleRef = {
        id: `veh-${first.externalId}`,
        providerId: provider.id,
        externalId: first.externalId,
        vin: first.vin,
      };

      const caps = provider.capabilities(ref);
      expect(Array.isArray(caps)).toBe(true);
      expect(caps.length).toBeGreaterThan(0);
      expect(new Set(caps).size).toBe(caps.length);

      for (const cap of caps) {
        expect(READ_ONLY_CAPABILITIES.has(cap)).toBe(true);
      }
    });

    it('getOnlineState() returns a valid online state without waking a sleeping vehicle', async () => {
      const provider = await createProvider();
      const vehicles = await provider.listVehicles();
      const first = vehicles[0]!;
      const ref: VehicleRef = {
        id: `veh-${first.externalId}`,
        providerId: provider.id,
        externalId: first.externalId,
        vin: first.vin,
      };

      const initialState = await provider.getOnlineState(ref);
      expect(VALID_ONLINE_STATES).toContain(initialState);

      if (options.putVehicleToSleep) {
        await options.putVehicleToSleep(provider, ref);
        const sleepState1 = await provider.getOnlineState(ref);
        const sleepState2 = await provider.getOnlineState(ref);
        expect(sleepState1).toBe('asleep');
        expect(sleepState2).toBe('asleep');
      }
    });

    it('getSnapshot() returns a valid CanonicalSnapshot with bounded values', async () => {
      const provider = await createProvider();
      const vehicles = await provider.listVehicles();
      const first = vehicles[0]!;
      const ref: VehicleRef = {
        id: `veh-${first.externalId}`,
        providerId: provider.id,
        externalId: first.externalId,
        vin: first.vin,
      };

      const snapshot = await provider.getSnapshot(ref);
      expect(snapshot.vehicleId).toBe(ref.id);
      expect(typeof snapshot.timestamp).toBe('number');
      expect(snapshot.timestamp).toBeGreaterThan(0);
      expect(['poll', 'stream', 'manual']).toContain(snapshot.source);
      expect(VALID_ONLINE_STATES).toContain(snapshot.onlineState);

      if (snapshot.battery) {
        expect(snapshot.battery.soc).toBeGreaterThanOrEqual(0);
        expect(snapshot.battery.soc).toBeLessThanOrEqual(100);
        if (snapshot.battery.rangeKm !== undefined) {
          expect(snapshot.battery.rangeKm).toBeGreaterThanOrEqual(0);
        }
      }

      if (snapshot.drive?.odometerKm !== undefined) {
        expect(snapshot.drive.odometerKm).toBeGreaterThanOrEqual(0);
      }

      if (snapshot.location) {
        expect(snapshot.location.latitude).toBeGreaterThanOrEqual(-90);
        expect(snapshot.location.latitude).toBeLessThanOrEqual(90);
        expect(snapshot.location.longitude).toBeGreaterThanOrEqual(-180);
        expect(snapshot.location.longitude).toBeLessThanOrEqual(180);
      }

      // Verify includeLocation: false omits GPS coordinates
      const noLocSnapshot = await provider.getSnapshot(ref, { includeLocation: false });
      expect(noLocSnapshot.location).toBeUndefined();
    });
  });
}
