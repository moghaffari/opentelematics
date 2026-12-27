import {
  decryptAesGcm,
  encryptAesGcm,
  type ProviderCredential,
  type StorageAdapter,
  type Vehicle,
} from '@opentelematics/core';
import {
  HYUNDAI_BRANDS,
  HYUNDAI_BRAND_NAMES,
  HyundaiApiError,
  HyundaiDataProvider,
  hyundaiProviderId,
  requestHyundaiToken,
  type HyundaiBrand,
  type HyundaiKey,
} from '@opentelematics/provider-hyundai';
import { freeVehicleName } from './vehicle-names.js';

/**
 * The maker does not say how long a token lasts, so it is replaced after this time, or as soon as
 * it is refused.
 */
const TOKEN_REUSE_MS = 50 * 60_000;
/** A refused key is tried again after this time, in case the refusal was temporary. */
const REJECTED_KEY_RETRY_MS = 3 * 60 * 60_000;
/** Unknown key, wrong or malformed input, or not allowed. */
const KEY_REFUSED = new Set(['40404', '404', '40001', '4002', '40003', '40004', '4011', '401', '403']);

type Fetch = typeof fetch;
const defaultFetch: Fetch = (input, init) => globalThis.fetch(input, init);

interface StoredPayload {
  clientId: string;
  clientSecret: string;
  accessToken: string;
  /** The maker refused the key, so the owner has to enter a new one. */
  keyRejected?: boolean;
}

interface LoadedCredential {
  credential: ProviderCredential;
  payload: StoredPayload;
}

export class HyundaiKeyRejectedError extends Error {
  constructor(brand: HyundaiBrand) {
    super(
      `The ${HYUNDAI_BRAND_NAMES[brand]} key no longer works: enter a new one on the Hyundai & Kia Setup page`,
    );
    this.name = 'HyundaiKeyRejectedError';
  }
}

/** True when the maker refused the key itself; an outage or an unknown error says nothing about it. */
export const isKeyRefusal = (err: unknown): boolean =>
  err instanceof HyundaiApiError &&
  err.status < 500 &&
  err.status !== 429 &&
  KEY_REFUSED.has(err.code ?? '');

export async function loadHyundaiCredential(
  storage: StorageAdapter,
  encryptionKey: string,
  brand: HyundaiBrand,
): Promise<LoadedCredential | null> {
  const [credential] = await storage.listProviderCredentials(hyundaiProviderId(brand));
  if (!credential) return null;
  const payload = JSON.parse(
    await decryptAesGcm(credential.encryptedData, encryptionKey),
  ) as StoredPayload;
  return { credential, payload };
}

async function saveCredential(
  storage: StorageAdapter,
  encryptionKey: string,
  brand: HyundaiBrand,
  payload: StoredPayload,
  now: number,
  createdAt = now,
): Promise<void> {
  const providerId = hyundaiProviderId(brand);
  await storage.upsertProviderCredential({
    id: `${providerId}-primary`,
    providerId,
    label: `${HYUNDAI_BRAND_NAMES[brand]} Vehicle Data API`,
    encryptedData: await encryptAesGcm(JSON.stringify(payload), encryptionKey),
    region: 'eu',
    expiresAt: now + TOKEN_REUSE_MS,
    createdAt,
    updatedAt: now,
  });
}

/** Checks a new key with the maker, and stores it only when it works. */
export async function connectHyundai(
  storage: StorageAdapter,
  encryptionKey: string,
  key: HyundaiKey,
  fetchImpl: Fetch,
  now: number,
): Promise<void> {
  const accessToken = await requestHyundaiToken(key, fetchImpl);
  const { brand, clientId, clientSecret } = key;
  await saveCredential(storage, encryptionKey, brand, { clientId, clientSecret, accessToken }, now);
}

/** Returns a function giving a usable token; pass it the refused token to get another one. */
function createTokenResolver(
  storage: StorageAdapter,
  encryptionKey: string,
  brand: HyundaiBrand,
  fetchImpl: Fetch,
  nowFn: () => number,
): (refusedToken?: string) => Promise<string> {
  const load = async () => {
    const loaded = await loadHyundaiCredential(storage, encryptionKey, brand);
    if (!loaded) throw new Error(`${HYUNDAI_BRAND_NAMES[brand]} is not connected`);
    const { credential, payload } = loaded;
    if (payload.keyRejected && nowFn() - credential.updatedAt < REJECTED_KEY_RETRY_MS) {
      throw new HyundaiKeyRejectedError(brand);
    }
    return loaded;
  };
  const isUsable = ({ credential, payload }: LoadedCredential, refusedToken?: string) =>
    payload.accessToken !== '' &&
    payload.accessToken !== refusedToken &&
    (credential.expiresAt ?? 0) > nowFn();

  const renew = async (refusedToken?: string): Promise<string> => {
    const loaded = await load();
    // Another request may have renewed it meanwhile
    if (isUsable(loaded, refusedToken)) return loaded.payload.accessToken;
    const { credential, payload } = loaded;
    const { clientId, clientSecret } = payload;
    const save = async (changes: Partial<StoredPayload>) => {
      // The owner may have entered a new key, or another server renewed the token; keep those
      const latest = (await loadHyundaiCredential(storage, encryptionKey, brand))?.payload;
      if (latest?.clientId !== clientId || latest.clientSecret !== clientSecret) return;
      if (changes.keyRejected && latest.accessToken !== payload.accessToken) return;
      await saveCredential(
        storage, encryptionKey, brand, { ...payload, ...changes }, nowFn(), credential.createdAt,
      );
    };
    try {
      const accessToken = await requestHyundaiToken({ brand, clientId, clientSecret }, fetchImpl);
      await save({ accessToken, keyRejected: false });
      return accessToken;
    } catch (err) {
      if (!isKeyRefusal(err)) throw err;
      await save({ accessToken: '', keyRejected: true });
      throw new HyundaiKeyRejectedError(brand);
    }
  };

  let renewing: Promise<string> | null = null;
  return async (refusedToken) => {
    const loaded = await load();
    if (isUsable(loaded, refusedToken)) return loaded.payload.accessToken;
    return (renewing ??= renew(refusedToken).finally(() => {
      renewing = null;
    }));
  };
}

export async function loadHyundaiProviderFromStorage(
  storage: StorageAdapter,
  encryptionKey: string,
  brand: HyundaiBrand,
  fetchImpl: Fetch = defaultFetch,
  nowFn: () => number = Date.now,
): Promise<HyundaiDataProvider | null> {
  if ((await storage.listProviderCredentials(hyundaiProviderId(brand))).length === 0) return null;
  return new HyundaiDataProvider({
    brand,
    accessToken: createTokenResolver(storage, encryptionKey, brand, fetchImpl, nowFn),
    fetch: fetchImpl,
    now: nowFn,
  });
}

/** One provider for each brand the owner has connected. */
export async function loadHyundaiProvidersFromStorage(
  storage: StorageAdapter,
  encryptionKey: string,
  fetchImpl: Fetch = defaultFetch,
  nowFn: () => number = Date.now,
): Promise<HyundaiDataProvider[]> {
  const providers = await Promise.all(
    HYUNDAI_BRANDS.map((brand) =>
      loadHyundaiProviderFromStorage(storage, encryptionKey, brand, fetchImpl, nowFn),
    ),
  );
  return providers.filter((p): p is HyundaiDataProvider => p !== null);
}

/** Adds the cars covered by the key, keeping what the owner changed. */
export async function syncHyundaiVehicles(
  storage: StorageAdapter,
  provider: HyundaiDataProvider,
  brand: HyundaiBrand,
  now: number,
): Promise<number> {
  const infos = await provider.listVehicles();
  for (const info of infos) {
    const id = `${brand}-${info.externalId}`;
    const existing = await storage.getVehicle(id);
    const withoutPlug = ['GN', 'HV', 'FV'].includes(String(info.extensions?.propulsionType));
    const vehicle: Vehicle = {
      id,
      providerId: provider.id,
      externalId: info.externalId,
      vin: info.vin ?? null,
      displayName: existing?.displayName || (await freeVehicleName(storage, info.displayName)),
      make: info.make,
      model: existing?.model ?? info.model ?? null,
      year: existing?.year ?? null,
      trim: existing?.trim ?? null,
      color: existing?.color ?? null,
      capabilities: provider
        .capabilities({ id, providerId: provider.id, externalId: info.externalId })
        .filter((c) => !withoutPlug || (c !== 'battery' && c !== 'charging')),
      onlineState: 'online',
      state: existing?.state ?? 'parked',
      odometerKm: existing?.odometerKm ?? null,
      nominalBatteryCapacityKwh: existing?.nominalBatteryCapacityKwh ?? null,
      lastSeenAt: existing?.lastSeenAt ?? null,
      pollingProfile: existing?.pollingProfile ?? 'frugal',
      pollingEnabled: existing?.pollingEnabled ?? true,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      extensions: info.extensions ?? existing?.extensions,
    };
    await storage.upsertVehicle(vehicle);
  }
  return infos.length;
}
