import type {
  ChargeSession,
  Drive,
  TelemetryDigest,
  Vehicle,
} from '../types/canonical.js';

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export interface BuildTelemetryDigestInput {
  vehicle: Pick<Vehicle, 'id' | 'displayName'>;
  periodLabel: string;
  drives: readonly Drive[];
  charges: readonly ChargeSession[];
  currency?: string;
}

/**
 * Builds a concise weekly or monthly telemetry digest including solar surplus
 * charging share, efficiency, business trip count, and charging spend.
 */
export function buildTelemetryDigest(input: BuildTelemetryDigestInput): TelemetryDigest {
  const currency = input.currency ?? 'EUR';

  let distanceKm = 0;
  let energyUsedKwh = 0;
  let businessDriveCount = 0;

  for (const drive of input.drives) {
    distanceKm += Math.max(0, drive.distanceKm);
    energyUsedKwh += Math.max(0, drive.energyUsedKwh ?? 0);
    if (drive.tag === 'business') {
      businessDriveCount += 1;
    }
  }

  let chargedKwh = 0;
  let chargingCost = 0;
  let solarChargedKwh = 0;

  for (const charge of input.charges) {
    const kwh = Math.max(0, charge.energyAddedKwh);
    chargedKwh += kwh;
    chargingCost += Math.max(0, charge.cost ?? 0);
    if (charge.solarSharePct != null && Number.isFinite(charge.solarSharePct)) {
      const clampedPct = Math.max(0, Math.min(100, charge.solarSharePct));
      solarChargedKwh += kwh * (clampedPct / 100);
    }
  }

  const distRounded = round(distanceKm, 1);
  const chargedRounded = round(chargedKwh, 1);
  const costRounded = round(chargingCost, 2);
  const solarKwhRounded = round(solarChargedKwh, 1);
  const solarSharePct = chargedKwh > 0 ? round((solarChargedKwh / chargedKwh) * 100, 1) : null;
  const avgEfficiencyWhKm =
    distanceKm > 0 && energyUsedKwh > 0 ? round((energyUsedKwh * 1000) / distanceKm, 1) : null;

  const title = `${input.vehicle.displayName} — ${input.periodLabel} Summary`;
  const parts: string[] = [
    `${distRounded} km across ${input.drives.length} drives (${businessDriveCount} business)`,
    `Charged ${chargedRounded} kWh (${costRounded.toFixed(2)} ${currency})`,
  ];
  if (avgEfficiencyWhKm != null) {
    parts.push(`Avg efficiency ${avgEfficiencyWhKm} Wh/km`);
  }
  if (solarSharePct != null && solarSharePct > 0) {
    parts.push(`Solar share ${solarSharePct}% (${solarKwhRounded} kWh)`);
  }

  return {
    title,
    message: parts.join(' · '),
    stats: {
      distanceKm: distRounded,
      driveCount: input.drives.length,
      businessDriveCount,
      chargedKwh: chargedRounded,
      chargingCost: costRounded,
      solarChargedKwh: solarKwhRounded,
      solarSharePct,
      avgEfficiencyWhKm,
    },
  };
}
