import {
  decryptAesGcm,
  encryptAesGcm,
  type ProviderCredential,
  type StorageAdapter,
  type Vehicle,
} from '@opentelematics/core';
import {
  BMW_DAILY_REQUEST_LIMIT,
  BMW_REFRESH_TOKEN_LIFETIME_MS,
  BmwCarDataProvider,
  BmwOAuthError,
  ensureBmwContainer,
  refreshBmwToken,
  type BmwClientOptions,
  type BmwTokenResponse,
} from '@opentelematics/provider-bmw';
import { freeVehicleName } from './vehicle-names.js';

const PROVIDER_ID = 'bmw-cardata';
const CREDENTIAL_ID = 'bmw-cardata-primary';
const DAY_MS = 24 * 60 * 60_000;
const REFRESH_BUFFER_MS = 5 * 60_000;
/** Longer than a refresh can take, so a crashed one does not block the next for long. */
const REFRESH_LOCK_MS = 30_000;
/** OAuth errors that mean the stored sign-in will never work again. */
const SIGN_IN_ENDED = new Set([
  'invalid_grant',
  'invalid_token',
  'expired_token',
  'invalid_client',
  'unauthorized_client',
]);

type Fetch = typeof fetch;
const defaultFetch: Fetch = (input, init) => globalThis.fetch(input, init);

export interface StoredBmwPayload {
  clientId: string;
  accessToken: string;
  refreshToken: string;
  /** When the tokens were issued; the refresh token lasts two weeks from here. */
  issuedAt: number;
  containerId: string | null;
  /** BMW refused to renew, so the owner has to sign in again. */
  signInEnded?: boolean;
}

export interface LoadedBmwCredential {
  credential: ProviderCredential;
  payload: StoredBmwPayload;
}

export class BmwSignInExpiredError extends Error {
  constructor() {
    super('The BMW sign-in has ended: sign in again on the BMW Setup page');
    this.name = 'BmwSignInExpiredError';
  }
}

export class BmwLimitError extends Error {
  constructor() {
    super(
      `BMW's limit of ${BMW_DAILY_REQUEST_LIMIT} requests a day is used up. It resets at 00:00 UTC.`,
    );
    this.name = 'BmwLimitError';
  }
}

export async function loadBmwCredential(
  storage: StorageAdapter,
  encryptionKey: string,
): Promise<LoadedBmwCredential | null> {
  const credential = (await storage.listProviderCredentials(PROVIDER_ID)).find(
    (c) => c.id === CREDENTIAL_ID,
  );
  if (!credential) return null;
  const payload = JSON.parse(
    await decryptAesGcm(credential.encryptedData, encryptionKey),
  ) as StoredBmwPayload;
  return { credential, payload };
}

async function saveBmwCredential(
  storage: StorageAdapter,
  encryptionKey: string,
  payload: StoredBmwPayload,
  expiresAt: number | null,
  now: number,
  createdAt = now,
): Promise<void> {
  await storage.upsertProviderCredential({
    id: CREDENTIAL_ID,
    providerId: PROVIDER_ID,
    label: 'BMW CarData',
    encryptedData: await encryptAesGcm(JSON.stringify(payload), encryptionKey),
    region: 'eu',
    expiresAt,
    createdAt,
    updatedAt: now,
  });
}

const expiryOf = (tokens: BmwTokenResponse, now: number) => now + (tokens.expires_in ?? 3600) * 1000;

/** Stores the tokens of a new sign-in. */
export async function storeBmwSignIn(
  storage: StorageAdapter,
  encryptionKey: string,
  clientId: string,
  tokens: BmwTokenResponse,
  now: number,
): Promise<void> {
  await saveBmwCredential(
    storage,
    encryptionKey,
    {
      clientId,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      issuedAt: now,
      containerId: null,
    },
    expiryOf(tokens, now),
    now,
  );
}

/** When the owner must have signed in again, unless a renewal happens first. */
export const bmwSignInDeadline = (payload: StoredBmwPayload) =>
  payload.issuedAt + BMW_REFRESH_TOKEN_LIFETIME_MS;

export const isBmwSignInExpired = (payload: StoredBmwPayload, now: number) =>
  payload.signInEnded === true || now >= bmwSignInDeadline(payload);

/**
 * Returns a function giving a valid access token. Every renewal replaces the refresh token, so two
 * at once would end the sign-in: a lock in the database lets only one process renew.
 */
export function createBmwAccessTokenResolver(
  storage: StorageAdapter,
  encryptionKey: string,
  fetchImpl: Fetch = defaultFetch,
  nowFn: () => number = Date.now,
): () => Promise<string> {
  const load = async () => {
    const loaded = await loadBmwCredential(storage, encryptionKey);
    if (!loaded) throw new Error('BMW CarData is not connected');
    if (isBmwSignInExpired(loaded.payload, nowFn())) throw new BmwSignInExpiredError();
    return loaded;
  };
  const isFresh = ({ credential }: LoadedBmwCredential, bufferMs: number) =>
    (credential.expiresAt ?? 0) > nowFn() + bufferMs;

  const renew = async ({ credential, payload }: LoadedBmwCredential): Promise<string> => {
    let tokens: BmwTokenResponse;
    try {
      tokens = await refreshBmwToken(
        { clientId: payload.clientId, refreshToken: payload.refreshToken },
        fetchImpl,
      );
    } catch (err) {
      if (!(err instanceof BmwOAuthError) || !SIGN_IN_ENDED.has(err.code)) throw err;
      // The owner may have signed in again meanwhile; that sign-in must not be marked as ended
      const latest = await load();
      if (latest.payload.refreshToken !== payload.refreshToken) return latest.payload.accessToken;
      await saveBmwCredential(
        storage,
        encryptionKey,
        { ...payload, signInEnded: true },
        credential.expiresAt ?? null,
        nowFn(),
        credential.createdAt,
      );
      throw new BmwSignInExpiredError();
    }
    const now = nowFn();
    await saveBmwCredential(
      storage,
      encryptionKey,
      {
        ...payload,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        issuedAt: now,
      },
      expiryOf(tokens, now),
      now,
      credential.createdAt,
    );
    return tokens.access_token;
  };

  const resolve = async (): Promise<string> => {
    const loaded = await load();
    if (isFresh(loaded, REFRESH_BUFFER_MS)) return loaded.payload.accessToken;

    const lock = await storage.consumeRateLimit('bmw:token_refresh', 1, REFRESH_LOCK_MS, nowFn());
    if (lock.allowed) {
      // Another process may have finished between the first read and the lock
      const latest = await load();
      return isFresh(latest, REFRESH_BUFFER_MS) ? latest.payload.accessToken : renew(latest);
    }
    if (isFresh(loaded, 0)) return loaded.payload.accessToken;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await new Promise((done) => setTimeout(done, 500));
      const latest = await load();
      if (isFresh(latest, 0)) return latest.payload.accessToken;
    }
    throw new Error('Another process is still renewing the BMW sign-in');
  };

  let inFlight: Promise<string> | null = null;
  return () =>
    (inFlight ??= resolve().finally(() => {
      inFlight = null;
    }));
}

function createBmwClient(
  storage: StorageAdapter,
  encryptionKey: string,
  fetchImpl: Fetch,
  nowFn: () => number,
): BmwClientOptions {
  return {
    accessToken: createBmwAccessTokenResolver(storage, encryptionKey, fetchImpl, nowFn),
    fetch: fetchImpl,
    // Counted here and not only by BMW, so the app can never go over
    beforeRequest: async () => {
      const now = nowFn();
      const untilMidnightUtc = DAY_MS - (now % DAY_MS);
      const slot = await storage.consumeRateLimit(
        `bmw:requests:${Math.floor(now / DAY_MS)}`,
        BMW_DAILY_REQUEST_LIMIT,
        untilMidnightUtc,
        now,
      );
      if (!slot.allowed) throw new BmwLimitError();
    },
  };
}

export async function loadBmwProviderFromStorage(
  storage: StorageAdapter,
  encryptionKey: string,
  fetchImpl: Fetch = defaultFetch,
  nowFn: () => number = Date.now,
): Promise<BmwCarDataProvider | null> {
  const loaded = await loadBmwCredential(storage, encryptionKey);
  if (!loaded) return null;
  return new BmwCarDataProvider({
    ...createBmwClient(storage, encryptionKey, fetchImpl, nowFn),
    containerId: loaded.payload.containerId,
    now: nowFn,
  });
}

/** Prepares the field list at BMW and adds the owner's cars. Uses about three requests plus one per car. */
export async function syncBmwVehicles(
  storage: StorageAdapter,
  encryptionKey: string,
  fetchImpl: Fetch = defaultFetch,
  nowFn: () => number = Date.now,
): Promise<{ provider: BmwCarDataProvider; vehicles: Vehicle[] }> {
  const client = createBmwClient(storage, encryptionKey, fetchImpl, nowFn);
  const containerId = await ensureBmwContainer(client);
  // Read again: the call above may have renewed the tokens
  const loaded = await loadBmwCredential(storage, encryptionKey);
  if (!loaded) throw new Error('BMW CarData is not connected');
  if (loaded.payload.containerId !== containerId) {
    await saveBmwCredential(
      storage,
      encryptionKey,
      { ...loaded.payload, containerId },
      loaded.credential.expiresAt ?? null,
      nowFn(),
      loaded.credential.createdAt,
    );
  }

  const provider = new BmwCarDataProvider({ ...client, containerId, now: nowFn });
  const vehicles: Vehicle[] = [];
  for (const info of await provider.listVehicles()) {
    const id = `bmw-${info.externalId}`;
    const existing = await storage.getVehicle(id);
    const now = nowFn();
    const capacity = info.extensions?.batteryCapacityKwh;
    const vehicle: Vehicle = {
      id,
      providerId: provider.id,
      externalId: info.externalId,
      vin: info.vin ?? null,
      displayName: existing?.displayName || (await freeVehicleName(storage, info.displayName)),
      make: info.make,
      model: existing?.model ?? info.model ?? null,
      year: info.year ?? existing?.year ?? null,
      trim: existing?.trim ?? null,
      color: existing?.color ?? info.color ?? null,
      capabilities: provider.capabilities({ id, providerId: provider.id, externalId: info.externalId }),
      onlineState: 'online',
      state:
        existing && existing.state !== 'asleep' && existing.state !== 'offline'
          ? existing.state
          : 'parked',
      odometerKm: existing?.odometerKm ?? null,
      nominalBatteryCapacityKwh:
        typeof capacity === 'number' ? capacity : (existing?.nominalBatteryCapacityKwh ?? null),
      lastSeenAt: existing?.lastSeenAt ?? null,
      pollingProfile: existing?.pollingProfile ?? 'frugal',
      pollingEnabled: existing?.pollingEnabled ?? true,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      extensions: info.extensions ?? existing?.extensions,
    };
    await storage.upsertVehicle(vehicle);
    vehicles.push(vehicle);
  }
  return { provider, vehicles };
}
