import type { ChargeRecord, ChargeSession, Geofence, Tariff, Vehicle } from '@opentelematics/core';
import { priceCharge } from './charge-cost.js';
import type { ServerDeps } from './types.js';

const DAY_MS = 24 * 60 * 60_000;
/** How far back a newly connected car's charges are read. */
const HISTORY_MS = 365 * DAY_MS;
/** Past charges are read in periods of this length, newest first. */
const PERIOD_MS = 30 * DAY_MS;
/** The daily import looks back this far again, because makers can add a charge late. */
const OVERLAP_MS = 7 * DAY_MS;
/** Approximate sessions can begin before the charge itself, and a car can stay plugged in for days. */
const MATCH_MARGIN_MS = 2 * DAY_MS;
/** Shared by all cars of a maker, to stay inside the requests kept in reserve. */
const MAX_IMPORTS_PER_DAY = 4;
/** Keeps one run within the database limits of Cloudflare's free plan. */
const MAX_CHANGES_PER_RUN = 15;
/** Above what a home charger delivers; the same limit the live detection uses. */
const DC_POWER_KW = 25;

interface ImportState {
  recentAt: number;
  /** Everything after this has been read; `null` when the past is done. */
  pastFrom: number | null;
  pastUntil: number;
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
 * the same charge. Returns the start of the last record handled when there were too many for one run.
 */
async function storeRecords(
  deps: ServerDeps,
  vehicle: Vehicle,
  records: ChargeRecord[],
  period: { from: number; to: number },
  now: number,
): Promise<number | null> {
  if (records.length === 0) return null;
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
  for (const record of newestFirst) {
    const approximate = (matches.get(record) ?? []).sort(
      (a, b) =>
        Number(hasOwnerData(b)) - Number(hasOwnerData(a)) ||
        overlapMs(record, b) - overlapMs(record, a),
    );
    // Also true for a charge imported from another app
    const known = exact.some((c) => overlapMs(record, c) > 0);
    if (known && approximate.length === 0) continue;
    if (changes >= MAX_CHANGES_PER_RUN) return record.startedAt;

    if (!known) {
      const existing = approximate.shift() ?? null;
      const session = toSession(record, vehicle, existing, now);
      if (!session) continue;
      const complete = withCost(session, record, existing, geofences, tariffs);
      if (existing) await storage.correctChargeSession(complete);
      else await storage.upsertChargeSession(complete);
      changes += 1;
    }
    // The rest describe the same charge; anything the owner added to one is kept
    for (const duplicate of approximate.filter((c) => !hasOwnerData(c))) {
      await storage.deleteChargeSession(duplicate.id);
      changes += 1;
    }
  }
  return null;
}

/**
 * Reads the maker's own charging records: new ones once a day, and those of the past year in steps
 * after connecting. Never throws, because the car's regular updates must go on without it.
 */
export async function importChargeHistoryIfDue(
  deps: ServerDeps,
  vehicle: Vehicle,
  includeLocation: boolean,
): Promise<void> {
  const provider = deps.providers.get(vehicle.providerId);
  if (!provider?.getChargeHistory) return;
  const now = deps.now ? deps.now() : Date.now();
  try {
    const state = await loadState(deps, vehicle.id, now);
    const recentDue = now - state.recentAt >= DAY_MS;
    if (!recentDue && state.pastFrom === null) return;
    const slot = await deps.storage.consumeRateLimit(
      `charge_history:${vehicle.providerId}`,
      MAX_IMPORTS_PER_DAY,
      DAY_MS,
      now,
    );
    if (!slot.allowed) return;

    const period = recentDue
      ? { from: state.recentAt - OVERLAP_MS, to: now }
      : { from: Math.max(state.pastUntil, state.pastFrom! - PERIOD_MS), to: state.pastFrom! };
    const records = await provider.getChargeHistory(vehicle, period, { includeLocation });
    const stoppedAt = await storeRecords(deps, vehicle, records, period, now);

    if (recentDue) {
      if (stoppedAt === null) state.recentAt = now;
    } else {
      // One second later, so the record that did not fit is read again
      const reached = stoppedAt === null ? period.from : stoppedAt + 1000;
      state.pastFrom = reached > state.pastUntil ? reached : null;
    }
    await deps.storage.setSetting(stateKey(vehicle.id), JSON.stringify(state), now);
  } catch (err) {
    console.warn(
      '[opentelematics] Charging history could not be read:',
      err instanceof Error ? err.message : 'unknown error',
    );
  }
}
