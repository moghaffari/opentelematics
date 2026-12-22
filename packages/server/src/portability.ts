import {
  isReconstructedChargeNote,
  isReconstructedDriveNote,
  type ChargeSession,
  type ChargerType,
  type Drive,
  type DriveTag,
  type Position,
} from '@opentelematics/core';

export const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_CSV_ROWS = 5_000;
export const MAX_CSV_COLUMNS = 64;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const XML_CONTROL_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

export class CsvLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvLimitError';
  }
}

function escapeXml(value: string): string {
  return value
    .replace(XML_CONTROL_CHARS_RE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeIsoString(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function isValidCoord(lat: number | null | undefined, lon: number | null | undefined): boolean {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

/**
 * Formats a drive and its GPS positions as a valid GPX 1.1 XML document.
 * Strips XML 1.0 illegal control characters and validates coordinate bounds.
 */
export function formatDriveGpx(drive: Drive, positions: readonly Position[]): string {
  const name =
    drive.startAddress && drive.endAddress
      ? `${drive.startAddress} -> ${drive.endAddress}`
      : `Drive ${drive.id}`;
  const startedIso = safeIsoString(drive.startedAt) ?? new Date(0).toISOString();

  const sorted = [...positions].sort((a, b) => a.timestamp - b.timestamp);

  const trackPoints: string[] = [];
  if (sorted.length > 0) {
    for (const p of sorted) {
      if (!isValidCoord(p.latitude, p.longitude)) continue;
      const iso = safeIsoString(p.timestamp);
      const eleTag =
        typeof p.elevationM === 'number' && Number.isFinite(p.elevationM)
          ? `<ele>${p.elevationM.toFixed(1)}</ele>`
          : '';
      const timeTag = iso ? `<time>${iso}</time>` : '';
      trackPoints.push(
        `      <trkpt lat="${p.latitude.toFixed(6)}" lon="${p.longitude.toFixed(6)}">${eleTag}${timeTag}</trkpt>`,
      );
    }
  } else {
    if (isValidCoord(drive.startLatitude, drive.startLongitude)) {
      trackPoints.push(
        `      <trkpt lat="${drive.startLatitude!.toFixed(6)}" lon="${drive.startLongitude!.toFixed(6)}"><time>${startedIso}</time></trkpt>`,
      );
    }
    const endedIso = safeIsoString(drive.endedAt);
    if (isValidCoord(drive.endLatitude, drive.endLongitude) && endedIso) {
      trackPoints.push(
        `      <trkpt lat="${drive.endLatitude!.toFixed(6)}" lon="${drive.endLongitude!.toFixed(6)}"><time>${endedIso}</time></trkpt>`,
      );
    }
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="OpenTelematics" xmlns="http://www.topografix.com/GPX/1/1">',
    '  <metadata>',
    `    <name>${escapeXml(name)}</name>`,
    `    <time>${startedIso}</time>`,
    '  </metadata>',
    '  <trk>',
    `    <name>${escapeXml(name)}</name>`,
    '    <trkseg>',
    ...trackPoints,
    '    </trkseg>',
    '  </trk>',
    '</gpx>',
    '',
  ].join('\n');
}

/**
 * Pure Web-standard RFC 4180 CSV parser returning null-prototype row objects keyed by
 * normalized lowercase headers. Enforces strict size, row, and column limits ([HIGH-04]).
 */
export function parseCsvRows(csvText: string): Array<Record<string, string>> {
  const byteLength = new TextEncoder().encode(csvText).byteLength;
  if (byteLength > MAX_CSV_BYTES) {
    throw new CsvLimitError(`CSV payload exceeds maximum allowed size (${MAX_CSV_BYTES} bytes)`);
  }

  const input = csvText.replace(/^\uFEFF/, '');
  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      if (row.length > MAX_CSV_COLUMNS) {
        throw new CsvLimitError(`CSV exceeds maximum allowed columns (${MAX_CSV_COLUMNS})`);
      }
      cell = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') {
        i += 1;
      }
      row.push(cell);
      matrix.push(row);
      if (matrix.length > MAX_CSV_ROWS + 1) {
        throw new CsvLimitError(`CSV exceeds maximum allowed rows (${MAX_CSV_ROWS})`);
      }
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      matrix.push(row);
      if (matrix.length > MAX_CSV_ROWS + 1) {
        throw new CsvLimitError(`CSV exceeds maximum allowed rows (${MAX_CSV_ROWS})`);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    matrix.push(row);
  }

  const nonEmpty = matrix.filter((r) => r.some((c) => c.trim().length > 0));
  if (nonEmpty.length < 2) return [];
  if (nonEmpty.length - 1 > MAX_CSV_ROWS) {
    throw new CsvLimitError(`CSV exceeds maximum allowed rows (${MAX_CSV_ROWS})`);
  }

  const headers = nonEmpty[0]!.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  if (headers.length > MAX_CSV_COLUMNS) {
    throw new CsvLimitError(`CSV exceeds maximum allowed columns (${MAX_CSV_COLUMNS})`);
  }

  const results: Array<Record<string, string>> = [];

  for (let i = 1; i < nonEmpty.length; i += 1) {
    const cells = nonEmpty[i]!;
    const obj = Object.create(null) as Record<string, string>;
    for (let j = 0; j < headers.length; j += 1) {
      const key = headers[j];
      if (!key || FORBIDDEN_KEYS.has(key)) continue;
      obj[key] = (cells[j] ?? '').trim();
    }
    results.push(obj);
  }

  return results;
}

function pickField(row: Record<string, string>, keys: readonly string[]): string | undefined {
  for (const k of keys) {
    const v = row[k];
    if (v !== undefined && v !== '') return v;
  }
  return undefined;
}

function parseDateMs(raw: string | undefined): number | null {
  if (!raw) return null;
  if (/^\d{10,13}$/.test(raw)) {
    const num = Number(raw);
    return raw.length === 10 ? num * 1000 : num;
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function parseNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^0-9eE.+-]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseFlag(raw: string | undefined): boolean {
  return ['true', '1', 'yes'].includes((raw ?? '').trim().toLowerCase());
}

function parseTag(raw: string | undefined): DriveTag {
  const lower = raw?.toLowerCase();
  if (lower === 'business' || lower === 'private' || lower === 'untagged') {
    return lower;
  }
  return 'untagged';
}

function parseChargerType(raw: string | undefined): ChargerType {
  const lower = raw?.toLowerCase();
  if (lower === 'dc' || lower === 'fast' || lower === 'supercharger') return 'dc';
  if (lower === 'ac' || lower === 'home' || lower === 'level2') return 'ac';
  return 'unknown';
}

export function parseImportedDrives(
  vehicleId: string,
  csvText: string,
  nowMs: number = Date.now(),
): { drives: Drive[]; skippedCount: number } {
  const rows = parseCsvRows(csvText);
  const drives: Drive[] = [];
  let skippedCount = 0;

  for (const row of rows) {
    const startedAt = parseDateMs(pickField(row, ['started_at', 'start_date', 'start_time']));
    if (startedAt === null) {
      skippedCount += 1;
      continue;
    }

    const endedAt = parseDateMs(pickField(row, ['ended_at', 'end_date', 'end_time']));
    const distanceKm = parseNumber(pickField(row, ['distance_km', 'distance'])) ?? 0;
    const durationSecRaw = parseNumber(pickField(row, ['duration_sec', 'duration_seconds']));
    const durationMinRaw = parseNumber(pickField(row, ['duration_min', 'duration_minutes']));
    const durationSec =
      durationSecRaw ??
      (durationMinRaw !== null
        ? Math.round(durationMinRaw * 60)
        : endedAt !== null
          ? Math.max(0, Math.round((endedAt - startedAt) / 1000))
          : 0);

    const startSoc = parseNumber(pickField(row, ['start_soc', 'start_battery_level']));
    const endSoc = parseNumber(pickField(row, ['end_soc', 'end_battery_level']));
    const energyUsedKwh = parseNumber(
      pickField(row, ['energy_used_kwh', 'energy_kwh', 'consumption_kwh']),
    );
    const efficiencyWhPerKm =
      parseNumber(pickField(row, ['efficiency_wh_per_km', 'efficiency_wh_km'])) ??
      (energyUsedKwh !== null && distanceKm > 0.05
        ? Number(((energyUsedKwh * 1000) / distanceKm).toFixed(1))
        : null);

    // [HIGH-04] Always generate a fresh UUID so imported CSVs can never overwrite existing rows across vehicles
    const id = crypto.randomUUID();

    drives.push({
      id,
      vehicleId,
      startedAt,
      endedAt: endedAt ?? startedAt + durationSec * 1000,
      status: 'completed',
      startAddress: pickField(row, ['start_address', 'start_geofence']) ?? null,
      endAddress: pickField(row, ['end_address', 'end_geofence']) ?? null,
      startOdometerKm: parseNumber(pickField(row, ['start_odometer_km', 'start_km'])),
      endOdometerKm: parseNumber(pickField(row, ['end_odometer_km', 'end_km'])),
      distanceKm: Math.max(0, distanceKm),
      durationSec: Math.max(0, Math.round(durationSec)),
      startSoc,
      endSoc,
      energyUsedKwh,
      efficiencyWhPerKm,
      maxSpeedKmh: parseNumber(pickField(row, ['max_speed_kmh', 'speed_max'])),
      avgSpeedKmh: parseNumber(pickField(row, ['avg_speed_kmh', 'speed_avg'])),
      outsideTempAvgC: parseNumber(pickField(row, ['outside_temp_avg_c', 'outside_temp_avg'])),
      tag: parseTag(pickField(row, ['tag'])),
      notes: pickField(row, ['notes', 'note']) ?? null,
      // Our own export says so; older exports carry the app's note on rebuilt drives.
      reconstructed:
        parseFlag(pickField(row, ['times_approximate'])) ||
        isReconstructedDriveNote(pickField(row, ['notes', 'note'])),
      createdAt: nowMs,
      updatedAt: nowMs,
    });
  }

  return { drives, skippedCount };
}

export function parseImportedCharges(
  vehicleId: string,
  csvText: string,
  nowMs: number = Date.now(),
): { charges: ChargeSession[]; skippedCount: number } {
  const rows = parseCsvRows(csvText);
  const charges: ChargeSession[] = [];
  let skippedCount = 0;

  for (const row of rows) {
    const startedAt = parseDateMs(pickField(row, ['started_at', 'start_date', 'start_time']));
    if (startedAt === null) {
      skippedCount += 1;
      continue;
    }

    const endedAt = parseDateMs(pickField(row, ['ended_at', 'end_date', 'end_time']));
    const energyAddedKwh =
      parseNumber(
        pickField(row, ['energy_added_kwh', 'charge_energy_added', 'energy_kwh']),
      ) ?? 0;
    const energyUsedKwh = parseNumber(pickField(row, ['energy_used_kwh', 'charge_energy_used']));
    const durationSecRaw = parseNumber(pickField(row, ['duration_sec', 'duration_seconds']));
    const durationMinRaw = parseNumber(pickField(row, ['duration_min', 'duration_minutes']));
    const durationSec =
      durationSecRaw ??
      (durationMinRaw !== null
        ? Math.round(durationMinRaw * 60)
        : endedAt !== null
          ? Math.max(0, Math.round((endedAt - startedAt) / 1000))
          : 0);

    // [HIGH-04] Always generate a fresh UUID so imported CSVs can never overwrite existing rows across vehicles
    const id = crypto.randomUUID();
    const currencyRaw = pickField(row, ['currency']);

    charges.push({
      id,
      vehicleId,
      startedAt,
      endedAt: endedAt ?? startedAt + durationSec * 1000,
      status: 'completed',
      address: pickField(row, ['address', 'geofence', 'location']) ?? null,
      startSoc: parseNumber(pickField(row, ['start_soc', 'start_battery_level'])),
      endSoc: parseNumber(pickField(row, ['end_soc', 'end_battery_level'])),
      energyAddedKwh: Math.max(0, energyAddedKwh),
      energyUsedKwh,
      maxPowerKw: parseNumber(pickField(row, ['max_power_kw', 'power_max'])) ?? 0,
      avgPowerKw: parseNumber(pickField(row, ['avg_power_kw', 'power_avg'])),
      chargerType: parseChargerType(pickField(row, ['charger_type', 'type'])),
      durationSec: Math.max(0, Math.round(durationSec)),
      cost: parseNumber(pickField(row, ['cost', 'total_cost'])),
      currency: currencyRaw ? currencyRaw.toUpperCase().slice(0, 8) : null,
      tariffName: pickField(row, ['tariff_name', 'tariff']) ?? null,
      tag: parseTag(pickField(row, ['tag'])),
      notes: pickField(row, ['notes', 'note']) ?? null,
      invoiceNumber: pickField(row, ['invoice_number', 'invoice']) ?? null,
      receiptFilename: pickField(row, ['receipt_filename']) ?? null,
      receiptMimeType: null,
      receiptData: null,
      reconstructed:
        parseFlag(pickField(row, ['times_approximate'])) ||
        isReconstructedChargeNote(pickField(row, ['notes', 'note'])),
      createdAt: nowMs,
      updatedAt: nowMs,
    });
  }

  return { charges, skippedCount };
}
