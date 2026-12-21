import { getBattery } from './get-battery.js';
import { getCharging } from './get-charging.js';
import { getDrives } from './get-drives.js';
import { getSpending } from './get-spending.js';
import { listCars } from './list-cars.js';
import type { ToolDefinition } from './types.js';

export { getBattery, getCharging, getDrives, getSpending, listCars };
export type { JsonSchemaObject, JsonSchemaProperty, ToolDefinition } from './types.js';

export const TOOLS: readonly ToolDefinition[] = [listCars, getDrives, getCharging, getBattery, getSpending];
