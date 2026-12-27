import { useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  Info,
  Send,
  Sliders,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import type {
  AlertConfig,
  AlertRecord,
  AlertSeverity,
  DigestConfig,
  TelemetryDigest,
} from '../types';
import { formatDateTime } from '../utils/format';
import { TelegramSettings } from './TelegramSettings';

interface AlertsViewProps {
  onAlertsChanged: () => void;
}

export function AlertsView({ onAlertsChanged }: AlertsViewProps) {
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [config, setConfig] = useState<AlertConfig>({
    lowSocThreshold: 20,
    tpmsMinBar: 2.5,
    notifyUnlockedParked: true,
    notifyClosureOpen: true,
    notifySoftwareUpdate: true,
    notifyChargeComplete: true,
    notifyChargeStopped: true,
    webhookUrl: '',
    ntfyUrl: 'https://ntfy.sh',
    ntfyTopic: '',
    telegramChatId: '',
  });
  const [telegramToken, setTelegramToken] = useState('');
  const [showUnackOnly, setShowUnackOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // WP-24 Weekly/Monthly Telemetry Digest
  const [digestCfg, setDigestCfg] = useState<DigestConfig>({
    enabled: false,
    cadence: 'weekly',
    lastSentAt: null,
  });
  const [digestBusy, setDigestBusy] = useState(false);
  const [digestPreview, setDigestPreview] = useState<TelemetryDigest[] | null>(null);

  async function loadAll(unackOnly = showUnackOnly) {
    setLoading(true);
    setError(null);
    try {
      const [alertsRes, cfgRes, digRes] = await Promise.all([
        api.listAlerts(undefined, unackOnly),
        api.getAlertConfig(),
        api.getDigestConfig().catch(() => null),
      ]);
      setAlerts(alertsRes.alerts);
      setConfig({
        ...cfgRes.config,
        webhookUrl: cfgRes.config.webhookUrl ?? '',
        ntfyUrl: cfgRes.config.ntfyUrl ?? 'https://ntfy.sh',
        ntfyTopic: cfgRes.config.ntfyTopic ?? '',
        telegramChatId: cfgRes.config.telegramChatId ?? '',
      });
      if (digRes) {
        setDigestCfg(digRes.config);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load alerts');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll(showUnackOnly);
  }, [showUnackOnly]);

  async function handleAcknowledge(id: string) {
    setError(null);
    try {
      await api.acknowledgeAlert(id);
      setAlerts((prev) =>
        prev
          .map((a) => (a.id === id ? { ...a, acknowledged: true, acknowledgedAt: Date.now() } : a))
          .filter((a) => !showUnackOnly || !a.acknowledged),
      );
      onAlertsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to acknowledge alert');
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      const res = await api.updateAlertConfig({
        lowSocThreshold: Number(config.lowSocThreshold),
        tpmsMinBar: Number(config.tpmsMinBar),
        notifyUnlockedParked: config.notifyUnlockedParked,
        notifyClosureOpen: config.notifyClosureOpen,
        notifySoftwareUpdate: config.notifySoftwareUpdate,
        notifyChargeComplete: config.notifyChargeComplete,
        notifyChargeStopped: config.notifyChargeStopped,
        webhookUrl: config.webhookUrl?.trim() || '',
        ntfyUrl: config.ntfyUrl?.trim() || '',
        ntfyTopic: config.ntfyTopic?.trim() || '',
        telegramChatId: config.telegramChatId?.trim() || '',
        // Left out when empty, so the saved token is kept
        telegramBotToken: telegramToken.trim() || undefined,
      });
      setConfig({
        ...res.config,
        webhookUrl: res.config.webhookUrl ?? '',
        ntfyUrl: res.config.ntfyUrl ?? 'https://ntfy.sh',
        ntfyTopic: res.config.ntfyTopic ?? '',
        telegramChatId: res.config.telegramChatId ?? '',
      });
      setTelegramToken('');
      setNotice('Alert thresholds and notification channels saved.');
      setTimeout(() => setNotice(null), 3000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save alert configuration');
    } finally {
      setSaving(false);
    }
  }

  async function handleRemoveTelegram() {
    setNotice(null);
    setError(null);
    try {
      await api.updateAlertConfig({ telegramBotToken: null, telegramChatId: '' });
      // Other unsaved changes in the form are kept
      setConfig((c) => ({ ...c, telegramBotTokenSet: false, telegramChatId: '' }));
      setTelegramToken('');
      setNotice('Telegram removed.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to remove Telegram');
    }
  }

  async function handleSendTest() {
    setTesting(true);
    setNotice(null);
    setError(null);
    try {
      const res = await api.sendTestAlert();
      setAlerts((prev) => [res.alert, ...prev]);
      onAlertsChanged();
      setNotice(
        res.delivered.length > 0
          ? `Test alert logged & dispatched via: ${res.delivered.join(', ')}.`
          : res.failed.length > 0
            ? 'Test alert logged in-app.'
            : 'Test alert logged in-app (save a webhook, ntfy topic or Telegram bot to test external push).',
      );
      if (res.failed.length > 0) {
        setError(`Could not send via ${res.failed.join(', ')}. Check those settings and try again.`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to send test alert');
    } finally {
      setTesting(false);
    }
  }

  async function handleSaveDigest(e: React.FormEvent) {
    e.preventDefault();
    setDigestBusy(true);
    setError(null);
    try {
      const res = await api.updateDigestConfig({
        enabled: digestCfg.enabled,
        cadence: digestCfg.cadence,
      });
      setDigestCfg(res.config);
      setNotice('Telemetry digest schedule saved.');
      setTimeout(() => setNotice(null), 3000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save digest settings');
    } finally {
      setDigestBusy(false);
    }
  }

  async function handleSendDigestNow() {
    setDigestBusy(true);
    setError(null);
    try {
      const res = await api.sendDigestNow();
      setDigestPreview(res.digests);
      setDigestCfg((prev) => ({ ...prev, lastSentAt: Date.now() }));
      setNotice(
        `Digest generated (${res.digests.length} vehicle${res.digests.length === 1 ? '' : 's'}). Delivered via: ${res.delivered.join(', ') || 'in-app preview'}.`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to send digest');
    } finally {
      setDigestBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-100">
            Alerts &amp; Notifications
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Proactive telemetry anomaly alerts with optional webhook, ntfy and Telegram delivery.
          </p>
        </div>
        <button
          type="button"
          onClick={handleSendTest}
          disabled={testing}
          className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer shrink-0"
        >
          <Send className="w-3.5 h-3.5 text-emerald-400" />
          {testing ? 'Sending…' : 'Send Test Alert'}
        </button>
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      {notice && (
        <div className="text-xs text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 rounded-xl px-4 py-2.5 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Alert Feed */}
        <div className="xl:col-span-7 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <Bell className="w-4 h-4 text-emerald-400" />
              Alert Feed ({alerts.length})
            </h2>
            <label className="inline-flex items-center gap-2 text-xs text-zinc-400 cursor-pointer">
              <input
                type="checkbox"
                checked={showUnackOnly}
                onChange={(e) => setShowUnackOnly(e.target.checked)}
                className="rounded border-zinc-700 accent-emerald-500"
              />
              <span>Unacknowledged only</span>
            </label>
          </div>

          {loading ? (
            <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-xs text-zinc-400">
              Loading alerts…
            </div>
          ) : alerts.length === 0 ? (
            <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-500/60 mx-auto" />
              <div className="text-sm font-medium text-zinc-300">All clear!</div>
              <div className="text-xs text-zinc-500">
                No {showUnackOnly ? 'unacknowledged ' : ''}alerts found. Click “Send Test Alert” to verify notifications.
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {alerts.map((a) => (
                <div
                  key={a.id}
                  className={`p-4 rounded-2xl border transition ${
                    a.acknowledged
                      ? 'bg-zinc-900/40 border-zinc-800/70 opacity-75'
                      : 'bg-zinc-900/90 border-zinc-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <SeverityBadge severity={a.severity} />
                        <span className="text-sm font-semibold text-zinc-100">{a.title}</span>
                      </div>
                      <p className="text-xs text-zinc-300 leading-relaxed">{a.message}</p>
                      <div className="text-[11px] text-zinc-500 flex items-center gap-2">
                        <span>{formatDateTime(a.createdAt)}</span>
                        <span>•</span>
                        <span className="font-mono">{a.type}</span>
                      </div>
                    </div>

                    {a.acknowledged ? (
                      <span className="text-[11px] text-zinc-500 inline-flex items-center gap-1 shrink-0">
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                        Acked
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleAcknowledge(a.id)}
                        className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-200 transition cursor-pointer shrink-0"
                      >
                        Acknowledge
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Configuration Panel */}
        <div className="xl:col-span-5">
          <form
            onSubmit={handleSaveConfig}
            className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4"
          >
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <Sliders className="w-4 h-4 text-emerald-400" />
              Thresholds &amp; Notifiers
            </h2>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Low SoC Alert (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={config.lowSocThreshold}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, lowSocThreshold: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  TPMS Min Pressure (bar)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.1"
                  value={config.tpmsMinBar}
                  onChange={(e) => setConfig((c) => ({ ...c, tpmsMinBar: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <label className="flex items-center justify-between gap-2 text-xs text-zinc-300 cursor-pointer">
                <span>Notify if vehicle is parked &amp; unlocked</span>
                <input
                  type="checkbox"
                  checked={config.notifyUnlockedParked}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, notifyUnlockedParked: e.target.checked }))
                  }
                  className="accent-emerald-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-zinc-300 cursor-pointer">
                <span>Notify if door/window/trunk left open</span>
                <input
                  type="checkbox"
                  checked={config.notifyClosureOpen}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, notifyClosureOpen: e.target.checked }))
                  }
                  className="accent-emerald-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-zinc-300 cursor-pointer">
                <span>Notify on software update available</span>
                <input
                  type="checkbox"
                  checked={config.notifySoftwareUpdate}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, notifySoftwareUpdate: e.target.checked }))
                  }
                  className="accent-emerald-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-zinc-300 cursor-pointer">
                <span>Notify when charging is complete</span>
                <input
                  type="checkbox"
                  checked={config.notifyChargeComplete}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, notifyChargeComplete: e.target.checked }))
                  }
                  className="accent-emerald-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-zinc-300 cursor-pointer">
                <span>Notify if charging stops before the limit</span>
                <input
                  type="checkbox"
                  checked={config.notifyChargeStopped}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, notifyChargeStopped: e.target.checked }))
                  }
                  className="accent-emerald-500"
                />
              </label>
            </div>

            <div className="space-y-3 pt-3 border-t border-zinc-800">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Webhook URL (Slack / Discord / Home Assistant)
                </label>
                <input
                  type="url"
                  value={config.webhookUrl ?? ''}
                  onChange={(e) => setConfig((c) => ({ ...c, webhookUrl: e.target.value }))}
                  placeholder="https://hooks.example.com/telemetry"
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    ntfy Server URL
                  </label>
                  <input
                    type="url"
                    value={config.ntfyUrl ?? ''}
                    onChange={(e) => setConfig((c) => ({ ...c, ntfyUrl: e.target.value }))}
                    placeholder="https://ntfy.sh"
                    className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">ntfy Topic</label>
                  <input
                    type="text"
                    value={config.ntfyTopic ?? ''}
                    onChange={(e) => setConfig((c) => ({ ...c, ntfyTopic: e.target.value }))}
                    placeholder="my-ev-alerts"
                    className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
              <TelegramSettings
                token={telegramToken}
                tokenSaved={Boolean(config.telegramBotTokenSet)}
                chatId={config.telegramChatId ?? ''}
                onToken={setTelegramToken}
                onChatId={(telegramChatId) => setConfig((c) => ({ ...c, telegramChatId }))}
                onRemove={handleRemoveTelegram}
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
            >
              {saving ? 'Saving Configuration…' : 'Save Alert Configuration'}
            </button>
          </form>

          {/* WP-24: Weekly / Monthly Telemetry Digest */}
          <form
            onSubmit={handleSaveDigest}
            className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4 mt-5"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-cyan-400" />
                Weekly / Monthly Telemetry Digest
              </h2>
              {digestCfg.lastSentAt && (
                <span className="text-[11px] text-zinc-500">
                  Last: {formatDateTime(digestCfg.lastSentAt)}
                </span>
              )}
            </div>

            <label className="flex items-center justify-between gap-2 text-xs text-zinc-300 cursor-pointer">
              <span>Enable scheduled telemetry summary digests</span>
              <input
                type="checkbox"
                checked={digestCfg.enabled}
                onChange={(e) => setDigestCfg((d) => ({ ...d, enabled: e.target.checked }))}
                className="accent-emerald-500"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              {(['weekly', 'monthly'] as const).map((cad) => (
                <button
                  key={cad}
                  type="button"
                  onClick={() => setDigestCfg((d) => ({ ...d, cadence: cad }))}
                  className={`py-2 px-3 rounded-xl text-xs font-medium capitalize border transition cursor-pointer ${
                    digestCfg.cadence === cad
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                  }`}
                >
                  {cad}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={digestBusy}
                className="flex-1 py-2 px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer"
              >
                Save Schedule
              </button>
              <button
                type="button"
                disabled={digestBusy}
                onClick={handleSendDigestNow}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Send Digest Now
              </button>
            </div>

            {digestPreview && digestPreview.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-zinc-800">
                <div className="text-[11px] font-medium text-zinc-400">Latest Digest Preview</div>
                {digestPreview.map((d, idx) => (
                  <div
                    key={d.vehicleId ?? idx}
                    className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3 space-y-1 text-xs"
                  >
                    <div className="font-semibold text-emerald-300">{d.title}</div>
                    <div className="text-zinc-300 leading-relaxed">{d.message}</div>
                  </div>
                ))}
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}

function SeverityBadge({ severity }: { severity: AlertSeverity }) {
  if (severity === 'critical') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
        <AlertOctagon className="w-3 h-3" />
        Critical
      </span>
    );
  }
  if (severity === 'warning') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
        <AlertTriangle className="w-3 h-3" />
        Warning
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
      <Info className="w-3 h-3" />
      Info
    </span>
  );
}
