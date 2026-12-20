import {
  validateOutboundUrl,
  type AuthStrategy,
  type CanonicalSnapshot,
  type Capability,
  type PricingModel,
  type SnapshotOptions,
  type StreamingSupport,
  type VehicleInfo,
  type VehicleOnlineState,
  type VehicleProvider,
  type VehicleRef,
} from '@opentelematics/core';
import {
  mapTeslaOnlineState,
  mapTeslaVehicleDataToSnapshot,
  mapTeslaVehicleToInfo,
  type TeslaVehicleData,
  type TeslaVehicleSummary,
} from './mapper.js';
import { DEFAULT_TESLA_SCOPES, TESLA_CHARGING_BILLING_SCOPE } from './oauth.js';
import { TESLA_FLEET_PRICING } from './pricing.js';
import { getRegionBaseUrl, type TeslaRegion } from './regions.js';

const INVOICE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_INVOICE_PDF_BYTES = 700 * 1024; // 700 KiB raw cap -> <1 MiB base64 row in Cloudflare D1
const DEFAULT_TIMEOUT_MS = 10_000;

export interface TeslaChargingFee {
  feeType?: string;
  currencyCode?: string;
  totalDue?: number;
  totalBase?: number;
  totalTax?: number;
  usageBase?: number;
  usageTier1?: number;
  usageTier2?: number;
  usageTier3?: number;
  usageTier4?: number;
  rateBase?: number;
  uom?: string;
}

export interface TeslaChargingInvoiceRef {
  fileName?: string;
  contentId?: string;
  invoiceType?: string;
}

export interface TeslaChargingHistoryItem {
  sessionId: number;
  vin: string;
  siteLocationName: string;
  chargeStartDateTime: string;
  chargeStopDateTime: string;
  unlatchDateTime?: string;
  countryCode?: string;
  fees: TeslaChargingFee[];
  billingType?: string;
  invoices: TeslaChargingInvoiceRef[];
  vehicleMakeType?: string;
}

export interface TeslaChargingHistoryQuery {
  vin?: string;
  startTime?: string;
  endTime?: string;
  pageNo?: number;
  pageSize?: number;
}

export interface TeslaInvoicePdfResult {
  bytes: Uint8Array;
  mimeType: 'application/pdf';
  filename: string;
}

export interface TeslaFleetProviderOptions {
  /** Bearer access token or async token resolver (supports auto-refresh). */
  accessToken: string | (() => Promise<string> | string);
  /** Fleet API region (`na` | `eu` | `cn`). Defaults to `na`. */
  region?: TeslaRegion;
  /** Optional base URL override (useful for testing or custom gateways). */
  baseUrl?: string;
  /** Granted read-only OAuth scopes used to derive telemetry capabilities. */
  scopes?: readonly string[];
  /** Injectable Web-standard `fetch` implementation for testing. */
  fetch?: typeof fetch;
  /** Injectable clock for deterministic tests. */
  now?: () => number;
}

const DEFAULT_SNAPSHOT_ENDPOINTS = [
  'charge_state',
  'climate_state',
  'drive_state',
  'vehicle_state',
  'vehicle_config',
  'closures_state',
];

/**
 * Strictly READ-ONLY Tesla Fleet API telemetry provider.
 * Never wakes sleeping vehicles, never sends commands, and never mutates vehicle state.
 */
export class TeslaFleetProvider implements VehicleProvider {
  readonly id = 'tesla-fleet';
  readonly name = 'Tesla Fleet API';
  readonly auth: AuthStrategy = 'oauth2-pkce';
  readonly official = true;
  readonly pricing: PricingModel = TESLA_FLEET_PRICING;
  readonly stream: StreamingSupport = {
    supported: true,
    protocols: ['mtls-ws'],
  };

  private readonly accessTokenProvider: () => Promise<string>;
  private readonly baseUrl: string;
  private readonly scopes: Set<string>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(options: TeslaFleetProviderOptions) {
    this.accessTokenProvider =
      typeof options.accessToken === 'function'
        ? async () => (options.accessToken as () => Promise<string> | string)()
        : async () => options.accessToken as string;

    const rawBaseUrl = options.baseUrl ?? getRegionBaseUrl(options.region ?? 'na');
    validateOutboundUrl(rawBaseUrl, { allowQuery: false });
    this.baseUrl = rawBaseUrl.replace(/\/+$/, '');
    this.scopes = new Set(options.scopes ?? DEFAULT_TESLA_SCOPES);
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.now = options.now ?? (() => Date.now());
  }

  capabilities(_vehicle: VehicleRef): Capability[] {
    const caps = new Set<Capability>();

    if (this.scopes.has('vehicle_device_data')) {
      caps.add('battery');
      caps.add('charging');
      caps.add('climate');
      caps.add('closures');
      caps.add('tires');
      caps.add('software');
    }

    if (this.scopes.has('vehicle_location')) {
      caps.add('location');
    }

    if (this.scopes.has('energy_device_data')) {
      caps.add('energy');
    }

    return Array.from(caps);
  }

  async listVehicles(): Promise<VehicleInfo[]> {
    const data = await this.requestJson<{ response: TeslaVehicleSummary[] }>(
      'GET',
      '/api/1/vehicles',
    );
    const list = Array.isArray(data.response) ? data.response : [];
    return list.map(mapTeslaVehicleToInfo);
  }

  /**
   * Sleep-safe online state check using `GET /api/1/vehicles/{id}`.
   * Never wakes a sleeping vehicle.
   */
  async getOnlineState(vehicle: VehicleRef): Promise<VehicleOnlineState> {
    const id = encodeURIComponent(vehicle.externalId);
    const data = await this.requestJson<{ response?: { state?: string | null } }>(
      'GET',
      `/api/1/vehicles/${id}`,
    );
    return mapTeslaOnlineState(data.response?.state);
  }

  async getSnapshot(vehicle: VehicleRef, opts?: SnapshotOptions): Promise<CanonicalSnapshot> {
    const id = encodeURIComponent(vehicle.externalId);
    const endpoints = opts?.endpoints
      ? [...opts.endpoints]
      : [...DEFAULT_SNAPSHOT_ENDPOINTS];

    if (
      !opts?.endpoints &&
      opts?.includeLocation !== false &&
      this.scopes.has('vehicle_location') &&
      !endpoints.includes('location_data')
    ) {
      endpoints.push('location_data');
    }

    const query = new URLSearchParams({ endpoints: endpoints.join(';') });
    const data = await this.requestJson<{ response: TeslaVehicleData }>(
      'GET',
      `/api/1/vehicles/${id}/vehicle_data?${query.toString()}`,
    );

    const snapshot = mapTeslaVehicleDataToSnapshot(
      vehicle.id,
      data.response,
      'poll',
      this.now(),
    );

    if (opts?.includeLocation === false) {
      delete snapshot.location;
    }

    return snapshot;
  }

  /**
   * Returns true if the optional `vehicle_charging_cmds` scope was granted
   * (required by Tesla Fleet API for Supercharger billing history & PDF invoices).
   */
  hasChargingBillingScope(): boolean {
    return this.scopes.has(TESLA_CHARGING_BILLING_SCOPE);
  }

  /**
   * Fetches paginated Supercharger billing history via `GET /api/1/dx/charging/history`.
   * Strictly read-only GET; requires opt-in `vehicle_charging_cmds` scope.
   */
  async getChargingHistory(
    query: TeslaChargingHistoryQuery = {},
  ): Promise<TeslaChargingHistoryItem[]> {
    const params = new URLSearchParams();
    if (query.vin) params.set('vin', query.vin);
    if (query.startTime) params.set('startTime', query.startTime);
    if (query.endTime) params.set('endTime', query.endTime);
    if (query.pageNo != null && Number.isInteger(query.pageNo) && query.pageNo >= 1) {
      params.set('pageNo', String(query.pageNo));
    }
    if (query.pageSize != null && Number.isInteger(query.pageSize) && query.pageSize >= 1) {
      params.set('pageSize', String(Math.min(50, query.pageSize)));
    }

    const qs = params.toString();
    const path = qs ? `/api/1/dx/charging/history?${qs}` : '/api/1/dx/charging/history';
    const raw = await this.requestJson<{
      data?: TeslaChargingHistoryItem[];
      response?: TeslaChargingHistoryItem[] | { data?: TeslaChargingHistoryItem[] };
    }>('GET', path);

    if (Array.isArray(raw.data)) return raw.data;
    if (Array.isArray(raw.response)) return raw.response;
    if (raw.response && typeof raw.response === 'object' && Array.isArray(raw.response.data)) {
      return raw.response.data;
    }
    return [];
  }

  /**
   * Downloads a Tesla Supercharger PDF invoice via `GET /api/1/dx/charging/invoice/{id}`.
   * Validates invoice ID format, PDF magic bytes (`%PDF-`), and size <= 2 MiB.
   */
  async getChargingInvoicePdf(
    invoiceId: string,
    suggestedFilename?: string,
  ): Promise<TeslaInvoicePdfResult> {
    if (!INVOICE_ID_RE.test(invoiceId)) {
      throw new Error('Invalid Tesla invoice ID');
    }

    const token = await this.accessTokenProvider();
    const path = `/api/1/dx/charging/invoice/${encodeURIComponent(invoiceId)}`;
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/pdf',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });

    if (!res.ok) {
      const text = (await res.text().catch(() => '')).slice(0, 512);
      throw new Error(`Tesla Fleet API GET ${path} failed (${res.status}): ${text}`);
    }

    const declaredLen = Number(res.headers.get('content-length') ?? '0');
    if (Number.isFinite(declaredLen) && declaredLen > MAX_INVOICE_PDF_BYTES) {
      await res.body?.cancel().catch(() => {});
      throw new Error(
        `Tesla invoice PDF size out of bounds (${declaredLen} bytes; max ${MAX_INVOICE_PDF_BYTES})`,
      );
    }

    let bytes: Uint8Array;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          total += value.byteLength;
          if (total > MAX_INVOICE_PDF_BYTES) {
            await reader.cancel().catch(() => {});
            throw new Error(
              `Tesla invoice PDF size out of bounds (>${MAX_INVOICE_PDF_BYTES} bytes)`,
            );
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    } else {
      const buf = await res.arrayBuffer();
      if (buf.byteLength > MAX_INVOICE_PDF_BYTES) {
        throw new Error(
          `Tesla invoice PDF size out of bounds (${buf.byteLength} bytes; max ${MAX_INVOICE_PDF_BYTES})`,
        );
      }
      bytes = new Uint8Array(buf);
    }

    if (bytes.byteLength === 0) {
      throw new Error('Tesla invoice PDF response was empty');
    }
    // Verify %PDF- header magic bytes
    if (
      bytes.length < 5 ||
      bytes[0] !== 0x25 ||
      bytes[1] !== 0x50 ||
      bytes[2] !== 0x44 ||
      bytes[3] !== 0x46 ||
      bytes[4] !== 0x2d
    ) {
      throw new Error('Tesla invoice response is not a valid PDF document');
    }

    const safeName =
      suggestedFilename && /^[A-Za-z0-9._-]{1,120}$/.test(suggestedFilename)
        ? suggestedFilename
        : `tesla-invoice-${invoiceId}.pdf`;

    return {
      bytes,
      mimeType: 'application/pdf',
      filename: safeName.endsWith('.pdf') ? safeName : `${safeName}.pdf`,
    };
  }

  private async requestJson<T = unknown>(method: 'GET', path: string): Promise<T> {
    const token = await this.accessTokenProvider();
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });

    if (!res.ok) {
      const text = (await res.text().catch(() => '')).slice(0, 512);
      throw new Error(`Tesla Fleet API ${method} ${path} failed (${res.status}): ${text}`);
    }

    return (await res.json()) as T;
  }
}
