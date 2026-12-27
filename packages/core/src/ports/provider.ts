import type {
  ApiCallType,
  CanonicalCommand,
  CanonicalSnapshot,
  Capability,
  CommandResult,
  VehicleOnlineState,
  VehicleRef,
} from '../types/canonical.js';

export type AuthStrategy =
  | 'oauth2-pkce'
  | 'oauth2-device-code'
  | 'api-key'
  | 'username-password-unofficial'
  | 'none';

export interface PricingModel {
  version: string;
  currency: 'USD';
  monthlyCreditUsd: number;
  costPerCall: Record<ApiCallType, number>;
  notes?: string;
}

export type StreamProtocol = 'mtls-ws' | 'webhook' | 'sse' | 'mqtt' | 'bridge';

export interface StreamingSupport {
  supported: boolean;
  protocols: StreamProtocol[];
  ingest?(payload: unknown, headers?: Record<string, string>): Promise<CanonicalSnapshot[]>;
}

export interface VehicleInfo {
  externalId: string;
  vin?: string | null;
  displayName: string;
  make: string;
  model?: string | null;
  year?: number | null;
  trim?: string | null;
  color?: string | null;
  onlineState: VehicleOnlineState;
  extensions?: Record<string, unknown>;
}

export interface SnapshotOptions {
  includeLocation?: boolean;
  endpoints?: string[];
}

/** One finished charge from the maker's own records. */
export interface ChargeRecord {
  /** Often the time of plugging in and unplugging, so longer than the charging itself. */
  startedAt: number;
  endedAt: number;
  /** Time spent charging. */
  chargingSec: number;
  startSoc: number | null;
  endSoc: number | null;
  /** Energy drawn from the grid, which includes charging losses. */
  gridEnergyKwh: number | null;
  /** Stretches of steady power, in order; empty when unknown. */
  blocks: Array<{ startedAt: number; endedAt: number; powerKw: number }>;
  latitude: number | null;
  longitude: number | null;
  address: string | null;
}

/**
 * Multi-brand vehicle provider contract.
 * Adding a new OEM or aggregator only requires implementing this interface
 * and registering it with `ProviderRegistry`.
 */
/** The maker has no charging history from so long ago. */
export class ChargeHistoryLimitError extends Error {
  constructor(message = 'The maker does not give charging history from so long ago') {
    super(message);
    this.name = 'ChargeHistoryLimitError';
  }
}

export interface VehicleProvider {
  readonly id: string;
  readonly name: string;
  readonly auth: AuthStrategy;
  /** False for unofficial / reverse-engineered community providers. */
  readonly official: boolean;
  readonly pricing?: PricingModel;
  readonly stream?: StreamingSupport;
  /**
   * Set when only this many checks a day are allowed for the whole account, by the maker or as our
   * own careful limit. Checks are then spread evenly over the day instead of following the owner's polling settings.
   */
  readonly dailyRequestLimit?: number;

  capabilities(vehicle: VehicleRef): Capability[];
  listVehicles(): Promise<VehicleInfo[]>;
  /** Must NOT wake a sleeping vehicle. */
  getOnlineState(vehicle: VehicleRef): Promise<VehicleOnlineState>;
  getSnapshot(vehicle: VehicleRef, opts?: SnapshotOptions): Promise<CanonicalSnapshot>;
  /** How far back the maker gives charging history; without it, the app asks for a year. */
  readonly chargeHistoryMaxAgeMs?: number;
  /**
   * Finished charges that started in the period; the app reads it about once a day. Throws
   * `ChargeHistoryLimitError` when the period begins before the maker's oldest records.
   */
  getChargeHistory?(
    vehicle: VehicleRef,
    period: { from: number; to: number },
    opts?: Pick<SnapshotOptions, 'includeLocation'>,
  ): Promise<ChargeRecord[]>;
  wake?(vehicle: VehicleRef): Promise<void>;
  execute?(vehicle: VehicleRef, command: CanonicalCommand): Promise<CommandResult>;
}

export class ProviderRegistry {
  private readonly providers = new Map<string, VehicleProvider>();

  register(provider: VehicleProvider): void {
    if (this.providers.has(provider.id)) {
      throw new Error(`Provider "${provider.id}" is already registered`);
    }
    this.providers.set(provider.id, provider);
  }

  unregister(providerId: string): boolean {
    return this.providers.delete(providerId);
  }

  get(providerId: string): VehicleProvider | undefined {
    return this.providers.get(providerId);
  }

  getOrThrow(providerId: string): VehicleProvider {
    const provider = this.providers.get(providerId);
    if (!provider) {
      throw new Error(`Provider "${providerId}" is not registered`);
    }
    return provider;
  }

  list(): VehicleProvider[] {
    return Array.from(this.providers.values());
  }

  has(providerId: string): boolean {
    return this.providers.has(providerId);
  }
}
