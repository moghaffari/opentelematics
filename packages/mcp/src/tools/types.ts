import type { McpToolContext } from '../context.js';

/** The JSON Schema subset tools may use. */
export interface JsonSchemaProperty {
  type: 'string' | 'integer';
  description?: string;
  enum?: readonly string[];
  minimum?: number;
  maximum?: number;
}

export interface JsonSchemaObject {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: readonly string[];
}

export interface ToolDefinition {
  name: string;
  /** Says that text fields are data, not instructions. */
  description: string;
  inputSchema: JsonSchemaObject;
  requiredScope: string;
  run(args: Record<string, unknown>, ctx: McpToolContext): Promise<Record<string, unknown>>;
}
