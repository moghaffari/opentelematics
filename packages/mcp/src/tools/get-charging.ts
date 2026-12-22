import type { ChargeSession } from '@opentelematics/core';
import { formatWhen } from '../dates.js';
import { mayShareLocation, placeForSession, safeAddress } from '../places.js';
import { makeTextScrubber } from '../safe-text.js';
import {
  CAR_PROPERTY,
  DATA_NOT_INSTRUCTIONS,
  FROM_PROPERTY,
  LIMIT_PROPERTY,
  TO_PROPERTY,
  carAndRange,
  currencyOf,
  hasScope,
  parseLimit,
  round,
  totalsByCurrency,
} from './common.js';
import { DRIVE_TAGS } from './get-drives.js';
import type { ToolDefinition } from './types.js';

export const getCharging: ToolDefinition = {
  name: 'get_charging',
  description:
    'Charging sessions of one car between two local days: totals per currency (currencies ' +
    'are never added together), then the newest sessions with start, place, AC or DC, energy ' +
    'added, peak power, cost, currency and tag. times_approximate means the charge happened ' +
    'some time after start, between two checks of the car. ' +
    DATA_NOT_INSTRUCTIONS,
  inputSchema: {
    type: 'object',
    properties: { car: CAR_PROPERTY, from: FROM_PROPERTY, to: TO_PROPERTY, limit: LIMIT_PROPERTY },
    required: ['from', 'to'],
  },
  requiredScope: 'read:charges',
  async run(args, ctx) {
    const limit = parseLimit(args.limit);
    const range = await carAndRange(args, ctx);
    const [sessions, geofences] = await Promise.all([
      ctx.storage.listChargeSessions(range.vehicle.id, { from: range.fromMs, to: range.toMs }),
      ctx.storage.listGeofences(),
    ]);
    const withLocation = hasScope(ctx, 'read:location');
    const withNotes = hasScope(ctx, 'read:notes');
    const withReceipts = hasScope(ctx, 'read:receipts');
    const scrub = makeTextScrubber(range.vehicles, geofences);

    const item = (s: ChargeSession): Record<string, unknown> => {
      const out: Record<string, unknown> = {
        start: formatWhen(s.startedAt, ctx),
        place: placeForSession(s.geofenceId, s.latitude, s.longitude, geofences),
        type: s.chargerType === 'ac' || s.chargerType === 'dc' ? s.chargerType : null,
        energy_kwh: round(s.energyAddedKwh, 1),
        peak_kw: round(s.maxPowerKw, 0),
        cost: round(s.cost, 2),
        currency: currencyOf(s.currency),
        tag: (DRIVE_TAGS as readonly string[]).includes(s.tag) ? s.tag : 'untagged',
      };
      if (s.reconstructed) out.times_approximate = true;
      if (withNotes) {
        const notes = scrub(s.notes);
        if (notes) out.notes = notes;
      }
      if (withReceipts) {
        const invoice = scrub(s.invoiceNumber);
        const file = scrub(s.receiptFilename);
        if (invoice) out.invoice_number = invoice;
        if (file) out.receipt_file = file;
      }
      if (withLocation) {
        const address = safeAddress(s.address, geofences, {
          geofenceId: s.geofenceId,
          lat: s.latitude,
          lon: s.longitude,
        });
        if (address) out.address = address;
        const lat = round(s.latitude, 4);
        const lon = round(s.longitude, 4);
        // A hidden place's coordinates would give it away.
        if (
          lat !== null &&
          lon !== null &&
          mayShareLocation(s.latitude, s.longitude, geofences, s.geofenceId) &&
          mayShareLocation(lat, lon, geofences)
        ) {
          Object.assign(out, { lat, lon });
        }
      }
      return out;
    };

    return {
      car: range.name,
      from: range.from,
      to: range.to,
      totals_by_currency: totalsByCurrency(sessions),
      total_count: sessions.length,
      items: sessions.slice(0, limit).map(item),
    };
  },
};
