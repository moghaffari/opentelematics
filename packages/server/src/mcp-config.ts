import type { StorageAdapter } from '@opentelematics/core';

export const MCP_CONFIG_SETTING_KEY = 'mcp.config';

/** Server-wide MCP settings. MCP is off until the owner turns it on. */
export interface McpConfig {
  enabled: boolean;
  /** Tool calls per AI token per minute. */
  perMinute: number;
  /** Tool calls per AI token per day. */
  perDay: number;
}

export const DEFAULT_MCP_CONFIG: Readonly<McpConfig> = {
  enabled: false,
  perMinute: 30,
  perDay: 1000,
};

export const MCP_LIMIT_BOUNDS = {
  perMinute: { min: 1, max: 600 },
  perDay: { min: 1, max: 100_000 },
} as const;

function inBounds(value: unknown, bounds: { min: number; max: number }): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= bounds.min &&
    value <= bounds.max
  );
}

export async function loadMcpConfig(storage: Pick<StorageAdapter, 'getSetting'>): Promise<McpConfig> {
  const setting = await storage.getSetting(MCP_CONFIG_SETTING_KEY);
  if (!setting) return { ...DEFAULT_MCP_CONFIG };
  try {
    const parsed = JSON.parse(setting.valueJson) as Partial<McpConfig>;
    return {
      enabled: parsed.enabled === true,
      perMinute: inBounds(parsed.perMinute, MCP_LIMIT_BOUNDS.perMinute)
        ? parsed.perMinute
        : DEFAULT_MCP_CONFIG.perMinute,
      perDay: inBounds(parsed.perDay, MCP_LIMIT_BOUNDS.perDay)
        ? parsed.perDay
        : DEFAULT_MCP_CONFIG.perDay,
    };
  } catch {
    return { ...DEFAULT_MCP_CONFIG };
  }
}

/**
 * Applies a PATCH body to the current config. Returns an error message for
 * invalid input, otherwise the updated config.
 */
export function applyMcpConfigPatch(
  current: McpConfig,
  body: unknown,
): { config: McpConfig } | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'JSON object body required' };
  }
  const patch = body as Record<string, unknown>;
  const next: McpConfig = { ...current };
  if (patch.enabled !== undefined) {
    if (typeof patch.enabled !== 'boolean') return { error: 'enabled must be true or false' };
    next.enabled = patch.enabled;
  }
  if (patch.perMinute !== undefined) {
    if (!inBounds(patch.perMinute, MCP_LIMIT_BOUNDS.perMinute)) {
      return { error: 'perMinute must be a whole number from 1 to 600' };
    }
    next.perMinute = patch.perMinute;
  }
  if (patch.perDay !== undefined) {
    if (!inBounds(patch.perDay, MCP_LIMIT_BOUNDS.perDay)) {
      return { error: 'perDay must be a whole number from 1 to 100000' };
    }
    next.perDay = patch.perDay;
  }
  return { config: next };
}
