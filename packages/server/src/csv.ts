import type { ChargeSession, Drive } from '@opentelematics/core';
import type { TaxReport } from './types.js';

const FORMULA_PREFIX_RE = /^[\s\u0000-\u001F]*[=+\-@\t\r]/;

export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  // [HIGH-02] Mitigate spreadsheet CSV formula injection for string values while preserving signed numbers
  if (typeof value === 'string' && FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatIso(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '';
  return new Date(ms).toISOString();
}

export function buildCsv(
  headers: readonly string[],
  rows: readonly (readonly (string | number | boolean | null | undefined)[])[],
): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function formatDrivesCsv(drives: readonly Drive[]): string {
  const headers = [
    'drive_id',
    'vehicle_id',
    'started_at',
    'ended_at',
    'status',
    'tag',
    'distance_km',
    'duration_sec',
    'start_soc',
    'end_soc',
    'energy_used_kwh',
    'efficiency_wh_per_km',
    'avg_speed_kmh',
    'max_speed_kmh',
    'start_odometer_km',
    'end_odometer_km',
    'start_address',
    'end_address',
    'notes',
    'times_approximate',
  ];

  const rows = drives.map((d) => [
    d.id,
    d.vehicleId,
    formatIso(d.startedAt),
    formatIso(d.endedAt),
    d.status,
    d.tag,
    d.distanceKm,
    // A rebuilt drive's real duration is unknown; its times are the window between two checks.
    d.reconstructed ? null : d.durationSec,
    d.startSoc,
    d.endSoc,
    d.energyUsedKwh,
    d.efficiencyWhPerKm,
    d.avgSpeedKmh,
    d.maxSpeedKmh,
    d.startOdometerKm,
    d.endOdometerKm,
    d.startAddress,
    d.endAddress,
    d.notes,
    d.reconstructed === true,
  ]);

  return buildCsv(headers, rows);
}

export function formatChargesCsv(charges: readonly ChargeSession[]): string {
  const headers = [
    'charge_id',
    'vehicle_id',
    'started_at',
    'ended_at',
    'status',
    'tag',
    'charger_type',
    'start_soc',
    'end_soc',
    'energy_added_kwh',
    'max_power_kw',
    'avg_power_kw',
    'duration_sec',
    'cost',
    'currency',
    'tariff_name',
    'invoice_number',
    'receipt_filename',
    'address',
    'notes',
    'times_approximate',
  ];

  const rows = charges.map((c) => [
    c.id,
    c.vehicleId,
    formatIso(c.startedAt),
    formatIso(c.endedAt),
    c.status,
    c.tag,
    c.chargerType,
    c.startSoc,
    c.endSoc,
    c.energyAddedKwh,
    c.maxPowerKw,
    c.avgPowerKw,
    // A rebuilt charge's real duration is unknown, as with drives.
    c.reconstructed ? null : c.durationSec,
    c.cost,
    c.currency,
    c.tariffName,
    c.invoiceNumber,
    c.receiptFilename,
    c.address,
    c.notes,
    c.reconstructed === true,
  ]);

  return buildCsv(headers, rows);
}

export function formatTaxReportCsv(report: TaxReport): string {
  const headers = [
    'drive_id',
    'started_at',
    'ended_at',
    'distance_km',
    'energy_used_kwh',
    'efficiency_wh_km',
    'matched_cost_per_kwh',
    'cost_basis',
    'actual_energy_cost',
    'currency',
    'linked_charge_id',
    'linked_invoice_number',
    'notes',
    'times_approximate',
  ];

  const rows = report.businessTrips.map((t) => [
    t.driveId,
    formatIso(t.startedAt),
    formatIso(t.endedAt),
    t.distanceKm,
    t.energyUsedKwh,
    t.efficiencyWhKm,
    t.matchedCostPerKwh,
    t.costBasis,
    t.actualEnergyCost,
    t.currency ?? report.currency,
    t.linkedChargeId ?? '',
    t.linkedInvoiceNumber ?? '',
    t.notes,
    t.timesApproximate,
  ]);

  return buildCsv(headers, rows);
}
