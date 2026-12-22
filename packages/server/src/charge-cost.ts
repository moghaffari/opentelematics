import {
  calculateChargeCost,
  findMatchingGeofence,
  findMatchingTariff,
  type ChargeRecord,
  type ChargeSession,
  type Geofence,
  type Tariff,
} from '@opentelematics/core';

/** Blocks closer together than this count as one stretch of charging. */
const STRETCH_GAP_MS = 10 * 60_000;

type Stretch = { startedAt: number; endedAt: number; kwh: number };

function toStretches(blocks: ChargeRecord['blocks']): Stretch[] {
  const stretches: Stretch[] = [];
  for (const { startedAt, endedAt, powerKw } of blocks) {
    const kwh = (powerKw * (endedAt - startedAt)) / 3_600_000;
    const last = stretches.at(-1);
    if (last && startedAt - last.endedAt <= STRETCH_GAP_MS) {
      last.endedAt = Math.max(last.endedAt, endedAt);
      last.kwh += kwh;
    } else {
      stretches.push({ startedAt, endedAt, kwh });
    }
  }
  return stretches;
}

/**
 * Finds the place of a charge and works out its cost from the matching tariff. `billed` gives the
 * energy to pay for and when it was used, for makers that report them.
 */
export function priceCharge(
  charge: ChargeSession,
  geofences: Geofence[],
  tariffs: Tariff[],
  billed?: { energyKwh: number; blocks: ChargeRecord['blocks'] },
): ChargeSession {
  let geofenceId = charge.geofenceId ?? null;
  let address = charge.address ?? null;
  if (geofenceId === null && charge.latitude != null && charge.longitude != null) {
    const match = findMatchingGeofence(charge.latitude, charge.longitude, geofences);
    if (match) {
      geofenceId = match.id;
      address ||= match.name;
    }
  }
  const placed = { ...charge, geofenceId, address };
  const tariff = findMatchingTariff(geofenceId, tariffs);
  if (!tariff) return placed;

  const energyKwh = billed?.energyKwh ?? charge.energyAddedKwh;
  const stretches = toStretches(billed?.blocks ?? []);
  const measuredKwh = stretches.reduce((sum, s) => sum + s.kwh, 0);
  // Without the real charging times, the energy is spread over the whole session
  const parts: Stretch[] =
    measuredKwh > 0
      ? stretches.map((s) => ({ ...s, kwh: (s.kwh / measuredKwh) * energyKwh }))
      : [{ startedAt: charge.startedAt, endedAt: charge.endedAt ?? charge.startedAt, kwh: energyKwh }];
  const cost = parts.reduce((sum, p) => sum + calculateChargeCost(p.kwh, tariff, p).cost, 0);
  return {
    ...placed,
    cost: Number(cost.toFixed(2)),
    currency: tariff.currency,
    tariffName: tariff.name,
  };
}
