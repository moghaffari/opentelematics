import {
  NtfyNotifier,
  TelegramNotifier,
  WebhookNotifier,
  decryptAesGcm,
  type AlertConfig,
  type AlertRecord,
  type AlertSeverity,
  type NotificationPayload,
  type Notifier,
} from '@opentelematics/core';
import type { ServerDeps } from './types.js';

export const NTFY_TOPIC_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** A condition that stays active is re-sent at most this often. */
export const ALERT_REMINDER_MS = 24 * 60 * 60_000;

type DeliveryDeps = Pick<ServerDeps, 'encryptionKey'> &
  Partial<Pick<ServerDeps, 'demoMode' | 'fetchImpl'>>;
type NotifyDeps = Pick<ServerDeps, 'storage'> & DeliveryDeps;

type ChannelId = 'webhook' | 'ntfy' | 'telegram';

export function configuredChannels(config: AlertConfig): ChannelId[] {
  const channels: ChannelId[] = [];
  if (config.webhookUrl) channels.push('webhook');
  if (config.ntfyTopic && NTFY_TOPIC_RE.test(config.ntfyTopic)) channels.push('ntfy');
  if (config.telegramBotTokenEncrypted && config.telegramChatId) channels.push('telegram');
  return channels;
}

export function hasNotificationChannel(config: AlertConfig): boolean {
  return configuredChannels(config).length > 0;
}

/**
 * Sends to the configured channels (or only those in `only`) and returns the ones that
 * succeeded. Never throws, so a broken webhook cannot interrupt polling. Demo Mode never
 * makes outbound requests ([HIGH-01]).
 */
export async function deliverNotification(
  deps: DeliveryDeps,
  config: AlertConfig,
  payload: NotificationPayload,
  only?: readonly ChannelId[],
): Promise<string[]> {
  if (deps.demoMode) return ['simulated'];
  const { fetchImpl } = deps;

  // Notifier constructors validate the outbound URL and may throw
  const create = async (channel: ChannelId): Promise<Notifier> => {
    switch (channel) {
      case 'webhook':
        return new WebhookNotifier({ url: config.webhookUrl!, fetchImpl });
      case 'ntfy':
        return new NtfyNotifier({ baseUrl: config.ntfyUrl, topic: config.ntfyTopic!, fetchImpl });
      case 'telegram':
        return new TelegramNotifier({
          botToken: await decryptAesGcm(config.telegramBotTokenEncrypted!, deps.encryptionKey),
          chatId: config.telegramChatId!,
          fetchImpl,
        });
    }
  };

  const results = await Promise.all(
    configuredChannels(config)
      .filter((channel) => !only || only.includes(channel))
      .map(async (channel) => {
        try {
          await (await create(channel)).send(payload);
          return channel;
        } catch (err) {
          // Log no message text: it could hold the URL, topic or token, which can be secrets
          console.warn(
            `[opentelematics] ${channel} notification failed:`,
            err instanceof Error ? err.name : 'unknown error',
          );
          return null;
        }
      }),
  );
  return results.filter((id): id is ChannelId => id !== null);
}

const SEVERITY_RANK: Record<AlertSeverity, number> = { info: 0, warning: 1, critical: 2 };

/**
 * How long a cleared condition must stay quiet before it can notify again. Measured values
 * hover around their threshold for hours; a door or lock changing state is always a new event.
 */
const RENOTIFY_GAP_MS: Partial<Record<AlertRecord['type'], number>> = {
  low_soc: 12 * 60 * 60_000,
  tpms_low: 12 * 60 * 60_000,
  budget_warning: 24 * 60 * 60_000,
  // Solar and load-balanced chargers stop and start often
  charge_complete: 60 * 60_000,
  charge_stopped: 60 * 60_000,
};
const DEFAULT_RENOTIFY_GAP_MS = 10 * 60_000;

interface SentAlert {
  at: number;
  severity: AlertSeverity;
  /** Affected parts, e.g. which door or tyre. */
  parts: string[];
}
type SentByChannel = Partial<Record<ChannelId, Partial<Record<AlertRecord['type'], SentAlert>>>>;

/** Alerts that happen once. Unlike a lasting condition, the next poll does not raise them again. */
const ONE_TIME_ALERTS: ReadonlySet<AlertRecord['type']> = new Set(['charge_complete', 'charge_stopped']);
/** How long an undelivered one-time alert is retried; after that it is old news. */
const RETRY_ONE_TIME_MS = 6 * 60 * 60_000;

interface NotifiedState extends SentByChannel {
  /** One-time alerts that still have to reach at least one channel. */
  pending?: AlertRecord[];
}

function affectedParts(alert: AlertRecord): string[] {
  try {
    const meta = JSON.parse(alert.metadataJson ?? '{}') as {
      openParts?: string[];
      lowTires?: Array<{ tire: string }>;
    };
    return [...(meta.openParts ?? []), ...(meta.lowTires ?? []).map((t) => t.tire)];
  } catch {
    return [];
  }
}

function isDue(alert: AlertRecord, last: SentAlert | undefined, now: number): boolean {
  return (
    !last ||
    SEVERITY_RANK[alert.severity] > SEVERITY_RANK[last.severity] ||
    affectedParts(alert).some((part) => !last.parts.includes(part)) ||
    now - last.at >= ALERT_REMINDER_MS
  );
}

/**
 * Pushes alerts for one vehicle. Rules run on every snapshot, so a lasting condition yields an
 * alert each poll: each channel gets it only when it is new, gets worse, affects another part,
 * or is due a daily reminder. `currentAlerts` must hold every alert of the latest snapshot.
 */
export async function notifyVehicleAlerts(
  deps: NotifyDeps,
  vehicle: { id: string; displayName: string },
  currentAlerts: readonly AlertRecord[],
  config: AlertConfig,
  now: number,
): Promise<void> {
  const channels = configuredChannels(config);
  if (deps.demoMode || channels.length === 0) return;

  const key = `alerts.notified.${vehicle.id}`;
  const stored = await deps.storage.getSetting(key);
  let previous: NotifiedState = {};
  try {
    previous = stored ? ((JSON.parse(stored.valueJson) as NotifiedState | null) ?? {}) : {};
  } catch {
    // Corrupt state: treat everything as new
  }

  const currentTypes = new Set(currentAlerts.map((a) => a.type));
  const retries = (previous.pending ?? []).filter(
    (a) => !currentTypes.has(a.type) && now - a.createdAt < RETRY_ONE_TIME_MS,
  );
  const activeAlerts = [...currentAlerts, ...retries];
  const activeTypes = new Set(activeAlerts.map((a) => a.type));
  const pending: AlertRecord[] = [];
  const next: NotifiedState = {};
  for (const channel of channels) {
    const entries = Object.entries(previous[channel] ?? {}) as Array<
      [AlertRecord['type'], SentAlert]
    >;
    // Forget cleared conditions once their quiet gap is over, so they can notify again
    next[channel] = Object.fromEntries(
      entries.filter(
        ([type, last]) =>
          activeTypes.has(type) ||
          now - last.at < (RENOTIFY_GAP_MS[type] ?? DEFAULT_RENOTIFY_GAP_MS),
      ),
    );
  }

  for (const alert of activeAlerts) {
    const due = channels.filter((channel) => isDue(alert, next[channel]![alert.type], now));
    if (due.length === 0) continue;
    const delivered = await deliverNotification(
      deps,
      config,
      {
        title: alert.title,
        body: `${vehicle.displayName}: ${alert.message}`,
        severity: alert.severity,
        code: alert.type,
      },
      due,
    );
    for (const channel of due) {
      if (!delivered.includes(channel)) continue;
      next[channel]![alert.type] = {
        at: now,
        severity: alert.severity,
        parts: affectedParts(alert),
      };
    }
    if (ONE_TIME_ALERTS.has(alert.type) && due.some((channel) => !delivered.includes(channel))) {
      pending.push(alert);
    }
  }
  if (pending.length > 0) next.pending = pending;

  const nextJson = JSON.stringify(next);
  if (nextJson !== stored?.valueJson) {
    await deps.storage.setSetting(key, nextJson, now);
  }
}
