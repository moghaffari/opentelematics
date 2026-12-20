import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  DollarSign,
  Gauge,
  PauseCircle,
  ShieldCheck,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import type { BudgetResponse, BudgetStatusLevel, PollingProfileId, Vehicle } from '../types';
import { formatDateShort, formatNumber } from '../utils/format';

interface BudgetViewProps {
  vehicle: Vehicle | null;
  onRefreshVehicles: () => Promise<void>;
}

const PROFILE_META: Record<
  Exclude<PollingProfileId, 'custom'>,
  { title: string; subtitle: string; driving: string; charging: string }
> = {
  frugal: {
    title: 'Frugal',
    subtitle: 'Stays well inside the $10/mo Fleet API credit',
    driving: 'Every 2 min',
    charging: 'Every 5 min',
  },
  balanced: {
    title: 'Balanced',
    subtitle: 'Good route resolution with moderate API spend',
    driving: 'Every 60 sec',
    charging: 'Every 2 min',
  },
  detailed: {
    title: 'Detailed',
    subtitle: 'High-resolution GPS polylines & live charging',
    driving: 'Every 30 sec',
    charging: 'Every 60 sec',
  },
};

export function BudgetView({ vehicle, onRefreshVehicles }: BudgetViewProps) {
  const [data, setData] = useState<BudgetResponse | null>(null);
  const [hardCap, setHardCap] = useState<number>(10);
  const [selectedProfile, setSelectedProfile] = useState<PollingProfileId>('frugal');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getBudget('tesla-fleet')
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setHardCap(res.config.monthlyHardCapUsd);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Failed to load budget');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (vehicle) {
      setSelectedProfile(vehicle.pollingProfile);
    }
  }, [vehicle?.id, vehicle?.pollingProfile]);

  async function handleSave(nextProfile?: PollingProfileId) {
    setSaving(true);
    setSavedMsg(false);
    setError(null);
    const profileToSave = nextProfile ?? selectedProfile;
    try {
      const res = await api.updateBudget({
        monthlyHardCapUsd: hardCap,
        ...(vehicle ? { vehicleId: vehicle.id, pollingProfile: profileToSave } : {}),
      });
      setData((prev) => (prev ? { ...prev, config: res.config, status: res.status } : prev));
      setSelectedProfile(profileToSave);
      await onRefreshVehicles();
      setSavedMsg(true);
      setTimeout(() => setSavedMsg(false), 2500);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save budget settings');
    } finally {
      setSaving(false);
    }
  }

  if (loading || !data) {
    return (
      <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-xs text-zinc-400">
        {loading ? 'Loading Cost Governor metrics…' : error ?? 'Unable to load budget data.'}
      </div>
    );
  }

  const { status, config, estimates } = data;
  const pct = Math.min(100, Math.max(0, status.capUtilizationPct));

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-100">
            API Budget &amp; Cost Governor
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Automatically degrades or pauses polling before exceeding your monthly Fleet API budget cap.
          </p>
        </div>
        <BudgetLevelBadge level={status.level} />
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      {/* MTD Spend & Progress */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <div className="text-xs text-zinc-400">Month-to-Date Spend</div>
            <div className="text-2xl font-bold text-zinc-100 mt-0.5">
              ${formatNumber(status.mtdSpendUsd, 2)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5">
              of ${formatNumber(config.monthlyHardCapUsd, 2)} hard cap (${formatNumber(config.monthlyCreditUsd, 2)} credit)
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">Projected End-of-Month</div>
            <div
              className={`text-2xl font-bold mt-0.5 ${
                status.eomProjectedUsd > config.monthlyHardCapUsd ? 'text-amber-400' : 'text-emerald-400'
              }`}
            >
              ${formatNumber(status.eomProjectedUsd, 2)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5">
              Cycle: {formatDateShort(status.periodStart)} → {formatDateShort(status.periodEnd)}
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">Remaining Monthly Credit</div>
            <div className="text-2xl font-bold text-cyan-400 mt-0.5">
              ${formatNumber(status.remainingCreditUsd, 2)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5">
              Polling multiplier:{' '}
              {Number.isFinite(status.pollingMultiplier) ? `${status.pollingMultiplier}x` : 'Paused'}
            </div>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-400">Hard Cap Utilization</span>
            <span className="font-mono font-semibold text-zinc-200">{formatNumber(pct, 1)}%</span>
          </div>
          <div className="w-full h-3 rounded-full bg-zinc-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                status.level === 'paused'
                  ? 'bg-rose-500'
                  : status.level === 'degraded'
                    ? 'bg-amber-500'
                    : status.level === 'warning'
                      ? 'bg-yellow-400'
                      : 'bg-emerald-500'
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {/* API Calls Breakdown */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-zinc-800">
          <CallCountBox label="vehicle_data" count={status.callsByType.vehicle_data ?? 0} />
          <CallCountBox label="vehicle_list (free)" count={status.callsByType.vehicle_list ?? 0} />
          <CallCountBox label="stream_signal" count={status.callsByType.stream_signal ?? 0} />
          <CallCountBox label="wake_up (disabled)" count={status.callsByType.wake_up ?? 0} />
        </div>
      </div>

      {/* Polling Profile Picker */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <Gauge className="w-4 h-4 text-emerald-400" />
            Polling Profile {vehicle ? `for ${vehicle.displayName}` : ''}
          </h2>
          {savedMsg && (
            <span className="text-xs text-emerald-400 inline-flex items-center gap-1">
              <Check className="w-3.5 h-3.5" />
              Saved
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {(['frugal', 'balanced', 'detailed'] as const).map((profileId) => {
            const meta = PROFILE_META[profileId];
            const est = estimates[profileId];
            const active = selectedProfile === profileId;
            return (
              <button
                key={profileId}
                type="button"
                disabled={saving}
                onClick={() => handleSave(profileId)}
                className={`text-left p-4 rounded-2xl border transition cursor-pointer ${
                  active
                    ? 'bg-emerald-500/10 border-emerald-500/45'
                    : 'bg-zinc-900/80 border-zinc-800 hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-zinc-100">{meta.title}</span>
                  <span
                    className={`text-xs font-mono font-semibold px-2 py-0.5 rounded-full ${
                      est.withinCredit
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    ~${formatNumber(est.estimatedMonthlyCostUsd, 2)}/mo
                  </span>
                </div>
                <p className="text-xs text-zinc-400 mt-1.5">{meta.subtitle}</p>
                <div className="mt-3 pt-3 border-t border-zinc-800/80 grid grid-cols-2 gap-2 text-[11px] text-zinc-400">
                  <div>
                    Driving: <strong className="text-zinc-200">{meta.driving}</strong>
                  </div>
                  <div>
                    Charging: <strong className="text-zinc-200">{meta.charging}</strong>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Monthly Hard Budget Cap Control */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <DollarSign className="w-4 h-4 text-emerald-400" />
              Monthly Hard Budget Cap
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Polling warns at {config.warningThresholdPct}%, degrades at {config.degradeThresholdPct}%, and
              pauses at {config.pauseThresholdPct}% of this cap.
            </p>
          </div>
          <span className="text-xl font-mono font-bold text-emerald-400">
            ${formatNumber(hardCap, 2)}
          </span>
        </div>

        <input
          type="range"
          min={2}
          max={50}
          step={1}
          value={hardCap}
          onChange={(e) => setHardCap(Number(e.target.value))}
          className="w-full accent-emerald-500 cursor-pointer"
        />

        <div className="flex items-center justify-between text-[11px] text-zinc-500">
          <span>$2 (Ultra-strict)</span>
          <span>$10 (Default free credit)</span>
          <span>$50</span>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave()}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
          >
            {saving ? 'Updating Cap…' : 'Save Hard Budget Cap'}
          </button>
        </div>
      </div>
    </div>
  );
}

function BudgetLevelBadge({ level }: { level: BudgetStatusLevel }) {
  const map: Record<BudgetStatusLevel, { label: string; cls: string; icon: typeof ShieldCheck }> = {
    ok: {
      label: 'Budget Healthy',
      cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
      icon: ShieldCheck,
    },
    warning: {
      label: 'Budget Warning',
      cls: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/30',
      icon: AlertTriangle,
    },
    degraded: {
      label: 'Polling Degraded (2x)',
      cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
      icon: Activity,
    },
    paused: {
      label: 'Polling Paused',
      cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
      icon: PauseCircle,
    },
  };
  const cfg = map[level];
  const Icon = cfg.icon;
  return (
    <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${cfg.cls}`}>
      <Icon className="w-3.5 h-3.5" />
      {cfg.label}
    </span>
  );
}

function CallCountBox({ label, count }: { label: string; count: number }) {
  return (
    <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl px-3 py-2">
      <div className="text-[10px] font-mono text-zinc-500 truncate">{label}</div>
      <div className="text-sm font-bold text-zinc-200 mt-0.5">{count.toLocaleString()}</div>
    </div>
  );
}
