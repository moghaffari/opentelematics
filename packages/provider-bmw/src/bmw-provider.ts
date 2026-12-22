import {
  ChargeHistoryLimitError,
  type AuthStrategy,
  type CanonicalSnapshot,
  type Capability,
  type ChargeRecord,
  type PricingModel,
  type SnapshotOptions,
  type VehicleInfo,
  type VehicleOnlineState,
  type VehicleProvider,
  type VehicleRef,
} from '@opentelematics/core';
import {
  BMW_DESCRIPTORS,
  BMW_ESSENTIAL_DESCRIPTORS,
  mapBmwBasicDataToInfo,
  mapBmwChargingSession,
  mapBmwTelematicsToSnapshot,
  type BmwBasicData,
  type BmwChargingSession,
  type BmwTelematicData,
} from './mapper.js';
import { BMW_DAILY_REQUEST_LIMIT, BMW_PRICING } from './pricing.js';

export const BMW_API_BASE_URL = 'https://api-cardata.bmwgroup.com';

/** The number goes up when the requested fields change, so existing installs get a new one. */
const CONTAINER_NAME = 'OpenTelematics v1';
/** Every page uses one of the day's requests. */
const MAX_HISTORY_PAGES = 6;
const DAY_MS = 24 * 60 * 60_000;
/** BMW refuses a start date older than about 60 days. One day less, so a slow request still fits. */
const HISTORY_MAX_AGE_MS = 59 * DAY_MS;
/** A start date this recent has always been accepted, so a refusal then has another cause. */
const HISTORY_SAFE_AGE_MS = 31 * DAY_MS;
const TIMEOUT_MS = 15_000;
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

/** BMW refused a data request; `code` is BMW's own error number, such as `CU-429`. */
export class BmwApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string | null,
  ) {
    super(`BMW CarData request failed (${code ?? status})${message ? `: ${message}` : ''}`);
    this.name = 'BmwApiError';
  }
}

export interface BmwClientOptions {
  accessToken: string | (() => Promise<string> | string);
  /** Runs before every request, so the caller can count it; throwing stops the request. */
  beforeRequest?: () => Promise<void>;
  fetch?: typeof fetch;
}

export interface BmwCarDataProviderOptions extends BmwClientOptions {
  /** BMW's ID for the list of fields to read; see `ensureBmwContainer`. */
  containerId: string | null;
  now?: () => number;
}

async function requestBmw<T>(
  { accessToken, beforeRequest, fetch: fetchImpl }: BmwClientOptions,
  path: string,
  body?: unknown,
): Promise<T> {
  // The token comes first: a failed sign-in should not use up a request
  const token = typeof accessToken === 'function' ? await accessToken() : accessToken;
  await beforeRequest?.();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'x-version': 'v1',
    Accept: 'application/json',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await (fetchImpl ?? globalThis.fetch.bind(globalThis))(`${BMW_API_BASE_URL}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const error = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    throw new BmwApiError(
      res.status,
      typeof error?.exveErrorId === 'string' ? error.exveErrorId.slice(0, 32) : null,
      typeof error?.exveErrorMsg === 'string' ? error.exveErrorMsg.slice(0, 256) : null,
    );
  }
  return (await res.json()) as T;
}

/**
 * Returns the ID of the app's "container", BMW's name for a saved list of fields, creating it when
 * needed. This changes a setting in the owner's CarData account, never anything in the car.
 */
export async function ensureBmwContainer(client: BmwClientOptions): Promise<string> {
  const { containers } = await requestBmw<{
    containers?: Array<{ containerId?: string; name?: string; state?: string }>;
  }>(client, '/customers/containers');
  const existing = containers?.find((c) => c.name === CONTAINER_NAME && c.state === 'ACTIVE');
  if (existing?.containerId) return existing.containerId;

  const create = async (technicalDescriptors: readonly string[]) => {
    const { containerId } = await requestBmw<{ containerId?: string }>(
      client,
      '/customers/containers',
      { name: CONTAINER_NAME, purpose: 'Personal vehicle log', technicalDescriptors },
    );
    if (!containerId) throw new Error('BMW did not return a container ID');
    return containerId;
  };
  try {
    return await create(BMW_DESCRIPTORS);
  } catch (err) {
    // One field BMW no longer knows makes it refuse the whole list
    if (err instanceof BmwApiError && err.code === 'CU-402') return create(BMW_ESSENTIAL_DESCRIPTORS);
    throw err;
  }
}

/** Strictly read-only provider for BMW CarData. BMW answers from its own servers, not the car. */
export class BmwCarDataProvider implements VehicleProvider {
  readonly id = 'bmw-cardata';
  readonly name = 'BMW CarData';
  readonly auth: AuthStrategy = 'oauth2-device-code';
  readonly official = true;
  readonly pricing: PricingModel = BMW_PRICING;
  readonly dailyRequestLimit = BMW_DAILY_REQUEST_LIMIT;
  readonly chargeHistoryMaxAgeMs = HISTORY_MAX_AGE_MS;

  constructor(private readonly options: BmwCarDataProviderOptions) {}

  capabilities(_vehicle: VehicleRef): Capability[] {
    return ['location', 'battery', 'charging', 'closures', 'tires'];
  }

  async listVehicles(): Promise<VehicleInfo[]> {
    type Mapping = { vin?: string; mappingType?: string };
    const res = await requestBmw<Mapping | Mapping[]>(this.options, '/customers/vehicles/mappings');
    const mappings = Array.isArray(res) ? res : [res];

    const infos: VehicleInfo[] = [];
    for (const { vin, mappingType } of mappings) {
      // BMW gives data only to a car's main user
      if (!vin || !VIN_RE.test(vin) || mappingType !== 'PRIMARY') continue;
      const basic = await requestBmw<BmwBasicData>(
        this.options,
        `/customers/vehicles/${vin}/basicData`,
      ).catch((err: unknown) => {
        if (err instanceof BmwApiError) return {};
        throw err;
      });
      infos.push(mapBmwBasicDataToInfo(vin, basic));
    }
    return infos;
  }

  /** Always `online`: asking BMW never reaches the car, and a check would use up a request. */
  async getOnlineState(_vehicle: VehicleRef): Promise<VehicleOnlineState> {
    return 'online';
  }

  async getSnapshot(vehicle: VehicleRef, opts?: SnapshotOptions): Promise<CanonicalSnapshot> {
    const vin = vehicle.vin || vehicle.externalId;
    if (!VIN_RE.test(vin)) throw new Error('Invalid BMW vehicle identifier');
    const { containerId } = this.options;
    if (!containerId) throw new Error('BMW setup is incomplete: use Sync on the BMW Setup page');

    const { telematicData } = await requestBmw<{ telematicData?: BmwTelematicData }>(
      this.options,
      `/customers/vehicles/${vin}/telematicData?containerId=${encodeURIComponent(containerId)}`,
    );
    const now = this.options.now?.() ?? Date.now();
    const snapshot = mapBmwTelematicsToSnapshot(vehicle.id, telematicData ?? {}, now);
    if (opts?.includeLocation === false) delete snapshot.location;
    return snapshot;
  }

  async getChargeHistory(
    vehicle: VehicleRef,
    period: { from: number; to: number },
    opts?: Pick<SnapshotOptions, 'includeLocation'>,
  ): Promise<ChargeRecord[]> {
    const vin = vehicle.vin || vehicle.externalId;
    if (!VIN_RE.test(vin)) throw new Error('Invalid BMW vehicle identifier');
    const records: ChargeRecord[] = [];
    let nextToken: string | undefined;
    for (let page = 0; page < MAX_HISTORY_PAGES; page += 1) {
      const query = new URLSearchParams({
        from: new Date(period.from).toISOString(),
        to: new Date(period.to).toISOString(),
        ...(nextToken ? { nextToken } : {}),
      });
      const res = await requestBmw<{ data?: BmwChargingSession[]; next_token?: string }>(
        this.options,
        `/customers/vehicles/${vin}/chargingHistory?${query}`,
      ).catch((err: unknown) => {
        // BMW only says "Parameter invalid", so the age of the start date has to tell why
        const age = (this.options.now?.() ?? Date.now()) - period.from;
        if (err instanceof BmwApiError && err.code === 'CU-401' && page === 0 && age > HISTORY_SAFE_AGE_MS) {
          throw new ChargeHistoryLimitError();
        }
        throw err;
      });
      for (const session of res.data ?? []) {
        const record = mapBmwChargingSession(session, opts?.includeLocation !== false);
        if (record) records.push(record);
      }
      nextToken = res.next_token || undefined;
      if (!nextToken) return records;
    }
    // An incomplete list must not pass for the whole period
    throw new Error('BMW returned more charging history than expected');
  }
}
