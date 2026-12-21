import { freeVehicleName } from './vehicle-names.js';
import {
  decryptAesGcm,
  encryptAesGcm,
  type ChargeSession,
  type ProviderCredential,
  type StorageAdapter,
  type Vehicle,
} from '@opentelematics/core';
import {
  DEFAULT_TESLA_SCOPES,
  TeslaFleetProvider,
  getTeslaCallCostUsd,
  refreshAccessToken,
  type TeslaChargingHistoryItem,
  type TeslaRegion,
} from '@opentelematics/provider-tesla';

export interface StoredTeslaCredentialPayload {
  clientId: string;
  clientSecret?: string;
  domain?: string;
  accessToken: string;
  refreshToken?: string | null;
  scope?: string;
  region: TeslaRegion;
}

const REFRESH_BUFFER_MS = 5 * 60 * 1000;

/**
 * Loads and decrypts the primary `tesla-fleet` credential from storage, if present.
 */
export async function loadTeslaCredentialPayload(
  storage: StorageAdapter,
  encryptionKey: string,
): Promise<{ credential: ProviderCredential; payload: StoredTeslaCredentialPayload } | null> {
  const creds = await storage.listProviderCredentials('tesla-fleet');
  const credential = creds.find((c) => c.id === 'tesla-fleet-primary') ?? creds[0];
  if (!credential) {
    return null;
  }

  const rawJson = await decryptAesGcm(credential.encryptedData, encryptionKey);
  const payload = JSON.parse(rawJson) as StoredTeslaCredentialPayload;
  if (!payload.accessToken) {
    return null;
  }

  return { credential, payload };
}

/**
 * Returns an async access-token resolver (`() => Promise<string>`) with a single-flight
 * in-memory `refreshPromise` lock ([NEW-1], [NEW-2]).
 *
 * - Never eagerly refreshes on provider load.
 * - Automatically refreshes expired or soon-to-expire (<5 min) 8h Tesla tokens on demand
 *   without restarting Node.js.
 * - Deduplicates concurrent refreshes so parallel polls never race on `refreshAccessToken`.
 */
export function createLazyTeslaAccessTokenResolver(
  storage: StorageAdapter,
  encryptionKey: string,
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
  nowFn: () => number = () => Date.now(),
): () => Promise<string> {
  // [H-1] Single-flight lock covers the entire load + expiry check + refresh cycle synchronously
  let inFlight: Promise<string> | null = null;

  const resolveOrRefresh = async (): Promise<string> => {
    const loaded = await loadTeslaCredentialPayload(storage, encryptionKey);
    if (!loaded) {
      throw new Error('Tesla Fleet API credentials are not configured');
    }

    const { credential, payload } = loaded;
    const now = nowFn();
    const needsRefresh =
      credential.expiresAt != null && credential.expiresAt <= now + REFRESH_BUFFER_MS;

    if (!needsRefresh || !payload.refreshToken || !payload.clientId) {
      return payload.accessToken;
    }

    const region: TeslaRegion =
      payload.region === 'eu' || payload.region === 'cn' ? payload.region : 'na';

    const refreshed = await refreshAccessToken(
      {
        clientId: payload.clientId,
        refreshToken: payload.refreshToken,
        region,
      },
      fetchImpl,
    );

    const nextAccessToken = refreshed.access_token;
    const nextRefreshToken = refreshed.refresh_token ?? payload.refreshToken;
    const updatedPayload: StoredTeslaCredentialPayload = {
      ...payload,
      accessToken: nextAccessToken,
      refreshToken: nextRefreshToken,
      scope: refreshed.scope ?? payload.scope,
      region,
    };

    const encryptedData = await encryptAesGcm(JSON.stringify(updatedPayload), encryptionKey);
    const expiresAt = nowFn() + (refreshed.expires_in ?? 28_800) * 1000;

    await storage.upsertProviderCredential({
      ...credential,
      encryptedData,
      region,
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
 * Loads the stored Tesla Fleet API credential metadata from storage and returns a
 * strictly read-only `TeslaFleetProvider` backed by a lazy single-flight token resolver
 * (no eager token refresh on load!). Returns `null` if not connected.
 */
export async function loadTeslaProviderFromStorage(
  storage: StorageAdapter,
  encryptionKey: string,
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
  nowFn: () => number = () => Date.now(),
): Promise<TeslaFleetProvider | null> {
  const loaded = await loadTeslaCredentialPayload(storage, encryptionKey);
  if (!loaded) {
    return null;
  }

  const { payload } = loaded;
  const region: TeslaRegion =
    payload.region === 'eu' || payload.region === 'cn' ? payload.region : 'na';
  const scopes = payload.scope
    ? payload.scope
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [...DEFAULT_TESLA_SCOPES];

  const accessTokenResolver = createLazyTeslaAccessTokenResolver(
    storage,
    encryptionKey,
    fetchImpl,
    nowFn,
  );

  return new TeslaFleetProvider({
    region,
    accessToken: accessTokenResolver,
    scopes,
    fetch: fetchImpl,
    now: nowFn,
  });
}

/**
 * Fetches vehicles from Tesla Fleet API (`listVehicles`) and upserts them into storage.
 */
export async function syncTeslaVehicles(
  storage: StorageAdapter,
  provider: TeslaFleetProvider,
  nowFn: () => number = () => Date.now(),
): Promise<Vehicle[]> {
  const infos = await provider.listVehicles();
  const now = nowFn();
  const synced: Vehicle[] = [];

  for (const info of infos) {
    const vehicleId = `tesla-${info.externalId}`;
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
        (await freeVehicleName(storage, info.displayName || 'Tesla Vehicle')),
      make: info.make || existing?.make || 'Tesla',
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
      nominalBatteryCapacityKwh: existing?.nominalBatteryCapacityKwh ?? null,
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

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, i + CHUNK);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function parseFeeSummary(item: TeslaChargingHistoryItem): {
  totalCost: number | null;
  currency: string | null;
  energyKwh: number;
} {
  const fees = Array.isArray(item.fees) ? item.fees : [];
  let totalCost = 0;
  let hasCost = false;
  let currency: string | null = null;
  let energyKwh = 0;

  for (const fee of fees) {
    // [M-2] Allow finite negative credits/adjustments and clamp final total to >= 0
    if (typeof fee.totalDue === 'number' && Number.isFinite(fee.totalDue)) {
      totalCost += fee.totalDue;
      hasCost = true;
    }
    if (!currency && typeof fee.currencyCode === 'string' && fee.currencyCode.trim()) {
      currency = fee.currencyCode.trim().toUpperCase().slice(0, 8);
    }
    const uom = fee.uom?.toLowerCase();
    const feeType = fee.feeType?.toUpperCase();
    const isChargingEnergyFee =
      (feeType === 'CHARGING' || !feeType) && (uom === 'kwh' || !uom);
    if (isChargingEnergyFee) {
      const base =
        typeof fee.usageBase === 'number' && Number.isFinite(fee.usageBase) && fee.usageBase > 0
          ? fee.usageBase
          : 0;
      const tierSum =
        (typeof fee.usageTier1 === 'number' && Number.isFinite(fee.usageTier1) && fee.usageTier1 > 0
          ? fee.usageTier1
          : 0) +
        (typeof fee.usageTier2 === 'number' && Number.isFinite(fee.usageTier2) && fee.usageTier2 > 0
          ? fee.usageTier2
          : 0) +
        (typeof fee.usageTier3 === 'number' && Number.isFinite(fee.usageTier3) && fee.usageTier3 > 0
          ? fee.usageTier3
          : 0) +
        (typeof fee.usageTier4 === 'number' && Number.isFinite(fee.usageTier4) && fee.usageTier4 > 0
          ? fee.usageTier4
          : 0);
      // Tesla often populates BOTH usageBase (total) and usageTier1 for single-tier sessions.
      // Never sum usageBase + tierSum together.
      const feeKwh = base > 0 ? base : tierSum;
      if (feeKwh > 0) {
        energyKwh += feeKwh;
      }
    }
  }

  return {
    totalCost: hasCost ? Number(Math.max(0, totalCost).toFixed(2)) : null,
    currency,
    energyKwh: Number(energyKwh.toFixed(2)),
  };
}

export interface TeslaReceiptSyncResult {
  totalHistoryItems: number;
  matchedSessions: number;
  createdSessions: number;
  receiptsAttached: number;
  hasMoreReceipts: boolean;
  skipped: number;
}

const MATCH_WINDOW_MS = 45 * 60 * 1000; // ±45 min window to match polled sessions
const MAX_PDFS_PER_SYNC = 15; // [M-1] Stay comfortably below Cloudflare Workers 50-subrequest limit
const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Syncs Tesla Supercharger billing history (`GET /api/1/dx/charging/history`) and
 * official PDF invoices (`GET /api/1/dx/charging/invoice/{id}`) into `charge_sessions`.
 *
 * Matches existing sessions by vehicle + timestamp proximity (or creates completed
 * Supercharger sessions for historical stops), updating cost, currency, invoiceNumber,
 * and attaching the verified PDF receipt.
 */
export async function syncTeslaSuperchargerReceipts(
  storage: StorageAdapter,
  provider: TeslaFleetProvider,
  opts: { vehicleId?: string; days?: number; nowFn?: () => number } = {},
): Promise<TeslaReceiptSyncResult> {
  const nowFn = opts.nowFn ?? (() => Date.now());
  const now = nowFn();
  const days = Math.min(365, Math.max(1, Math.floor(opts.days ?? 90)));
  const startTimeIso = new Date(now - days * 86_400_000).toISOString();

  const allVehicles = await storage.listVehicles();
  const targetVehicles = allVehicles.filter(
    (v) => v.providerId === provider.id && (!opts.vehicleId || v.id === opts.vehicleId),
  );
  const byVin = new Map<string, Vehicle>();
  for (const v of targetVehicles) {
    if (v.vin) byVin.set(v.vin.toUpperCase(), v);
  }

  const singleVin = opts.vehicleId ? targetVehicles[0]?.vin ?? undefined : undefined;
  const history = await provider.getChargingHistory({
    vin: singleVin,
    startTime: startTimeIso,
    pageNo: 1,
    pageSize: 50,
  });

  await storage.recordApiUsage({
    id: crypto.randomUUID(),
    providerId: provider.id,
    vehicleId: opts.vehicleId ?? null,
    callType: 'vehicle_data',
    count: 1,
    estimatedCostUsd: getTeslaCallCostUsd('vehicle_data'),
    timestamp: now,
  });

  // Pre-load existing charge sessions per vehicle to match against (covers full billing history)
  const sessionsByVehicle = new Map<string, ChargeSession[]>();
  for (const v of targetVehicles) {
    const existing = await storage.listChargeSessions(v.id, { limit: 500 });
    sessionsByVehicle.set(v.id, existing);
  }

  let matchedSessions = 0;
  let createdSessions = 0;
  let receiptsAttached = 0;
  let pdfDownloadsThisSync = 0;
  let hasMoreReceipts = false;
  let skipped = 0;

  for (const item of history) {
    const rawSessionId = item.sessionId != null ? String(item.sessionId).trim() : '';
    if (!SESSION_ID_RE.test(rawSessionId)) {
      skipped += 1;
      continue;
    }

    const vinKey = item.vin?.trim().toUpperCase();
    // [M-2] Never misattribute a session whose VIN explicitly disagrees with targetVehicles[0].vin
    const singleFallback =
      targetVehicles.length === 1 && (!vinKey || !targetVehicles[0]?.vin)
        ? targetVehicles[0]
        : undefined;
    const vehicle = (vinKey ? byVin.get(vinKey) : undefined) ?? singleFallback;
    if (!vehicle) {
      skipped += 1;
      continue;
    }

    const startedAt = Date.parse(item.chargeStartDateTime);
    const endedAt = Date.parse(item.chargeStopDateTime);
    if (!Number.isFinite(startedAt)) {
      skipped += 1;
      continue;
    }

    const { totalCost, currency, energyKwh } = parseFeeSummary(item);
    const sessionKeyId = `tesla-sc-${rawSessionId}`;
    const invoiceNumber = `TESLA-SC-${rawSessionId}`;
    const tariffName = item.siteLocationName
      ? `Tesla Supercharger — ${item.siteLocationName.slice(0, 80)}`
      : 'Tesla Supercharger';

    const existingList = sessionsByVehicle.get(vehicle.id) ?? [];
    // [M-2] Two-pass matching: exact ID/invoiceNumber first, then ±45 min proximity ONLY on non-conflicting sessions
    const matched =
      existingList.find((s) => s.id === sessionKeyId || s.invoiceNumber === invoiceNumber) ??
      existingList.find(
        (s) =>
          !s.id.startsWith('tesla-sc-') &&
          (!s.invoiceNumber || !s.invoiceNumber.startsWith('TESLA-SC-')) &&
          Math.abs(s.startedAt - startedAt) <= MATCH_WINDOW_MS,
      );

    // Download PDF invoice if available and not already attached (capped to MAX_PDFS_PER_SYNC per invocation)
    let receiptFilename: string | null | undefined;
    let receiptMimeType: string | null | undefined;
    let receiptData: string | null | undefined;

    const firstInvoice = Array.isArray(item.invoices)
      ? item.invoices.find((inv) => typeof inv.contentId === 'string' && inv.contentId.trim())
      : undefined;

    // [M-2] Check both receiptFilename and receiptMimeType so receipt_data with null filename is never wiped
    const alreadyHasReceipt = Boolean(matched?.receiptFilename || matched?.receiptMimeType);
    if (firstInvoice?.contentId && !alreadyHasReceipt) {
      if (pdfDownloadsThisSync >= MAX_PDFS_PER_SYNC) {
        hasMoreReceipts = true;
      } else {
        pdfDownloadsThisSync += 1;
        try {
          const pdf = await provider.getChargingInvoicePdf(
            firstInvoice.contentId.trim(),
            firstInvoice.fileName,
          );
          receiptFilename = pdf.filename;
          receiptMimeType = pdf.mimeType;
          receiptData = `data:application/pdf;base64,${uint8ToBase64(pdf.bytes)}`;
          receiptsAttached += 1;
          await storage.recordApiUsage({
            id: crypto.randomUUID(),
            providerId: provider.id,
            vehicleId: vehicle.id,
            callType: 'vehicle_data',
            count: 1,
            estimatedCostUsd: getTeslaCallCostUsd('vehicle_data'),
            timestamp: now,
          });
        } catch {
          // Non-fatal: still persist cost & invoiceNumber even if PDF download fails
        }
      }
    }

    const durationSec =
      Number.isFinite(endedAt) && endedAt > startedAt
        ? Math.round((endedAt - startedAt) / 1000)
        : 0;
    const avgPowerKw =
      durationSec > 0 && energyKwh > 0
        ? Number((energyKwh / (durationSec / 3600)).toFixed(1))
        : undefined;

    if (matched) {
      if (matched.id.startsWith('tesla-sc-')) {
        // Re-upsert billing-imported sessions so corrected energy/avgPower/cost stay in sync
        // while preserving user-edited tag, notes, solarSharePct, and existing receipt.
        const fullExisting = alreadyHasReceipt
          ? await storage.getChargeSessionById(matched.id)
          : null;
        await storage.upsertChargeSession({
          ...matched,
          endedAt: Number.isFinite(endedAt) ? endedAt : matched.endedAt,
          address: item.siteLocationName || matched.address || null,
          energyAddedKwh: energyKwh > 0 ? energyKwh : matched.energyAddedKwh,
          avgPowerKw: avgPowerKw ?? matched.avgPowerKw,
          durationSec: durationSec > 0 ? durationSec : matched.durationSec,
          cost: totalCost ?? matched.cost ?? null,
          currency: currency ?? matched.currency ?? null,
          tariffName: matched.tariffName || tariffName,
          invoiceNumber,
          receiptFilename: receiptFilename ?? fullExisting?.receiptFilename ?? matched.receiptFilename ?? null,
          receiptMimeType: receiptMimeType ?? fullExisting?.receiptMimeType ?? matched.receiptMimeType ?? null,
          receiptData: receiptData ?? fullExisting?.receiptData ?? null,
          updatedAt: now,
        });
      } else {
        await storage.updateChargeSession(matched.id, {
          cost: totalCost ?? matched.cost ?? null,
          currency: currency ?? matched.currency ?? null,
          tariffName: matched.tariffName || tariffName,
          invoiceNumber,
          ...(receiptData
            ? { receiptFilename, receiptMimeType, receiptData }
            : {}),
        });
      }
      matchedSessions += 1;
    } else {
      const newSession: ChargeSession = {
        id: sessionKeyId,
        vehicleId: vehicle.id,
        startedAt,
        endedAt: Number.isFinite(endedAt) ? endedAt : startedAt,
        status: 'completed',
        address: item.siteLocationName || null,
        energyAddedKwh: energyKwh,
        maxPowerKw: 0,
        avgPowerKw,
        chargerType: 'dc',
        durationSec,
        cost: totalCost,
        currency: currency ?? 'EUR',
        tariffName,
        tag: 'untagged',
        invoiceNumber,
        receiptFilename: receiptFilename ?? null,
        receiptMimeType: receiptMimeType ?? null,
        receiptData: receiptData ?? null,
        createdAt: now,
        updatedAt: now,
      };
      await storage.upsertChargeSession(newSession);
      existingList.push(newSession);
      createdSessions += 1;
    }
  }

  return {
    totalHistoryItems: history.length,
    matchedSessions,
    createdSessions,
    receiptsAttached,
    hasMoreReceipts,
    skipped,
  };
}
