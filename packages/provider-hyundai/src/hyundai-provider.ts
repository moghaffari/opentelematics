import type {
  AuthStrategy,
  CanonicalSnapshot,
  Capability,
  PricingModel,
  SnapshotOptions,
  VehicleInfo,
  VehicleOnlineState,
  VehicleProvider,
  VehicleRef,
} from '@opentelematics/core';
import {
  HYUNDAI_BRAND_NAMES,
  HyundaiApiError,
  HyundaiTokenError,
  getHyundaiData,
  type HyundaiBrand,
  type HyundaiClientOptions,
} from './api.js';
import {
  mapHyundaiToSnapshot,
  mapHyundaiVehicleToInfo,
  type HyundaiBatteries,
  type HyundaiDriving,
  type HyundaiLocation,
  type HyundaiPowertrains,
  type HyundaiStatus,
  type HyundaiVehicle,
} from './mapper.js';
import { HYUNDAI_DAILY_CHECK_LIMIT, HYUNDAI_PRICING } from './pricing.js';

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
/**
 * The maker's own refusal of one kind of data, such as `4045` (none for this car) or `5006` (not
 * shared). Outages, rate limits and token problems are not this.
 */
const isNotAvailable = (err: unknown): boolean =>
  err instanceof HyundaiApiError &&
  !(err instanceof HyundaiTokenError) &&
  err.code !== null &&
  !err.tokenRefused &&
  err.status >= 400 &&
  err.status < 500 &&
  err.status !== 408 &&
  err.status !== 429;

export const hyundaiProviderId = (brand: HyundaiBrand) => `pleos-${brand}`;

export class HyundaiNoDataError extends Error {
  constructor(brand: HyundaiBrand) {
    super(
      `${HYUNDAI_BRAND_NAMES[brand]} has no data for this car. Check in the maker's app that connected services and data sharing are on.`,
    );
    this.name = 'HyundaiNoDataError';
  }
}

export interface HyundaiDataProviderOptions extends HyundaiClientOptions {
  now?: () => number;
}

/**
 * Strictly read-only provider for the Vehicle Data API of Hyundai, Kia and Genesis. One instance
 * per brand, because each brand has its own key. The maker answers from its servers, not the car.
 */
export class HyundaiDataProvider implements VehicleProvider {
  readonly id: string;
  readonly name: string;
  readonly auth: AuthStrategy = 'api-key';
  readonly official = true;
  readonly pricing: PricingModel = HYUNDAI_PRICING;
  readonly dailyRequestLimit = HYUNDAI_DAILY_CHECK_LIMIT;

  constructor(private readonly options: HyundaiDataProviderOptions) {
    this.id = hyundaiProviderId(options.brand);
    this.name = `${HYUNDAI_BRAND_NAMES[options.brand]} Vehicle Data API`;
  }

  capabilities(_vehicle: VehicleRef): Capability[] {
    return ['location', 'battery', 'charging', 'closures', 'tires'];
  }

  async listVehicles(): Promise<VehicleInfo[]> {
    const { vehicles } = await getHyundaiData<{ vehicles?: HyundaiVehicle[] }>(
      this.options,
      '/vehicles/consent',
    );
    return (vehicles ?? [])
      .filter((v): v is HyundaiVehicle & { vin: string } => VIN_RE.test(v.vin ?? ''))
      .map((v) => mapHyundaiVehicleToInfo(this.options.brand, v));
  }

  /** Always `online`: asking the maker never reaches the car. */
  async getOnlineState(_vehicle: VehicleRef): Promise<VehicleOnlineState> {
    return 'online';
  }

  async getSnapshot(vehicle: VehicleRef, opts?: SnapshotOptions): Promise<CanonicalSnapshot> {
    const vin = vehicle.vin || vehicle.externalId;
    if (!VIN_RE.test(vin)) throw new Error('Invalid vehicle identifier');

    // Which data exists depends on the model, so a missing part is normal
    const read = <T>(part: string) =>
      getHyundaiData<T>(this.options, `/vehicles/${vin}/${part}`).catch((err: unknown) => {
        if (isNotAvailable(err)) return null;
        throw err;
      });
    const [batteries, powertrains, driving, status, locations] = await Promise.all([
      read<HyundaiBatteries>('batteries'),
      read<HyundaiPowertrains>('powertrains'),
      read<HyundaiDriving>('driving'),
      read<HyundaiStatus>('status'),
      opts?.includeLocation === false ? null : read<HyundaiLocation>('locations'),
    ]);
    if (!batteries && !powertrains && !driving && !status && !locations) {
      throw new HyundaiNoDataError(this.options.brand);
    }
    return mapHyundaiToSnapshot(
      vehicle.id,
      { batteries, powertrains, driving, status, locations },
      this.options.now?.() ?? Date.now(),
    );
  }
}
