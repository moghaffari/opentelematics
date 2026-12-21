import type { ChargeSession, Drive } from '@opentelematics/core';
import type {
  TaxReport,
  TaxReportBusinessTrip,
  TaxReportCurrencyTotal,
  TripCostBasis,
} from './types.js';

/** Currency code of a charge, upper case; 'USD' when it has none, as before. */
function currencyOf(c: ChargeSession): string {
  return c.currency?.trim().toUpperCase() || 'USD';
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Computes a Tax-Relevant Trip Energy Cost Matching report for a vehicle.
 *
 * Matches each `business`-tagged drive's energy consumption (`energyUsedKwh`) to:
 * 1. The most recent preceding priced charging session's `cost / energyAddedKwh` (`preceding_charge`),
 * 2. Falling back to the period's weighted average `sum(cost) / sum(energyAddedKwh)` (`weighted_average`),
 * 3. Or `unpriced` if no priced charging sessions exist.
 */
export function computeTaxReport(
  vehicleId: string,
  drives: readonly Drive[],
  charges: readonly ChargeSession[],
): TaxReport {
  const pricedCharges = charges
    .filter(
      (c) =>
        typeof c.cost === 'number' &&
        Number.isFinite(c.cost) &&
        c.cost >= 0 &&
        c.energyAddedKwh > 0,
    )
    .sort((a, b) => a.startedAt - b.startedAt);

  let totalChargedKwh = 0;
  let totalChargingCost = 0;
  let receiptCount = 0;
  let currency = 'USD';

  for (const c of charges) {
    if (c.invoiceNumber || c.receiptFilename || c.receiptData) {
      receiptCount += 1;
    }
  }

  const byCurrency = new Map<string, { kwh: number; cost: number }>();
  for (const c of pricedCharges) {
    totalChargedKwh += c.energyAddedKwh;
    totalChargingCost += c.cost ?? 0;
    if (c.currency?.trim()) {
      currency = currencyOf(c);
    }
    const key = currencyOf(c);
    const total = byCurrency.get(key) ?? { kwh: 0, cost: 0 };
    total.kwh += c.energyAddedKwh;
    total.cost += c.cost ?? 0;
    byCurrency.set(key, total);
  }
  const chargingCostByCurrency: TaxReportCurrencyTotal[] = [...byCurrency.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([code, total]) => ({
      currency: code,
      chargedKwh: round3(total.kwh),
      cost: round2(total.cost),
    }));

  const weightedCostPerKwh =
    totalChargedKwh > 0 ? round4(totalChargingCost / totalChargedKwh) : null;
  // Fallback price for a trip before any priced charge: the weighted average in the
  // currency of the first priced charge, so currencies are never mixed.
  const fallbackCurrency = pricedCharges[0] ? currencyOf(pricedCharges[0]) : null;
  const fallbackTotal = fallbackCurrency ? byCurrency.get(fallbackCurrency) : undefined;
  const fallbackCostPerKwh =
    fallbackTotal && fallbackTotal.kwh > 0 ? round4(fallbackTotal.cost / fallbackTotal.kwh) : null;
  const businessCostByCurrency = new Map<string, number>();

  let businessDistanceKm = 0;
  let businessEnergyKwh = 0;
  let businessActualCost = 0;
  let businessDriveCount = 0;
  let privateDistanceKm = 0;
  let untaggedDistanceKm = 0;

  const businessTrips: TaxReportBusinessTrip[] = [];

  const sortedDrives = [...drives].sort((a, b) => b.startedAt - a.startedAt);

  for (const drive of sortedDrives) {
    if (drive.tag === 'private') {
      privateDistanceKm += drive.distanceKm;
      continue;
    }
    if (drive.tag === 'untagged') {
      untaggedDistanceKm += drive.distanceKm;
      continue;
    }

    // Business-tagged drive
    businessDriveCount += 1;
    businessDistanceKm += drive.distanceKm;

    const energyUsedKwh = Math.max(0, drive.energyUsedKwh ?? 0);
    businessEnergyKwh += energyUsedKwh;

    // Find the latest priced charge session that started at or before this drive started
    let precedingCharge: ChargeSession | null = null;
    for (let i = pricedCharges.length - 1; i >= 0; i -= 1) {
      const candidate = pricedCharges[i]!;
      if (candidate.startedAt <= drive.startedAt) {
        precedingCharge = candidate;
        break;
      }
    }

    let matchedCostPerKwh: number | null = null;
    let costBasis: TripCostBasis = 'unpriced';
    let linkedChargeId: string | undefined;
    let linkedInvoiceNumber: string | undefined;
    let tripCurrency: string | null = null;

    if (precedingCharge && precedingCharge.cost != null && precedingCharge.energyAddedKwh > 0) {
      matchedCostPerKwh = round4(precedingCharge.cost / precedingCharge.energyAddedKwh);
      costBasis = 'preceding_charge';
      tripCurrency = currencyOf(precedingCharge);
      linkedChargeId = precedingCharge.id;
      if (precedingCharge.invoiceNumber) {
        linkedInvoiceNumber = precedingCharge.invoiceNumber;
      }
    } else if (fallbackCostPerKwh !== null) {
      matchedCostPerKwh = fallbackCostPerKwh;
      costBasis = 'weighted_average';
      tripCurrency = fallbackCurrency;
    }

    const actualEnergyCost =
      matchedCostPerKwh !== null ? round2(energyUsedKwh * matchedCostPerKwh) : null;

    if (actualEnergyCost !== null) {
      businessActualCost += actualEnergyCost;
      if (tripCurrency) {
        businessCostByCurrency.set(
          tripCurrency,
          (businessCostByCurrency.get(tripCurrency) ?? 0) + actualEnergyCost,
        );
      }
    }

    const trip: TaxReportBusinessTrip = {
      driveId: drive.id,
      startedAt: drive.startedAt,
      endedAt: drive.endedAt,
      distanceKm: round3(drive.distanceKm),
      energyUsedKwh: round3(energyUsedKwh),
      efficiencyWhKm: drive.efficiencyWhPerKm ?? null,
      matchedCostPerKwh,
      costBasis,
      actualEnergyCost,
      currency: tripCurrency,
      timesApproximate: drive.reconstructed === true,
      notes: drive.notes ?? null,
    };
    if (linkedChargeId) {
      trip.linkedChargeId = linkedChargeId;
    }
    if (linkedInvoiceNumber) {
      trip.linkedInvoiceNumber = linkedInvoiceNumber;
    }

    businessTrips.push(trip);
  }

  return {
    vehicleId,
    currency,
    weightedCostPerKwh,
    totalChargedKwh: round3(totalChargedKwh),
    totalChargingCost: round2(totalChargingCost),
    chargingCostByCurrency,
    receiptCount,
    summary: {
      businessDistanceKm: round3(businessDistanceKm),
      businessEnergyKwh: round3(businessEnergyKwh),
      businessActualCost: round2(businessActualCost),
      businessActualCostByCurrency: [...businessCostByCurrency.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([code, cost]) => ({ currency: code, cost: round2(cost) })),
      businessDriveCount,
      privateDistanceKm: round3(privateDistanceKm),
      untaggedDistanceKm: round3(untaggedDistanceKm),
    },
    businessTrips,
  };
}
