import { freeVehicleName } from './vehicle-names.js';
import {
  decryptAesGcm,
  encryptAesGcm,
  type ProviderCredential,
  type StorageAdapter,
  type Vehicle,
} from '@opentelematics/core';
import {
  DEFAULT_VOLVO_SCOPES,
  VolvoConnectedProvider,
  refreshVolvoToken,
} from '@opentelematics/provider-volvo';

export interface StoredVolvoCredentialPayload {
  clientId: string;
  clientSecret?: string;
  vccApiKey: string;
  accessToken: string;
  refreshToken?: string | null;
  scope?: string;
}

const REFRESH_BUFFER_MS = 5 * 60 * 1000;

/**
 * Loads and decrypts the primary `volvo-connected` credential from storage, if present.
 */
export async function loadVolvoCredentialPayload(
  storage: StorageAdapter,
  encryptionKey: string,
): Promise<{ credential: ProviderCredential; payload: StoredVolvoCredentialPayload } | null> {
  const creds = await storage.listProviderCredentials('volvo-connected');
  const credential = creds.find((c) => c.id === 'volvo-connected-primary') ?? creds[0];
  if (!credential) {
    return null;
  }

  const rawJson = await decryptAesGcm(credential.encryptedData, encryptionKey);
  const payload = JSON.parse(rawJson) as StoredVolvoCredentialPayload;
  if (!payload.accessToken || !payload.vccApiKey) {
    return null;
  }

  return { credential, payload };
}

/**
 * Returns a lazy single-flight async access-token resolver for Volvo ID OAuth tokens.
 */
export function createLazyVolvoAccessTokenResolver(
  storage: StorageAdapter,
  encryptionKey: string,
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
  nowFn: () => number = () => Date.now(),
): () => Promise<string> {
  // [H-1] Single-flight lock covers the entire load + expiry check + refresh cycle synchronously
  let inFlight: Promise<string> | null = null;

  const resolveOrRefresh = async (): Promise<string> => {
    const loaded = await loadVolvoCredentialPayload(storage, encryptionKey);
    if (!loaded) {
      throw new Error('Volvo Connected Vehicle API credentials are not configured');
    }

    const { credential, payload } = loaded;
    const now = nowFn();
    const needsRefresh =
      credential.expiresAt != null && credential.expiresAt <= now + REFRESH_BUFFER_MS;

    if (!needsRefresh || !payload.refreshToken || !payload.clientId) {
      return payload.accessToken;
    }

    const refreshed = await refreshVolvoToken(
      {
        clientId: payload.clientId,
        clientSecret: payload.clientSecret,
        refreshToken: payload.refreshToken,
      },
      fetchImpl,
    );

    const nextAccessToken = refreshed.access_token;
    const nextRefreshToken = refreshed.refresh_token ?? payload.refreshToken;
    const updatedPayload: StoredVolvoCredentialPayload = {
      ...payload,
      accessToken: nextAccessToken,
      refreshToken: nextRefreshToken,
      scope: refreshed.scope ?? payload.scope,
    };

    const encryptedData = await encryptAesGcm(JSON.stringify(updatedPayload), encryptionKey);
    const expiresAt = nowFn() + (refreshed.expires_in ?? 3_600) * 1000;

    await storage.upsertProviderCredential({
      ...credential,
      encryptedData,
      expiresAt,
      updatedAt: nowFn(),
    });

    return nextAccessToken;
  };

  return () => {
    if (!inFlight) {
      inFlight = resolveOrRefresh().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  };
}

/**
 * Loads the stored Volvo Connected Vehicle API credential and returns a strictly
 * read-only `VolvoConnectedProvider` backed by a lazy single-flight token resolver.
 */
export async function loadVolvoProviderFromStorage(
  storage: StorageAdapter,
  encryptionKey: string,
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
  nowFn: () => number = () => Date.now(),
): Promise<VolvoConnectedProvider | null> {
  const loaded = await loadVolvoCredentialPayload(storage, encryptionKey);
  if (!loaded) {
    return null;
  }

  const { payload } = loaded;
  const scopes = payload.scope
    ? payload.scope
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [...DEFAULT_VOLVO_SCOPES];

  const accessTokenResolver = createLazyVolvoAccessTokenResolver(
    storage,
    encryptionKey,
    fetchImpl,
    nowFn,
  );

  return new VolvoConnectedProvider({
    vccApiKey: payload.vccApiKey,
    accessToken: accessTokenResolver,
    scopes,
    fetch: fetchImpl,
    now: nowFn,
  });
}

/**
 * Fetches vehicles from Volvo Connected Vehicle API (`listVehicles`) and upserts them into storage,
 * preserving user-customized displayName/model/color.
 */
export async function syncVolvoVehicles(
  storage: StorageAdapter,
  provider: VolvoConnectedProvider,
  nowFn: () => number = () => Date.now(),
): Promise<Vehicle[]> {
  const infos = await provider.listVehicles();
  const now = nowFn();
  const synced: Vehicle[] = [];

  for (const info of infos) {
    const vehicleId = `volvo-${info.externalId}`;
    const existing = await storage.getVehicle(vehicleId);
    const capabilities = provider.capabilities({
      id: vehicleId,
      providerId: provider.id,
      externalId: info.externalId,
      vin: info.vin ?? null,
    });

    const vehicle: Vehicle = {
      id: vehicleId,
      providerId: provider.id,
      externalId: info.externalId,
      vin: info.vin ?? existing?.vin ?? null,
      displayName:
        existing?.displayName ||
        (await freeVehicleName(storage, info.displayName || 'Volvo Vehicle')),
      make: info.make || existing?.make || 'Volvo',
      model: existing?.model ?? info.model ?? null,
      year: info.year ?? existing?.year ?? null,
      trim: info.trim ?? existing?.trim ?? null,
      color: existing?.color ?? info.color ?? null,
      capabilities,
      onlineState: info.onlineState,
      state:
        info.onlineState === 'asleep' || info.onlineState === 'offline'
          ? info.onlineState
          : existing?.state && existing.state !== 'asleep' && existing.state !== 'offline'
            ? existing.state
            : 'parked',
      odometerKm: existing?.odometerKm ?? null,
      nominalBatteryCapacityKwh:
        typeof info.extensions?.batteryCapacityKwh === 'number'
          ? info.extensions.batteryCapacityKwh
          : existing?.nominalBatteryCapacityKwh ?? null,
      lastSeenAt: info.onlineState === 'online' ? now : existing?.lastSeenAt ?? null,
      pollingProfile: existing?.pollingProfile ?? 'frugal',
      pollingEnabled: existing?.pollingEnabled ?? true,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      extensions: info.extensions ?? existing?.extensions,
    };

    await storage.upsertVehicle(vehicle);
    synced.push(vehicle);
  }

  return synced;
}
