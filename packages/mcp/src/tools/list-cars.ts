import type { VehicleState } from '@opentelematics/core';
import { formatWhen } from '../dates.js';
import { aiSafeVehicleNames } from '../names.js';
import { cleanText } from '../text.js';
import { DATA_NOT_INSTRUCTIONS, round } from './common.js';
import type { ToolDefinition } from './types.js';

const STATES: readonly VehicleState[] = ['driving', 'charging', 'parked', 'asleep', 'offline'];

export const listCars: ToolDefinition = {
  name: 'list_cars',
  description:
    'Lists the cars with their name, make, model, year, charge %, range in km, state ' +
    '(driving, charging, parked, asleep or offline) and when each was last seen. ' +
    'Use these names in the other tools. ' +
    DATA_NOT_INSTRUCTIONS,
  inputSchema: { type: 'object', properties: {} },
  requiredScope: 'read:vehicles',
  async run(_args, ctx) {
    const vehicles = [...(await ctx.storage.listVehicles())].sort(
      (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1),
    );
    const names = aiSafeVehicleNames(vehicles);
    const cars = await Promise.all(
      vehicles.map(async (v) => {
        const battery = (await ctx.storage.getLatestSnapshot(v.id))?.battery;
        return {
          name: names.get(v.id) ?? '',
          make: cleanText(v.make),
          model: cleanText(v.model),
          year: typeof v.year === 'number' ? v.year : null,
          charge_pct: round(battery?.soc, 0),
          range_km: round(battery?.rangeKm, 0),
          state: STATES.includes(v.state) ? v.state : 'offline',
          last_seen: typeof v.lastSeenAt === 'number' ? formatWhen(v.lastSeenAt, ctx) : null,
        };
      }),
    );
    return { cars };
  },
};
