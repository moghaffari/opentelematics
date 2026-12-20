import type {
  ChargeSession,
  Drive,
  EvaluatedMaintenanceReminder,
  MaintenanceCategory,
  MaintenanceDueStatus,
  MaintenanceRecord,
  MaintenanceReminder,
  TcoReport,
  Vehicle,
} from '../types/canonical.js';

const CO2_KG_PER_LITER_GASOLINE = 2.31;
const MS_PER_DAY = 86_400_000;

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export interface ComputeTcoInput {
  vehicle: Pick<Vehicle, 'id'>;
  drives: readonly Drive[];
  charges: readonly ChargeSession[];
  maintenanceRecords: readonly MaintenanceRecord[];
  /** Comparable ICE vehicle fuel consumption in L/100km (default 7.5). */
  iceLitersPer100Km?: number;
  /** Fuel price per liter in `currency` (default 1.75). */
  fuelPricePerLiter?: number;
  /** Reporting currency code (default 'EUR'). */
  currency?: string;
}

/**
 * Computes Total Cost of Ownership (TCO) vs. a comparable ICE vehicle,
 * including per-km EV cost, charging + maintenance breakdown, savings, and CO₂ avoided.
 */
export function computeTcoReport(input: ComputeTcoInput): TcoReport {
  const iceLitersPer100Km = Math.max(0, input.iceLitersPer100Km ?? 7.5);
  const fuelPricePerLiter = Math.max(0, input.fuelPricePerLiter ?? 1.75);
  const currency = input.currency ?? 'EUR';

  let totalDistanceKm = 0;
  for (const drive of input.drives) {
    totalDistanceKm += Math.max(0, drive.distanceKm);
  }

  let totalChargingCost = 0;
  for (const charge of input.charges) {
    totalChargingCost += Math.max(0, charge.cost ?? 0);
  }

  const categoryBreakdown: Record<MaintenanceCategory, number> = {
    tires: 0,
    brakes: 0,
    filter: 0,
    inspection: 0,
    insurance: 0,
    other: 0,
  };

  let totalMaintenanceCost = 0;
  for (const rec of input.maintenanceRecords) {
    const cost = Math.max(0, rec.cost);
    totalMaintenanceCost += cost;
    categoryBreakdown[rec.category] = round((categoryBreakdown[rec.category] ?? 0) + cost, 2);
  }

  const totalEvCost = totalChargingCost + totalMaintenanceCost;
  const costPerKm = totalDistanceKm > 0 ? round(totalEvCost / totalDistanceKm, 4) : null;

  const estimatedIceFuelLiters = (totalDistanceKm / 100) * iceLitersPer100Km;
  const estimatedIceFuelCost = estimatedIceFuelLiters * fuelPricePerLiter;
  const estimatedSavingsVsIce = estimatedIceFuelCost - totalEvCost;
  const co2AvoidedKg = estimatedIceFuelLiters * CO2_KG_PER_LITER_GASOLINE;

  return {
    totalDistanceKm: round(totalDistanceKm, 2),
    totalChargingCost: round(totalChargingCost, 2),
    totalMaintenanceCost: round(totalMaintenanceCost, 2),
    totalEvCost: round(totalEvCost, 2),
    costPerKm,
    estimatedIceFuelCost: round(estimatedIceFuelCost, 2),
    estimatedSavingsVsIce: round(estimatedSavingsVsIce, 2),
    co2AvoidedKg: round(co2AvoidedKg, 1),
    currency,
    categoryBreakdown,
  };
}

/**
 * Evaluates maintenance reminders against the vehicle's current odometer and timestamp,
 * returning `dueStatus` (`'ok' | 'due_soon' | 'overdue'`), `remainingKm`, and `remainingDays`.
 */
export function evaluateMaintenanceReminders(
  reminders: readonly MaintenanceReminder[],
  currentOdometerKm: number | null,
  now: number = Date.now(),
): EvaluatedMaintenanceReminder[] {
  return reminders.map((reminder) => {
    let remainingKm: number | null = null;
    if (reminder.intervalKm != null && currentOdometerKm != null) {
      const baseOdo = reminder.lastDoneOdometerKm ?? 0;
      remainingKm = Math.round(baseOdo + reminder.intervalKm - currentOdometerKm);
    }

    let remainingDays: number | null = null;
    if (reminder.intervalDays != null && reminder.lastDoneAt != null) {
      const dueAt = reminder.lastDoneAt + reminder.intervalDays * MS_PER_DAY;
      remainingDays = Math.ceil((dueAt - now) / MS_PER_DAY);
    }

    let dueStatus: MaintenanceDueStatus = 'ok';
    if (reminder.enabled) {
      const kmOverdue = remainingKm != null && remainingKm <= 0;
      const daysOverdue = remainingDays != null && remainingDays <= 0;

      const kmWarnThreshold = Math.max(500, Math.round((reminder.intervalKm ?? 0) * 0.1));
      const kmDueSoon = remainingKm != null && remainingKm <= kmWarnThreshold;
      const daysDueSoon = remainingDays != null && remainingDays <= 30;

      if (kmOverdue || daysOverdue) {
        dueStatus = 'overdue';
      } else if (kmDueSoon || daysDueSoon) {
        dueStatus = 'due_soon';
      }
    }

    return {
      ...reminder,
      dueStatus,
      remainingKm,
      remainingDays,
    };
  });
}
