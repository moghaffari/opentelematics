import { useEffect, useRef, useState } from 'react';
import { Check, Gauge } from 'lucide-react';
import { api, ApiError } from '../api/client';
import type {
  MonthlyCostEstimate,
  PollingChoice,
  PollingIntervals,
  PollingOverview,
  Vehicle,
} from '../types';
import { formatNumber } from '../utils/format';

interface PollingSettingsProps {
  vehicle: Vehicle | null;
  monthlyHardCapUsd: number;
  onSaved: () => Promise<void>;
}

const DEFAULT_SCOPE = 'default';

const PRESET_META: Record<string, { title: string; subtitle: string }> = {
  frugal: { title: 'Frugal', subtitle: 'Lowest cost' },
  balanced: { title: 'Balanced', subtitle: 'Better routes at moderate cost' },
  detailed: { title: 'Detailed', subtitle: 'Detailed routes and charging curves' },
};

const INTERVAL_FIELDS: Array<{ key: keyof PollingIntervals; label: string; options: number[] }> = [
  { key: 'drivingIntervalSec', label: 'While driving', options: [10, 20, 30, 60, 120, 300, 600] },
  {
    key: 'chargingIntervalSec',
    label: 'While charging',
    options: [10, 30, 60, 120, 300, 600, 1800, 3600],
  },
  {
    key: 'parkedCheckIntervalSec',
    label: 'Parked but awake',
    options: [900, 1200, 1800, 3600, 7200],
  },
];

function formatInterval(sec: number): string {
  if (sec < 60) return `${sec} sec`;
  if (sec < 3600) return `${formatNumber(sec / 60, sec % 60 ? 1 : 0)} min`;
  const hours = sec / 3600;
  return `${formatNumber(hours, Number.isInteger(hours) ? 0 : 1)} ${hours === 1 ? 'hour' : 'hours'}`;
}

export function PollingSettings({ vehicle, monthlyHardCapUsd, onSaved }: PollingSettingsProps) {
  const [overview, setOverview] = useState<PollingOverview | null>(null);
  const [scope, setScope] = useState<string>(vehicle?.id ?? DEFAULT_SCOPE);
  /** Unsaved custom intervals; `null` while a saved choice is shown. */
  const [draft, setDraft] = useState<PollingIntervals | null>(null);
  const [draftEstimate, setDraftEstimate] = useState<MonthlyCostEstimate | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    api
      .getPolling()
      .then((res) => {
        if (!cancelled) setOverview(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load polling settings');
        }
      });
    return () => {
      cancelled = true;
      window.clearTimeout(savedTimer.current);
    };
  }, []);

  useEffect(() => {
    setScope(vehicle?.id ?? DEFAULT_SCOPE);
    setDraft(null);
  }, [vehicle?.id]);

  useEffect(() => {
    setDraftEstimate(null);
    if (!draft) return;
    let cancelled = false;
    api
      .estimatePolling({ profile: 'custom', ...draft })
      .then((res) => {
        if (!cancelled) setDraftEstimate(res.estimate);
      })
      .catch(() => {
        // The estimate is optional; saving reports real validation errors
      });
    return () => {
      cancelled = true;
    };
  }, [draft]);

  if (!overview) {
    return (
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 text-xs text-zinc-400">
        {error ?? 'Loading polling settings…'}
      </div>
    );
  }

  const car = overview.vehicles.find((v) => v.vehicleId === scope) ?? null;
  const current = car ?? overview.default;
  const usesDefault = car?.usesDefault ?? false;
  const customSelected = draft !== null || (!usesDefault && current.choice.profile === 'custom');
  const intervals: PollingIntervals = draft ?? current.config;
  const allCarsUsd = overview.vehicles.reduce(
    (sum, v) => sum + v.estimate.estimatedMonthlyCostUsd,
    0,
  );

  async function save(choice: PollingChoice | null) {
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const next = !car
        ? await api.setDefaultPolling(choice!)
        : choice
          ? await api.setVehiclePolling(car.vehicleId, choice)
          : await api.resetVehiclePolling(car.vehicleId);
      setOverview(next);
      setDraft(null);
      setSaved(true);
      window.clearTimeout(savedTimer.current);
      savedTimer.current = window.setTimeout(() => setSaved(false), 2500);
      await onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save polling settings');
    } finally {
      setSaving(false);
    }
  }

  const cardClass = (active: boolean) =>
    `text-left p-4 rounded-2xl border transition cursor-pointer disabled:opacity-60 ${
      active
        ? 'bg-emerald-500/10 border-emerald-500/45'
        : 'bg-zinc-900/80 border-zinc-800 hover:border-zinc-700'
    }`;

  return (
    <section className="space-y-3" aria-labelledby="polling-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="polling-heading"
          className="text-sm font-semibold text-zinc-100 flex items-center gap-2"
        >
          <Gauge className="w-4 h-4 text-emerald-400" />
          Update frequency
        </h2>
        <div className="flex items-center gap-3">
          <span role="status" className="text-xs text-emerald-400 inline-flex items-center gap-1">
            {saved && (
              <>
                <Check className="w-3.5 h-3.5" />
                Saved
              </>
            )}
          </span>
          <label className="text-xs text-zinc-400 inline-flex items-center gap-2">
            Settings for
            <select
              value={car ? scope : DEFAULT_SCOPE}
              onChange={(e) => {
                setScope(e.target.value);
                setDraft(null);
                setError(null);
              }}
              className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
            >
              <option value={DEFAULT_SCOPE}>Default for all cars</option>
              {overview.vehicles.map((v) => (
                <option key={v.vehicleId} value={v.vehicleId}>
                  {v.displayName}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5"
        >
          {error}
        </div>
      )}

      {car?.dailyRequestLimit ? (
        <p className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 text-xs text-zinc-300">
          The maker allows {car.dailyRequestLimit} requests a day for your account, so this car is
          checked about every {formatInterval(Math.round(car.config.parkedCheckIntervalSec / 60) * 60)}.
          This cannot be changed.
        </p>
      ) : (
        <>
          {car && (
            <button
              type="button"
              disabled={saving}
              aria-pressed={usesDefault && !draft}
              onClick={() => save(null)}
              className={`w-full ${cardClass(usesDefault && !draft)}`}
            >
              <span className="font-bold text-sm text-zinc-100">Use default</span>
              <span className="block text-xs text-zinc-400 mt-1">
                Driving every {formatInterval(overview.default.config.drivingIntervalSec)}, charging
                every {formatInterval(overview.default.config.chargingIntervalSec)}, parked every{' '}
                {formatInterval(overview.default.config.parkedCheckIntervalSec)}
              </span>
            </button>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {overview.presets.map(({ choice, config, estimate }) => {
              const meta = PRESET_META[choice.profile];
              const active = !draft && !usesDefault && current.choice.profile === choice.profile;
              return (
                <button
                  key={choice.profile}
                  type="button"
                  disabled={saving}
                  aria-pressed={active}
                  onClick={() => save(choice)}
                  className={cardClass(active)}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-zinc-100">{meta?.title}</span>
                    <CostBadge estimate={estimate} />
                  </span>
                  <span className="block text-xs text-zinc-400 mt-1.5">{meta?.subtitle}</span>
                  <span className="mt-3 pt-3 border-t border-zinc-800/80 block space-y-0.5 text-[11px] text-zinc-400">
                    <span className="block">
                      Driving: <strong className="text-zinc-200">{formatInterval(config.drivingIntervalSec)}</strong>
                    </span>
                    <span className="block">
                      Charging: <strong className="text-zinc-200">{formatInterval(config.chargingIntervalSec)}</strong>
                    </span>
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              disabled={saving}
              aria-pressed={customSelected}
              onClick={() =>
                setDraft({
                  drivingIntervalSec: current.config.drivingIntervalSec,
                  chargingIntervalSec: current.config.chargingIntervalSec,
                  parkedCheckIntervalSec: current.config.parkedCheckIntervalSec,
                })
              }
              className={cardClass(customSelected)}
            >
              <span className="font-bold text-sm text-zinc-100">Custom</span>
              <span className="block text-xs text-zinc-400 mt-1.5">Choose your own intervals</span>
            </button>
          </div>

          {customSelected && (
            <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {INTERVAL_FIELDS.map(({ key, label, options }) => {
                  const { min, max } = overview.limits[key];
                  const values = [...new Set([...options, intervals[key]])]
                    .filter((sec) => sec >= min && sec <= max)
                    .sort((a, b) => a - b);
                  return (
                    <label key={key} className="block text-xs text-zinc-400">
                      {label}
                      <select
                        value={intervals[key]}
                        disabled={saving}
                        onChange={(e) =>
                          setDraft({
                            drivingIntervalSec: intervals.drivingIntervalSec,
                            chargingIntervalSec: intervals.chargingIntervalSec,
                            parkedCheckIntervalSec: intervals.parkedCheckIntervalSec,
                            [key]: Number(e.target.value),
                          })
                        }
                        className="mt-1 w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 focus:outline-none focus:border-emerald-500"
                      >
                        {values.map((sec) => (
                          <option key={sec} value={sec}>
                            Every {formatInterval(sec)}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>
              <div className="flex items-center justify-end gap-3">
                {draft ? (
                  draftEstimate && <CostBadge estimate={draftEstimate} />
                ) : (
                  <CostBadge estimate={current.estimate} />
                )}
                <button
                  type="button"
                  disabled={saving || !draft}
                  onClick={() => draft && save({ profile: 'custom', ...draft })}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
                >
                  {saving ? 'Saving…' : 'Save intervals'}
                </button>
              </div>
            </div>
          )}

        </>
      )}

      <p className="text-xs text-zinc-500">
        Estimates are per car and assume 1.5 h driving, 2 h charging and 2 h parked awake a day.
        {overview.vehicles.length > 1 && allCarsUsd > 0 && ` All cars together: about $${formatNumber(allCarsUsd, 2)} a month.`}
        {overview.limits.drivingIntervalSec.min >= 60 &&
          ' This server can check at most once a minute.'}
      </p>
      {allCarsUsd > monthlyHardCapUsd && (
        <p role="note" className="text-xs text-amber-300">
          This is likely to exceed your ${formatNumber(monthlyHardCapUsd, 2)} cap. Updates slow down
          near the cap and stop when it is reached.
        </p>
      )}
    </section>
  );
}

function CostBadge({ estimate }: { estimate: MonthlyCostEstimate }) {
  return (
    <span
      className={`text-xs font-mono font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${
        estimate.withinCredit
          ? 'bg-emerald-500/15 text-emerald-300'
          : 'bg-amber-500/15 text-amber-300'
      }`}
    >
      ~${formatNumber(estimate.estimatedMonthlyCostUsd, 2)}/mo
    </span>
  );
}
