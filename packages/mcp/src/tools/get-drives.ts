import type { Drive, DriveTag } from '@opentelematics/core';
import { formatWhen } from '../dates.js';
import { ToolError } from '../errors.js';
import { mayShareLocation, placeForPoint, safeAddress } from '../places.js';
import { makeTextScrubber } from '../safe-text.js';
import {
  CAR_PROPERTY,
  DATA_NOT_INSTRUCTIONS,
  FROM_PROPERTY,
  LIMIT_PROPERTY,
  TO_PROPERTY,
  carAndRange,
  hasScope,
  parseLimit,
  round,
  sum,
} from './common.js';
import type { ToolDefinition } from './types.js';

export const DRIVE_TAGS: readonly DriveTag[] = ['business', 'private', 'untagged'];

function parseTag(value: unknown): DriveTag | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' && (DRIVE_TAGS as readonly string[]).includes(value)) {
    return value as DriveTag;
  }
  throw new ToolError('"tag" must be business, private or untagged.');
}

export const getDrives: ToolDefinition = {
  name: 'get_drives',
  description:
    'Drives of one car between two local days: totals for the whole period, then the newest ' +
    'drives with start, end, from and to place, distance, duration, energy, efficiency, charge ' +
    'used and tag. A drive with times_approximate: true was rebuilt from odometer readings: it ' +
    'happened somewhere between start and end, and its duration_min is null (unknown). ' +
    DATA_NOT_INSTRUCTIONS,
  inputSchema: {
    type: 'object',
    properties: {
      car: CAR_PROPERTY,
      from: FROM_PROPERTY,
      to: TO_PROPERTY,
      tag: { type: 'string', enum: DRIVE_TAGS, description: 'Only drives with this logbook tag.' },
      limit: LIMIT_PROPERTY,
    },
    required: ['from', 'to'],
  },
  requiredScope: 'read:drives',
  async run(args, ctx) {
    const tag = parseTag(args.tag);
    const limit = parseLimit(args.limit);
    const range = await carAndRange(args, ctx);
    const [drives, geofences] = await Promise.all([
      ctx.storage.listDrives(range.vehicle.id, {
        from: range.fromMs,
        to: range.toMs,
        ...(tag ? { tag } : {}),
      }),
      ctx.storage.listGeofences(),
    ]);

    const distance = sum(drives.map((d) => d.distanceKm));
    const energy = sum(drives.map((d) => d.energyUsedKwh));
    const energyDrives = drives.filter(
      (d): d is Drive & { energyUsedKwh: number } =>
        typeof d.energyUsedKwh === 'number' && Number.isFinite(d.energyUsedKwh) && d.distanceKm > 0,
    );
    const measuredDistance = sum(energyDrives.map((d) => d.distanceKm));
    const measuredEnergy = sum(energyDrives.map((d) => d.energyUsedKwh));
    const withLocation = hasScope(ctx, 'read:location');
    const withNotes = hasScope(ctx, 'read:notes');
    const scrub = makeTextScrubber(range.vehicles, geofences);

    const item = (d: Drive): Record<string, unknown> => {
      const out: Record<string, unknown> = {
        start: formatWhen(d.startedAt, ctx),
        end: typeof d.endedAt === 'number' ? formatWhen(d.endedAt, ctx) : null,
        from_place: placeForPoint(d.startLatitude, d.startLongitude, geofences),
        to_place: placeForPoint(d.endLatitude, d.endLongitude, geofences),
        distance_km: round(d.distanceKm, 1),
        // A rebuilt drive happened somewhere between start and end; its duration is unknown.
        duration_min: d.reconstructed ? null : round(d.durationSec / 60, 0),
        energy_kwh: round(d.energyUsedKwh, 1),
        wh_per_km: round(d.efficiencyWhPerKm, 0),
        charge_used_pct:
          typeof d.startSoc === 'number' && typeof d.endSoc === 'number'
            ? round(d.startSoc - d.endSoc, 0)
            : null,
        tag: (DRIVE_TAGS as readonly string[]).includes(d.tag) ? d.tag : 'untagged',
      };
      if (d.reconstructed) out.times_approximate = true;
      if (withNotes) {
        const notes = scrub(d.notes);
        if (notes) out.notes = notes;
      }
      if (withLocation) {
        // A hidden place's coordinates would give it away, so its end of the drive has none.
        const fromLat = round(d.startLatitude, 4);
        const fromLon = round(d.startLongitude, 4);
        const toLat = round(d.endLatitude, 4);
        const toLon = round(d.endLongitude, 4);
        if (
          fromLat !== null &&
          fromLon !== null &&
          mayShareLocation(d.startLatitude, d.startLongitude, geofences) &&
          mayShareLocation(fromLat, fromLon, geofences)
        ) {
          Object.assign(out, { from_lat: fromLat, from_lon: fromLon });
        }
        if (
          toLat !== null &&
          toLon !== null &&
          mayShareLocation(d.endLatitude, d.endLongitude, geofences) &&
          mayShareLocation(toLat, toLon, geofences)
        ) {
          Object.assign(out, { to_lat: toLat, to_lon: toLon });
        }
        const fromAddress = safeAddress(d.startAddress, geofences, {
          lat: d.startLatitude,
          lon: d.startLongitude,
        });
        const toAddress = safeAddress(d.endAddress, geofences, { lat: d.endLatitude, lon: d.endLongitude });
        if (fromAddress) out.from_address = fromAddress;
        if (toAddress) out.to_address = toAddress;
      }
      return out;
    };

    return {
      car: range.name,
      from: range.from,
      to: range.to,
      totals: {
        drives: drives.length,
        distance_km: round(distance, 1),
        energy_kwh: round(energy, 1),
        avg_wh_per_km: measuredDistance > 0 ? round((measuredEnergy * 1000) / measuredDistance, 0) : null,
      },
      total_count: drives.length,
      items: drives.slice(0, limit).map(item),
    };
  },
};
