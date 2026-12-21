import { getCharging } from './get-charging.js';
import { getDrives } from './get-drives.js';
import { listCars } from './list-cars.js';
import type { ToolDefinition } from './types.js';

export { getCharging, getDrives, listCars };
export type { JsonSchemaObject, JsonSchemaProperty, ToolDefinition } from './types.js';

export const TOOLS: readonly ToolDefinition[] = [listCars, getDrives, getCharging];
