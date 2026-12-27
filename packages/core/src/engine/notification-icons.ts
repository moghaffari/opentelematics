import type { NotificationPayload } from '../ports/storage.js';

interface NotificationIcon {
  emoji: string;
  /** An emoji name ntfy knows; it shows unknown names as plain text. */
  ntfyTag: string;
}

const BY_CODE: Record<string, NotificationIcon> = {
  low_soc: { emoji: '🪫', ntfyTag: 'warning' },
  unlocked_parked: { emoji: '🔓', ntfyTag: 'unlock' },
  closure_open: { emoji: '🚪', ntfyTag: 'door' },
  tpms_low: { emoji: '🛞', ntfyTag: 'warning' },
  software_update: { emoji: '⬆️', ntfyTag: 'arrow_up' },
  charge_complete: { emoji: '🔋', ntfyTag: 'battery' },
  charge_stopped: { emoji: '🔌', ntfyTag: 'electric_plug' },
  budget_warning: { emoji: '💰', ntfyTag: 'moneybag' },
  budget_paused: { emoji: '💸', ntfyTag: 'money_with_wings' },
  telemetry_digest: { emoji: '📊', ntfyTag: 'bar_chart' },
  test_alert: { emoji: '🔔', ntfyTag: 'bell' },
};

const BY_SEVERITY: Record<NotificationPayload['severity'], NotificationIcon> = {
  info: { emoji: 'ℹ️', ntfyTag: 'information_source' },
  warning: { emoji: '⚠️', ntfyTag: 'warning' },
  critical: { emoji: '🚨', ntfyTag: 'rotating_light' },
};

export function notificationIcon({
  code,
  severity,
}: Pick<NotificationPayload, 'code' | 'severity'>): NotificationIcon {
  return (code ? BY_CODE[code] : undefined) ?? BY_SEVERITY[severity];
}
