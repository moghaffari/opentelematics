import { buildTelemetryDigest, type DigestConfig, type TelemetryDigest } from '@opentelematics/core';
import { deliverNotification, hasNotificationChannel } from './notifications.js';
import { loadAlertConfig } from './poller.js';
import type { ServerDeps } from './types.js';

export const DIGEST_CONFIG_SETTING_KEY = 'digests.config';
const DAY_MS = 86_400_000;
const FAILED_SEND_RETRY_MS = 60 * 60_000;

type DigestDeps = Pick<ServerDeps, 'storage' | 'encryptionKey' | 'demoMode' | 'fetchImpl'>;

export async function loadDigestConfig(deps: Pick<ServerDeps, 'storage'>): Promise<DigestConfig> {
  const fallback: DigestConfig = { enabled: false, cadence: 'weekly', lastSentAt: null };
  const setting = await deps.storage.getSetting(DIGEST_CONFIG_SETTING_KEY);
  if (!setting) return fallback;
  try {
    const parsed = JSON.parse(setting.valueJson) as Partial<DigestConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      cadence: parsed.cadence === 'monthly' ? 'monthly' : 'weekly',
      lastSentAt: typeof parsed.lastSentAt === 'number' ? parsed.lastSentAt : null,
    };
  } catch {
    return fallback;
  }
}

const cadenceDays = (config: DigestConfig) => (config.cadence === 'monthly' ? 30 : 7);

export async function sendDigest(
  deps: DigestDeps,
  config: DigestConfig,
  now: number,
): Promise<{ digests: Array<TelemetryDigest & { vehicleId: string }>; delivered: string[] }> {
  const fromMs = now - cadenceDays(config) * DAY_MS;
  const periodLabel = config.cadence === 'monthly' ? 'Monthly (30d)' : 'Weekly (7d)';

  const digests: Array<TelemetryDigest & { vehicleId: string }> = [];
  for (const vehicle of await deps.storage.listVehicles()) {
    const [drives, charges] = await Promise.all([
      deps.storage.listDrives(vehicle.id, { from: fromMs, to: now, limit: 10_000 }),
      deps.storage.listChargeSessions(vehicle.id, { from: fromMs, to: now, limit: 10_000 }),
    ]);
    const currency = charges.find((ch) => ch.currency)?.currency ?? 'EUR';
    digests.push({
      vehicleId: vehicle.id,
      ...buildTelemetryDigest({ vehicle, periodLabel, drives, charges, currency }),
    });
  }

  const delivered = await deliverNotification(deps, await loadAlertConfig(deps), {
    title: `OpenTelematics ${periodLabel} Digest`,
    body: digests.map((d) => `${d.title}: ${d.message}`).join('\n') || 'No vehicles found.',
    severity: 'info',
    code: 'telemetry_digest',
  });
  return { digests, delivered };
}

export async function markDigestSent(
  deps: Pick<ServerDeps, 'storage'>,
  now: number,
): Promise<void> {
  // Re-read so settings saved while the digest was being sent are kept
  const latest = await loadDigestConfig(deps);
  await deps.storage.setSetting(
    DIGEST_CONFIG_SETTING_KEY,
    JSON.stringify({ ...latest, lastSentAt: now }),
    now,
  );
}

/** Called on every scheduler tick; sends when enabled, due, and a channel is configured. */
export async function runScheduledDigest(deps: DigestDeps & Pick<ServerDeps, 'now'>): Promise<boolean> {
  if (deps.demoMode) return false;
  const now = deps.now ? deps.now() : Date.now();
  const config = await loadDigestConfig(deps);
  if (!config.enabled) return false;
  if (config.lastSentAt !== null && now - config.lastSentAt < cadenceDays(config) * DAY_MS) {
    return false;
  }
  if (!hasNotificationChannel(await loadAlertConfig(deps))) return false;

  // One attempt per hour: prevents overlapping cron runs from double-sending and
  // a broken channel from being retried every minute
  const slot = await deps.storage.consumeRateLimit('digest:scheduled', 1, FAILED_SEND_RETRY_MS, now);
  if (!slot.allowed) return false;

  const { delivered } = await sendDigest(deps, config, now);
  if (delivered.length === 0) return false;
  await markDigestSent(deps, now);
  return true;
}
