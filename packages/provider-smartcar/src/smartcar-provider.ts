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
import { validateOutboundUrl } from '@opentelematics/core';
import {
  mapSmartcarDataToSnapshot,
  mapSmartcarVehicleToInfo,
  type SmartcarBatteryResponse,
  type SmartcarChargeResponse,
  type SmartcarLocationResponse,
  type SmartcarOdometerResponse,
  type SmartcarTirePressureResponse,
  type SmartcarVehicleAttributes,
} from './mapper.js';
import { DEFAULT_SMARTCAR_SCOPES } from './oauth.js';
import { SMARTCAR_PRICING } from './pricing.js';

const DEFAULT_TIMEOUT_MS = 10_000;

export const SMARTCAR_API_BASE_URL = 'https://api.smartcar.com';

export interface SmartcarProviderOptions {
  /** Bearer access token or async token resolver (supports auto-refresh). */
  accessToken: string | (() => Promise<string> | string);
  /** Optional API base URL override (defaults to `https://api.smartcar.com`). */
  baseUrl?: string;
  /** Granted read-only OAuth scopes used to derive capabilities and endpoints. */
  scopes?: readonly string[];
  /** Injectable Web-standard `fetch` implementation for testing. */
  fetch?: typeof fetch;
  /** Injectable clock for deterministic tests. */
  now?: () => number;
}

/**
 * Strictly READ-ONLY Smartcar API v2.0 multi-brand telemetry provider.
 * Supports 30+ OEMs (Hyundai, Kia, Ford, Rivian, VW, BMW, Audi, Volvo, etc.)
 * without touching core, storage, or UI. Never wakes vehicles or sends commands.
 */
export class SmartcarProvider implements VehicleProvider {
  readonly id = 'smartcar';
  readonly name = 'Smartcar';
  readonly auth: AuthStrategy = 'oauth2-pkce';
  readonly official = true;
  readonly pricing: PricingModel = SMARTCAR_PRICING;

  private readonly accessTokenProvider: () => Promise<string>;
  private readonly baseUrl: string;
  private readonly scopes: Set<string>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(options: SmartcarProviderOptions) {
    this.accessTokenProvider =
      typeof options.accessToken === 'function'
        ? async () => (options.accessToken as () => Promise<string> | string)()
        : async () => options.accessToken as string;

    this.baseUrl = validateOutboundUrl(options.baseUrl ?? SMARTCAR_API_BASE_URL, {
      allowQuery: false,
    })
      .toString()
      .replace(/\/+$/, '');
    this.scopes = new Set(options.scopes ?? DEFAULT_SMARTCAR_SCOPES);
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.now = options.now ?? (() => Date.now());
  }

  capabilities(_vehicle: VehicleRef): Capability[] {
    const caps = new Set<Capability>();

    if (this.scopes.has('read_battery')) {
      caps.add('battery');
    }
    if (this.scopes.has('read_charge')) {
      caps.add('charging');
    }
    if (this.scopes.has('read_location')) {
      caps.add('location');
    }
    if (this.scopes.has('read_tires')) {
      caps.add('tires');
    }

    return Array.from(caps);
  }

  async listVehicles(): Promise<VehicleInfo[]> {
    const listRes = await this.requestJson<{ vehicles: string[] }>('/v2.0/vehicles');
    const ids = Array.isArray(listRes.vehicles) ? listRes.vehicles : [];

    const infos = await Promise.all(
      ids.map(async (externalId) => {
        const encoded = encodeURIComponent(externalId);
        const attrs = await this.requestJson<SmartcarVehicleAttributes>(
          `/v2.0/vehicles/${encoded}`,
        );
        let vin: string | null = null;
        if (this.scopes.has('read_vin')) {
          const vinRes = await this.requestOptionalJson<{ vin?: string }>(
            `/v2.0/vehicles/${encoded}/vin`,
          );
          vin = vinRes?.vin ?? null;
        }
        return mapSmartcarVehicleToInfo(attrs, vin, 'online');
      }),
    );

    return infos;
  }

  /**
   * Non-waking status check using `GET /v2.0/vehicles/{id}` metadata endpoint.
   * Returns `'online'` when reachable or `'offline'` when unreachable/unavailable.
   */
  async getOnlineState(vehicle: VehicleRef): Promise<VehicleOnlineState> {
    const encoded = encodeURIComponent(vehicle.externalId);
    const token = await this.accessTokenProvider();
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/v2.0/vehicles/${encoded}`, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      if (res.ok) {
        return 'online';
      }
      if (res.status === 408 || res.status === 409 || res.status >= 500) {
        return 'offline';
      }
      const text = (await res.text().catch(() => '')).slice(0, 512);
      throw new Error(`Smartcar status check failed (${res.status}): ${text}`);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Smartcar status check failed')) {
        throw err;
      }
      return 'offline';
    }
  }

  async getSnapshot(vehicle: VehicleRef, opts?: SnapshotOptions): Promise<CanonicalSnapshot> {
    const encoded = encodeURIComponent(vehicle.externalId);
    const includeLocation = opts?.includeLocation !== false && this.scopes.has('read_location');

    const [battery, charge, odometer, tires, location] = await Promise.all([
      this.scopes.has('read_battery')
        ? this.requestOptionalJson<SmartcarBatteryResponse>(`/v2.0/vehicles/${encoded}/battery`)
        : Promise.resolve(null),
      this.scopes.has('read_charge')
        ? this.requestOptionalJson<SmartcarChargeResponse>(`/v2.0/vehicles/${encoded}/charge`)
        : Promise.resolve(null),
      this.scopes.has('read_odometer')
        ? this.requestOptionalJson<SmartcarOdometerResponse>(`/v2.0/vehicles/${encoded}/odometer`)
        : Promise.resolve(null),
      this.scopes.has('read_tires')
        ? this.requestOptionalJson<SmartcarTirePressureResponse>(
            `/v2.0/vehicles/${encoded}/tires/pressure`,
          )
        : Promise.resolve(null),
      includeLocation
        ? this.requestOptionalJson<SmartcarLocationResponse>(`/v2.0/vehicles/${encoded}/location`)
        : Promise.resolve(null),
    ]);

    return mapSmartcarDataToSnapshot(
      vehicle.id,
      { battery, charge, odometer, tires, location },
      'poll',
      this.now(),
      'online',
    );
  }

  private async requestJson<T>(path: string): Promise<T> {
    const token = await this.accessTokenProvider();
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'sc-unit-system': 'metric',
      },
    });

    if (!res.ok) {
      const text = (await res.text().catch(() => '')).slice(0, 512);
      throw new Error(`Smartcar GET ${path} failed (${res.status}): ${text}`);
    }

    return (await res.json()) as T;
  }

  private async requestOptionalJson<T>(path: string): Promise<T | null> {
    const token = await this.accessTokenProvider();
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'sc-unit-system': 'metric',
      },
    });

    if (res.status === 404 || res.status === 501) {
      return null;
    }

    if (!res.ok) {
      const text = (await res.text().catch(() => '')).slice(0, 512);
      throw new Error(`Smartcar GET ${path} failed (${res.status}): ${text}`);
    }

    return (await res.json()) as T;
  }
}
