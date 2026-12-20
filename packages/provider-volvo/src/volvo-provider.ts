import {
  validateOutboundUrl,
  type AuthStrategy,
  type CanonicalSnapshot,
  type Capability,
  type PricingModel,
  type SnapshotOptions,
  type VehicleInfo,
  type VehicleOnlineState,
  type VehicleProvider,
  type VehicleRef,
} from '@opentelematics/core';
import {
  mapVolvoDataToSnapshot,
  mapVolvoVehicleToInfo,
  type VolvoDoorsData,
  type VolvoEnergyState,
  type VolvoOdometerData,
  type VolvoTyresData,
  type VolvoVehicleDetails,
  type VolvoVehicleListItem,
  type VolvoWindowsData,
} from './mapper.js';
import { DEFAULT_VOLVO_SCOPES } from './oauth.js';
import { VOLVO_PRICING } from './pricing.js';

export const VOLVO_CONNECTED_API_BASE_URL = 'https://api.volvocars.com/connected-vehicle/v2';
export const VOLVO_ENERGY_API_BASE_URL = 'https://api.volvocars.com/energy/v2';

const DEFAULT_TIMEOUT_MS = 10_000;
const VOLVO_VIN_RE = /^[A-Za-z0-9_-]{1,32}$/;

function assertValidVin(raw: string): string {
  if (!VOLVO_VIN_RE.test(raw)) {
    throw new Error('Invalid Volvo vehicle identifier');
  }
  return raw;
}

export interface VolvoConnectedProviderOptions {
  /** Volvo Cars Developer Portal subscription key (`vcc-api-key` header). */
  vccApiKey: string;
  /** Bearer access token or async token resolver (supports auto-refresh). */
  accessToken: string | (() => Promise<string> | string);
  /** Optional Connected Vehicle API v2 base URL override. */
  connectedApiBaseUrl?: string;
  /** Optional Energy API v2 base URL override. */
  energyApiBaseUrl?: string;
  /** Granted read-only OAuth scopes used to derive capabilities and endpoints. */
  scopes?: readonly string[];
  /** Injectable Web-standard `fetch` implementation for testing. */
  fetch?: typeof fetch;
  /** Injectable clock for deterministic tests. */
  now?: () => number;
}

/**
 * Strictly READ-ONLY Volvo Cars Connected Vehicle API v2 + Energy API v2 provider
 * (Direct EU Data Act OEM integration).
 * Never wakes sleeping vehicles and never sends commands.
 */
export class VolvoConnectedProvider implements VehicleProvider {
  readonly id = 'volvo-connected';
  readonly name = 'Volvo Cars Connected Vehicle API';
  readonly auth: AuthStrategy = 'oauth2-pkce';
  readonly official = true;
  readonly pricing: PricingModel = VOLVO_PRICING;

  private readonly vccApiKey: string;
  private readonly accessTokenProvider: () => Promise<string>;
  private readonly connectedApiBaseUrl: string;
  private readonly energyApiBaseUrl: string;
  private readonly scopes: Set<string>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(options: VolvoConnectedProviderOptions) {
    if (!options.vccApiKey || !options.vccApiKey.trim()) {
      throw new Error('VolvoConnectedProvider requires a non-empty `vccApiKey`');
    }
    this.vccApiKey = options.vccApiKey.trim();
    this.accessTokenProvider =
      typeof options.accessToken === 'function'
        ? async () => (options.accessToken as () => Promise<string> | string)()
        : async () => options.accessToken as string;

    const rawConnected = options.connectedApiBaseUrl ?? VOLVO_CONNECTED_API_BASE_URL;
    const rawEnergy = options.energyApiBaseUrl ?? VOLVO_ENERGY_API_BASE_URL;
    validateOutboundUrl(rawConnected, { allowQuery: false });
    validateOutboundUrl(rawEnergy, { allowQuery: false });
    this.connectedApiBaseUrl = rawConnected.replace(/\/+$/, '');
    this.energyApiBaseUrl = rawEnergy.replace(/\/+$/, '');
    this.scopes = new Set(options.scopes ?? DEFAULT_VOLVO_SCOPES);
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.now = options.now ?? (() => Date.now());
  }

  capabilities(_vehicle: VehicleRef): Capability[] {
    const caps = new Set<Capability>();

    if (this.scopes.has('energy:state:read')) {
      caps.add('battery');
      caps.add('charging');
    }
    if (
      this.scopes.has('conve:doors_status') ||
      this.scopes.has('conve:windows_status') ||
      this.scopes.has('conve:lock_status')
    ) {
      caps.add('closures');
    }
    if (this.scopes.has('conve:tyre_status')) {
      caps.add('tires');
    }

    return Array.from(caps);
  }

  async listVehicles(): Promise<VehicleInfo[]> {
    const res = await this.requestJson<{ data?: VolvoVehicleListItem[] }>(
      `${this.connectedApiBaseUrl}/vehicles`,
    );
    const items = Array.isArray(res.data) ? res.data : [];

    const infos = await Promise.all(
      items.map(async (item) => {
        const vin = assertValidVin(item.vin);
        const encoded = encodeURIComponent(vin);
        const detailsRes = await this.requestOptionalJson<{ data?: VolvoVehicleDetails }>(
          `${this.connectedApiBaseUrl}/vehicles/${encoded}`,
        );
        const details: VolvoVehicleDetails = detailsRes?.data ?? { vin };
        return mapVolvoVehicleToInfo(details, 'online');
      }),
    );

    return infos;
  }

  /**
   * Non-waking status check using `GET /connected-vehicle/v2/vehicles/{vin}`.
   */
  async getOnlineState(vehicle: VehicleRef): Promise<VehicleOnlineState> {
    const vin = encodeURIComponent(assertValidVin(vehicle.vin || vehicle.externalId));
    const token = await this.accessTokenProvider();
    try {
      const res = await this.fetchImpl(`${this.connectedApiBaseUrl}/vehicles/${vin}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'vcc-api-key': this.vccApiKey,
          Accept: 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      });
      if (res.ok) return 'online';
      if (res.status === 408 || res.status === 409 || res.status >= 500) {
        return 'offline';
      }
      const text = (await res.text().catch(() => '')).slice(0, 512);
      throw new Error(`Volvo status check failed (${res.status}): ${text}`);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Volvo status check failed')) {
        throw err;
      }
      return 'offline';
    }
  }

  async getSnapshot(vehicle: VehicleRef, _opts?: SnapshotOptions): Promise<CanonicalSnapshot> {
    const vin = encodeURIComponent(assertValidVin(vehicle.vin || vehicle.externalId));

    const hasDoors =
      this.scopes.has('conve:doors_status') || this.scopes.has('conve:lock_status');

    const [energyRes, odometerRes, doorsRes, windowsRes, tyresRes] = await Promise.all([
      this.scopes.has('energy:state:read')
        ? this.requestOptionalJson<VolvoEnergyState>(
            `${this.energyApiBaseUrl}/vehicles/${vin}/state`,
          )
        : Promise.resolve(null),
      this.scopes.has('conve:odometer_status')
        ? this.requestOptionalJson<{ data?: VolvoOdometerData }>(
            `${this.connectedApiBaseUrl}/vehicles/${vin}/odometer`,
          )
        : Promise.resolve(null),
      hasDoors
        ? this.requestOptionalJson<{ data?: VolvoDoorsData }>(
            `${this.connectedApiBaseUrl}/vehicles/${vin}/doors`,
          )
        : Promise.resolve(null),
      this.scopes.has('conve:windows_status')
        ? this.requestOptionalJson<{ data?: VolvoWindowsData }>(
            `${this.connectedApiBaseUrl}/vehicles/${vin}/windows`,
          )
        : Promise.resolve(null),
      this.scopes.has('conve:tyre_status')
        ? this.requestOptionalJson<{ data?: VolvoTyresData }>(
            `${this.connectedApiBaseUrl}/vehicles/${vin}/tyres`,
          )
        : Promise.resolve(null),
    ]);

    // Volvo Energy API v2 may return fields at top-level or wrapped in `{ data: ... }`
    const energy = unwrapData<VolvoEnergyState>(energyRes);

    return mapVolvoDataToSnapshot(
      vehicle.id,
      {
        energy,
        odometer: odometerRes?.data ?? null,
        doors: doorsRes?.data ?? null,
        windows: windowsRes?.data ?? null,
        tyres: tyresRes?.data ?? null,
      },
      'poll',
      this.now(),
      'online',
    );
  }

  private async requestJson<T>(url: string): Promise<T> {
    const token = await this.accessTokenProvider();
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'vcc-api-key': this.vccApiKey,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });

    if (!res.ok) {
      const text = (await res.text().catch(() => '')).slice(0, 512);
      throw new Error(`Volvo GET ${url} failed (${res.status}): ${text}`);
    }

    return (await res.json()) as T;
  }

  private async requestOptionalJson<T>(url: string): Promise<T | null> {
    const token = await this.accessTokenProvider();
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'vcc-api-key': this.vccApiKey,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });

    if (res.status === 404 || res.status === 501) {
      return null;
    }

    if (!res.ok) {
      const text = (await res.text().catch(() => '')).slice(0, 512);
      throw new Error(`Volvo GET ${url} failed (${res.status}): ${text}`);
    }

    return (await res.json()) as T;
  }
}

function unwrapData<T>(payload: T | { data?: T } | null): T | null {
  if (!payload || typeof payload !== 'object') return null;
  if ('data' in payload && payload.data && typeof payload.data === 'object') {
    return payload.data;
  }
  return payload as T;
}
