import type { DriveTag } from '@opentelematics/core';
import {
  CAR_PROPERTY,
  DATA_NOT_INSTRUCTIONS,
  FROM_PROPERTY,
  TO_PROPERTY,
  carAndRange,
  round,
  sum,
  totalsByCurrency,
} from './common.js';
import { DRIVE_TAGS } from './get-drives.js';
import type { ToolDefinition } from './types.js';

const tagOf = (tag: string): DriveTag =>
  (DRIVE_TAGS as readonly string[]).includes(tag) ? (tag as DriveTag) : 'untagged';

export const getSpending: ToolDefinition = {
  name: 'get_spending',
  description:
    'Distance and charging spend of one car between two local days, split by logbook tag ' +
    '(business, private, untagged) and by currency (currencies are never added together), ' +
    'plus the number of untagged drives. ' +
    DATA_NOT_INSTRUCTIONS,
  inputSchema: {
    type: 'object',
    properties: { car: CAR_PROPERTY, from: FROM_PROPERTY, to: TO_PROPERTY },
    required: ['from', 'to'],
  },
  requiredScope: 'read:tax',
  async run(args, ctx) {
    const range = await carAndRange(args, ctx);
    const query = { from: range.fromMs, to: range.toMs };
    const [drives, sessions] = await Promise.all([
      ctx.storage.listDrives(range.vehicle.id, query),
      ctx.storage.listChargeSessions(range.vehicle.id, query),
    ]);

    const byTag = (tag: DriveTag) => ({
      distance_km: round(sum(drives.filter((d) => tagOf(d.tag) === tag).map((d) => d.distanceKm)), 1),
      charging: totalsByCurrency(sessions.filter((s) => tagOf(s.tag) === tag)).map((t) => ({
        currency: t.currency,
        energy_kwh: t.energy_kwh,
        cost: t.cost,
      })),
    });

    return {
      car: range.name,
      from: range.from,
      to: range.to,
      by_tag: { business: byTag('business'), private: byTag('private'), untagged: byTag('untagged') },
      untagged_drives: drives.filter((d) => tagOf(d.tag) === 'untagged').length,
    };
  },
};
