import {
  ChargeHistoryLimitError,
  redactVins,
  type ChargeRecord,
  type ChargeSession,
  type Geofence,
  type Tariff,
  type Vehicle,
} from '@opentelematics/core';
import { priceCharge } from './charge-cost.js';
import type { ServerDeps } from './types.js';

const DAY_MS = 24 * 60 * 60_000;
/** How far back a newly connected car's charges are read, unless the maker allows less. */
const HISTORY_MS = 365 * DAY_MS;
/** Past charges are read in periods of this length, newest first. */
const PERIOD_MS = 30 * DAY_MS;
/** The daily import looks back this far again, because makers can add a charge late. */
const OVERLAP_MS = 7 * DAY_MS;
/** Approximate sessions can begin before the charge itself, and a car can stay plugged in for days. */
const MATCH_MARGIN_MS = 2 * DAY_MS;
/** Shared by all cars of a maker, to stay inside the requests kept in reserve. */
const MAX_IMPORTS_PER_DAY = 4;
/** Between two imports of the same car. */
const MIN_INTERVAL_MS = 60_000;
/** Keeps one run within the database limits of Cloudflare's free plan. */
const MAX_CHANGES_PER_RUN = 15;
/** Above what a home charger delivers; the same limit the live detection uses. */
const DC_POWER_KW = 25;

interface ImportState {
  recentAt: number;
  /** Everything after this has been read; `null` when the past is done. */
  pastFrom: number | null;
  pastUntil: number;
  lastRunAt?: number | null;
  lastFound?: number | null;
  lastError?: string | null;
}

const stateKey = (vehicleId: string) => `charge_history.${vehicleId}`;

async function loadState(deps: ServerDeps, vehicleId: string, now: number): Promise<ImportState> {
  const setting = await deps.storage.getSetting(stateKey(vehicleId));
  if (setting) {
    try {
      const state = JSON.parse(setting.valueJson) as ImportState;
      if (Number.isFinite(state.recentAt) && Number.isFinite(state.pastUntil)) return state;
    } catch {
      // Start again: known charges are recognised, so nothing is added twice
    }
  }
  return { recentAt: now, pastFrom: now, pastUntil: now - HISTORY_MS };
}

const overlapMs = (a: { startedAt: number; endedAt: number }, b: ChargeSession) =>
  Math.min(a.endedAt, b.endedAt ?? b.startedAt) - Math.max(a.startedAt, b.startedAt);

const hasOwnerData = (c: ChargeSession) =>
  c.tag !== 'untagged' ||
  Boolean(c.invoiceNumber || c.receiptFilename || c.solarSharePct != null) ||
  Boolean(c.notes && !c.notes.startsWith('Reconstructed from battery readings:'));

const round = (value: number, digits: number) => Number(value.toFixed(digits));

function toSession(
  record: ChargeRecord,
  vehicle: Vehicle,
  existing: ChargeSession | null,
  now: number,
): ChargeSession | null {
  const grid = record.gridEnergyKwh && record.gridEnergyKwh > 0 ? record.gridEnergyKwh : null;
  const gain =
    record.startSoc !== null && record.endSoc !== null
      ? Math.max(0, record.endSoc - record.startSoc)
      : null;
  const capacity = vehicle.nominalBatteryCapacityKwh;
  const estimate = gain !== null && capacity ? (gain / 100) * capacity : null;
  // The battery cannot receive more than the grid delivered
  const added = Math.min(estimate ?? grid ?? 0, grid ?? Infinity);
  if (!grid && added <= 0) return null;

  const averageKw = ((grid ?? added) * 3600) / record.chargingSec;
  const peakKw = Math.max(averageKw, ...record.blocks.map((b) => b.powerKw));
  return {
    id: existing?.id ?? crypto.randomUUID(),
    vehicleId: vehicle.id,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    status: 'completed',
    latitude: record.latitude ?? existing?.latitude ?? null,
    longitude: record.longitude ?? existing?.longitude ?? null,
    address: record.address ?? existing?.address ?? null,
    geofenceId: existing?.geofenceId ?? null,
    startSoc: record.startSoc ?? existing?.startSoc ?? null,
    endSoc: record.endSoc ?? existing?.endSoc ?? null,
    energyAddedKwh: round(added, 3),
    energyUsedKwh: grid,
    maxPowerKw: round(peakKw, 2),
    avgPowerKw: round(averageKw, 2),
    chargerType: peakKw >= DC_POWER_KW ? 'dc' : 'ac',
    durationSec: Math.round(record.chargingSec),
    cost: null,
    currency: null,
    tariffName: null,
    tag: existing?.tag ?? 'untagged',
    notes: null,
    reconstructed: false,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

/** Keeps a cost the owner typed in; one that came from a tariff is worked out again. */
function withCost(
  session: ChargeSession,
  record: ChargeRecord,
  existing: ChargeSession | null,
  geofences: Geofence[],
  tariffs: Tariff[],
): ChargeSession {
  const priced = priceCharge(session, geofences, tariffs, {
    energyKwh: session.energyUsedKwh ?? session.energyAddedKwh,
    blocks: record.blocks,
  });
  if (existing?.cost == null) return priced;
  const automatic = priceCharge({ ...existing, cost: null }, geofences, tariffs);
  if (automatic.cost === existing.cost && automatic.currency === existing.currency) return priced;
  return {
    ...priced,
    cost: existing.cost,
    currency: existing.currency,
    tariffName: existing.tariffName,
  };
}

/**
 * Stores the maker's records, newest first. A record takes the place of the approximate session of
 * the same charge. `stoppedAt` is the start of the first record left over when there were too many for one run.
 */
async function storeRecords(
  deps: ServerDeps,
  vehicle: Vehicle,
  records: ChargeRecord[],
  period: { from: number; to: number },
  now: number,
): Promise<{ stoppedAt: number | null; stored: number }> {
  if (records.length === 0) return { stoppedAt: null, stored: 0 };
  const { storage } = deps;
  const newestFirst = [...records].sort((a, b) => b.startedAt - a.startedAt);
  const lastEnd = Math.max(...records.map((r) => r.endedAt));
  const [stored, geofences, tariffs] = await Promise.all([
    storage.listChargeSessions(vehicle.id, {
      from: period.from - MATCH_MARGIN_MS,
      to: Math.max(period.to, lastEnd),
    }),
    storage.listGeofences(),
    storage.listTariffs(),
  ]);
  const finished = stored.filter((c) => c.status === 'completed');
  const exact = finished.filter((c) => !c.reconstructed);

  // Each approximate session belongs to the record it shares the most time with
  const matches = new Map<ChargeRecord, ChargeSession[]>();
  for (const session of finished.filter((c) => c.reconstructed)) {
    let best: ChargeRecord | null = null;
    for (const record of newestFirst) {
      const shared = overlapMs(record, session);
      if (shared > 0 && (!best || shared > overlapMs(best, session))) best = record;
    }
    if (best) matches.set(best, [...(matches.get(best) ?? []), session]);
  }

  let changes = 0;
  let written = 0;
  for (const record of newestFirst) {
    const approximate = (matches.get(record) ?? []).sort(
      (a, b) =>
        Number(hasOwnerData(b)) - Number(hasOwnerData(a)) ||
        overlapMs(record, b) - overlapMs(record, a),
    );
    // Also true for a charge imported from another app
    const known = exact.some((c) => overlapMs(record, c) > 0);
    if (known && approximate.length === 0) continue;
    if (changes >= MAX_CHANGES_PER_RUN) return { stoppedAt: record.startedAt, stored: written };

    if (!known) {
      const existing = approximate.shift() ?? null;
      const session = toSession(record, vehicle, existing, now);
      if (!session) continue;
      const complete = withCost(session, record, existing, geofences, tariffs);
      if (existing) await storage.correctChargeSession(complete);
      else await storage.upsertChargeSession(complete);
      changes += 1;
      written += 1;
    }
    // The rest describe the same charge; anything the owner added to one is kept
    for (const duplicate of approximate.filter((c) => !hasOwnerData(c))) {
      await storage.deleteChargeSession(duplicate.id);
      changes += 1;
    }
  }
  return { stoppedAt: null, stored: written };
}

export type ChargeImportResult =
  | { status: 'done'; found: number; stored: number }
  | { status: 'nothing_due' }
  /** `running`: another import of this car has just started. */
  | { status: 'limited' | 'running'; retryAt: number }
  | { status: 'failed'; message: string };

/**
 * Reads the next part of the maker's own charging records: new ones once a day, and past ones in
 * steps after connecting. With `onRequest`, new ones are read even before a day is over.
 * Never throws, because the car's regular updates must go on without it.
 */
export async function importChargeHistory(
  deps: ServerDeps,
  vehicle: Vehicle,
  { includeLocation, onRequest = false }: { includeLocation: boolean; onRequest?: boolean },
): Promise<ChargeImportResult> {
  const provider = deps.providers.get(vehicle.providerId);
  if (!provider?.getChargeHistory) return { status: 'nothing_due' };
  const now = deps.now ? deps.now() : Date.now();
  let state: ImportState | null = null;
  try {
    state = await loadState(deps, vehicle.id, now);
    // After a long break there is too much for one request, so it is read in steps as well
    if (now - state.recentAt + OVERLAP_MS > PERIOD_MS) {
      if (state.pastFrom === null) state.pastUntil = state.recentAt - OVERLAP_MS;
      state.pastFrom = now;
      state.recentAt = now;
    }
    const oldest = Math.max(
      state.pastUntil,
      now - (provider.chargeHistoryMaxAgeMs ?? HISTORY_MS),
    );
    if (state.pastFrom !== null && state.pastFrom <= oldest) {
      state.pastUntil = state.pastFrom;
      state.pastFrom = null;
      await deps.storage.setSetting(stateKey(vehicle.id), JSON.stringify(state), now);
    }
    const recentDue = now - state.recentAt >= DAY_MS || (onRequest && state.pastFrom === null);
    if (!recentDue && state.pastFrom === null) return { status: 'nothing_due' };

    // The owner's request and the regular update could otherwise store the same charge twice
    const turn = await deps.storage.consumeRateLimit(
      `charge_history_turn:${vehicle.id}`,
      1,
      MIN_INTERVAL_MS,
      now,
    );
    if (!turn.allowed) return { status: 'running', retryAt: now + turn.retryAfterSec * 1000 };
    const slot = await deps.storage.consumeRateLimit(
      `charge_history:${vehicle.providerId}`,
      MAX_IMPORTS_PER_DAY,
      DAY_MS,
      now,
    );
    if (!slot.allowed) return { status: 'limited', retryAt: now + slot.retryAfterSec * 1000 };

    const period = recentDue
      ? { from: state.recentAt - OVERLAP_MS, to: now }
      : { from: Math.max(oldest, state.pastFrom! - PERIOD_MS), to: state.pastFrom! };
    let records: ChargeRecord[];
    try {
      records = await provider.getChargeHistory(vehicle, period, { includeLocation });
    } catch (err) {
      if (recentDue || !(err instanceof ChargeHistoryLimitError)) throw err;
      // Everything the maker still has was read before
      Object.assign(state, {
        pastUntil: state.pastFrom,
        pastFrom: null,
        lastRunAt: now,
        lastFound: 0,
        lastError: null,
      });
      await deps.storage.setSetting(stateKey(vehicle.id), JSON.stringify(state), now);
      return { status: 'done', found: 0, stored: 0 };
    }
    const { stoppedAt, stored } = await storeRecords(deps, vehicle, records, period, now);

    if (recentDue) {
      if (stoppedAt === null) state.recentAt = now;
    } else {
      // One second later, so the record that did not fit is read again
      const reached = stoppedAt === null ? period.from : stoppedAt + 1000;
      const complete = reached <= oldest;
      state.pastFrom = complete ? null : reached;
      if (complete) state.pastUntil = reached;
    }
    Object.assign(state, { lastRunAt: now, lastFound: records.length, lastError: null });
    await deps.storage.setSetting(stateKey(vehicle.id), JSON.stringify(state), now);
    return { status: 'done', found: records.length, stored };
  } catch (err) {
    const message = redactVins(err instanceof Error ? err.message : 'unknown error');
    console.warn('[opentelematics] Charging history could not be read:', message);
    if (state) {
      // Read again: progress must not be saved for a run that did not finish
      const saved = await loadState(deps, vehicle.id, now).catch(() => null);
      if (saved) {
        await deps.storage
          .setSetting(
            stateKey(vehicle.id),
            JSON.stringify({ ...saved, lastRunAt: now, lastError: message }),
            now,
          )
          .catch(() => {});
      }
    }
    return { status: 'failed', message };
  }
}

export interface ChargeImportProgress {
  vehicleId: string;
  name: string;
  /** Charges after this have been read; `null` before the first import. */
  importedBackTo: number | null;
  /** Everything the maker still had when the car was connected has been read. */
  complete: boolean;
  lastRunAt: number | null;
  /** How many charges the maker returned in the last import that worked. */
  lastFound: number | null;
  lastError: string | null;
}

export async function getChargeImportProgress(
  deps: ServerDeps,
  vehicle: Vehicle,
): Promise<ChargeImportProgress> {
  const state = await loadState(deps, vehicle.id, deps.now ? deps.now() : Date.now());
  const started = state.pastFrom === null || state.pastFrom < state.pastUntil + HISTORY_MS;
  return {
    vehicleId: vehicle.id,
    name: vehicle.displayName,
    importedBackTo: started ? (state.pastFrom ?? state.pastUntil) : null,
    complete: state.pastFrom === null,
    lastRunAt: state.lastRunAt ?? null,
    lastFound: state.lastFound ?? null,
    lastError: state.lastError ?? null,
  };
}
