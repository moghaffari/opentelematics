import { useEffect, useState } from 'react';
import {
  Activity,
  Battery,
  Compass,
  Cpu,
  DollarSign,
  Gauge,
  HeartPulse,
  Moon,
  Shield,
  Thermometer,
  TrendingUp,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import type {
  AdvancedAnalyticsResponse,
  EfficiencyCell,
  MonthlyStatsEntry,
  RangeTrendPoint,
  SpeedBand,
  TempBand,
  Vehicle,
  VehicleHealthReport,
} from '../types';
import { formatCurrency, formatDateShort, formatDateTime, formatDuration, formatNumber } from '../utils/format';

interface HealthViewProps {
  vehicle: Vehicle | null;
}

export function HealthView({ vehicle }: HealthViewProps) {
  const [report, setReport] = useState<VehicleHealthReport | null>(null);
  const [advanced, setAdvanced] = useState<AdvancedAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!vehicle) {
      setReport(null);
      setAdvanced(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      api.getVehicleHealth(vehicle.id),
      api.getAdvancedAnalytics(vehicle.id).catch(() => null),
    ])
      .then(([healthRes, advRes]) => {
        if (!cancelled) {
          setReport(healthRes);
          setAdvanced(advRes);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load health report');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [vehicle?.id]);

  if (!vehicle) {
    return (
      <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-sm text-zinc-400">
        Select a vehicle to view battery health and lifetime analytics.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-zinc-100">
          Battery Health &amp; Analytics
        </h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Estimated 100% rated range trend, vampire drain analysis, monthly mileage/energy, and firmware history.
        </p>
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      {loading || !report ? (
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-xs text-zinc-400">
          {loading ? 'Analyzing telemetry history…' : 'No health analytics available yet.'}
        </div>
      ) : (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3.5">
            <KpiCard
              icon={Battery}
              accent="text-emerald-400"
              label="Est. Max Range (100%)"
              value={
                report.estimatedMaxRangeKm != null
                  ? `${formatNumber(report.estimatedMaxRangeKm, 0)} km`
                  : '—'
              }
              sub={`${report.rangeTrend.length} calibration samples`}
            />
            <KpiCard
              icon={Moon}
              accent="text-indigo-400"
              label="Avg Vampire Drain"
              value={`${formatNumber(report.vampireDrain.avgSocLostPer24h, 2)} %/24h`}
              sub={`${formatNumber(report.vampireDrain.totalParkedHours, 1)}h parked tracked`}
            />
            <KpiCard
              icon={Activity}
              accent="text-cyan-400"
              label="Lifetime Distance"
              value={`${formatNumber(report.lifetime.totalDistanceKm, 1)} km`}
              sub={`${report.lifetime.totalDrives} drives logged`}
            />
            <KpiCard
              icon={Gauge}
              accent="text-amber-400"
              label="Avg Efficiency"
              value={
                report.lifetime.avgEfficiencyWhKm != null
                  ? `${formatNumber(report.lifetime.avgEfficiencyWhKm, 0)} Wh/km`
                  : '—'
              }
              sub={`${formatNumber(report.lifetime.totalEnergyUsedKwh, 1)} kWh driven`}
            />
            <KpiCard
              icon={DollarSign}
              accent="text-emerald-400"
              label="Total Charging Cost"
              value={formatCurrency(report.lifetime.totalChargingCost, 'EUR')}
              sub={`${formatNumber(report.lifetime.totalChargedKwh, 1)} kWh (${report.lifetime.totalCharges} charges)`}
            />
          </div>

          {/* Inline SVG Charts */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* Monthly Distance & Energy Bar Chart */}
            <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <TrendingUp className="w-4 h-4 text-emerald-400" />
                  <span>Monthly Distance &amp; Energy</span>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-zinc-400">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                    Distance (km)
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-xs bg-cyan-400" />
                    Energy (kWh)
                  </span>
                </div>
              </div>
              <MonthlyBarChart entries={report.monthlyStats} />
            </div>

            {/* Estimated 100% Rated Range Trend Sparkline / Area Chart */}
            <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <HeartPulse className="w-4 h-4 text-cyan-400" />
                  <span>Estimated 100% Rated Range Trend</span>
                </div>
                {report.estimatedMaxRangeKm != null && (
                  <span className="text-xs font-mono text-emerald-400">
                    Latest: {formatNumber(report.estimatedMaxRangeKm, 0)} km
                  </span>
                )}
              </div>
              <RangeTrendChart points={report.rangeTrend} />
            </div>
          </div>

          {/* Vampire Drain Table & Software History */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Vampire Drain Sessions */}
            <div className="xl:col-span-8 bg-zinc-900/80 border border-zinc-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <Moon className="w-4 h-4 text-indigo-400" />
                  <span>Vampire Drain Sessions ({report.vampireDrain.sessions.length})</span>
                </div>
                <span className="text-xs text-zinc-400">
                  Total lost: <strong className="text-zinc-200">{formatNumber(report.vampireDrain.totalSocLost, 1)}%</strong>
                </span>
              </div>

              {report.vampireDrain.sessions.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-500">
                  No parking sessions with measurable standby drain recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-zinc-800 text-[11px] uppercase tracking-wider text-zinc-500 bg-zinc-950/50">
                        <th className="py-3 px-4 font-medium">Parked At</th>
                        <th className="py-3 px-4 font-medium text-right">Duration</th>
                        <th className="py-3 px-4 font-medium text-right">SoC Lost</th>
                        <th className="py-3 px-4 font-medium text-right">Drain Rate</th>
                        <th className="py-3 px-4 font-medium">Sentry Mode</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/80">
                      {report.vampireDrain.sessions.map((s) => (
                        <tr key={s.id} className="hover:bg-zinc-800/30 transition">
                          <td className="py-3 px-4 text-zinc-200 whitespace-nowrap">
                            {formatDateTime(s.startedAt)}
                          </td>
                          <td className="py-3 px-4 text-right text-zinc-300 whitespace-nowrap">
                            {formatNumber(s.durationHours, 1)} hrs
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-zinc-200 whitespace-nowrap">
                            -{formatNumber(s.socLost, 1)}%
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-semibold text-amber-300 whitespace-nowrap">
                            {formatNumber(s.socLostPer24h, 2)} %/24h
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {s.sentryActive ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                <Shield className="w-3 h-3" />
                                Sentry On
                              </span>
                            ) : (
                              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-400">
                                Off
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Software Version History */}
            <div className="xl:col-span-4 bg-zinc-900/80 border border-zinc-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <Cpu className="w-4 h-4 text-zinc-400" />
                <span>Software Version History</span>
              </div>
              {report.softwareHistory.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-500">
                  No firmware versions observed yet.
                </div>
              ) : (
                <div className="divide-y divide-zinc-800/80">
                  {report.softwareHistory.map((sw) => (
                    <div key={sw.version} className="px-5 py-3.5 space-y-1">
                      <div className="font-mono text-sm font-semibold text-emerald-300">
                        {sw.version}
                      </div>
                      <div className="text-[11px] text-zinc-400 flex items-center justify-between gap-2">
                        <span>First: {formatDateShort(Date.parse(sw.firstSeenAt))}</span>
                        <span>Last: {formatDateShort(Date.parse(sw.lastSeenAt))}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* WP-21: Advanced Analytics (Road Trips, Weather x Speed Matrix, Sentry Mode Cost) */}
          {advanced && (
            <div className="space-y-5">
              {/* Road Trips Summary Cards */}
              <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                    <Compass className="w-4 h-4 text-emerald-400" />
                    <span>Detected Road Trips ({advanced.roadTrips.length})</span>
                  </div>
                  <span className="text-xs text-zinc-500">Multi-leg trips grouped automatically</span>
                </div>
                {advanced.roadTrips.length === 0 ? (
                  <div className="text-xs text-zinc-500 py-4 text-center">
                    No multi-stop road trips detected yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                    {advanced.roadTrips.slice(0, 6).map((rt) => (
                      <div
                        key={rt.id}
                        className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-zinc-200">
                            {formatDateShort(rt.startedAt)}
                          </span>
                          <span className="text-xs font-bold text-emerald-400">
                            {formatNumber(rt.totalDistanceKm, 1)} km
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 text-[11px] text-zinc-400">
                          <span>
                            Drive:{' '}
                            {rt.timesApproximate
                              ? rt.totalDriveDurationSec > 0
                                ? `${formatDuration(rt.totalDriveDurationSec)} or more`
                                : 'unknown'
                              : formatDuration(rt.totalDriveDurationSec)}
                          </span>
                          <span>Charge: {formatDuration(rt.totalChargeDurationSec)}</span>
                          <span>Stops: {rt.stopCount}</span>
                          <span>
                            Avg: {rt.avgEfficiencyWhKm != null ? `${Math.round(rt.avgEfficiencyWhKm)} Wh/km` : '—'}
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-300 pt-1 border-t border-zinc-800/80 flex items-center justify-between">
                          <span>{formatNumber(rt.totalEnergyUsedKwh, 1)} kWh</span>
                          <span className="font-semibold text-cyan-300">
                            {formatCurrency(rt.totalChargingCost, advanced.sentryCost.currency)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Weather x Speed Efficiency Matrix & Sentry Mode Cost Report */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                <div className="xl:col-span-7 bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                    <Thermometer className="w-4 h-4 text-cyan-400" />
                    <span>Weather × Speed Efficiency Matrix (Wh/km)</span>
                  </div>
                  <EfficiencyMatrixTable cells={advanced.efficiencyMatrix} />
                </div>

                <div className="xl:col-span-5 bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                      <Shield className="w-4 h-4 text-amber-400" />
                      <span>Sentry Mode Cost Report</span>
                    </div>
                    <span className="text-sm font-bold text-amber-300">
                      {formatCurrency(advanced.sentryCost.estimatedCost, advanced.sentryCost.currency)}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-2.5">
                      <div className="text-[10px] text-zinc-500 uppercase">Sentry Hours</div>
                      <div className="font-bold text-zinc-100 mt-0.5">
                        {formatNumber(advanced.sentryCost.totalSentryHours, 1)} h
                      </div>
                    </div>
                    <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-2.5">
                      <div className="text-[10px] text-zinc-500 uppercase">SoC Used</div>
                      <div className="font-bold text-zinc-100 mt-0.5">
                        {formatNumber(advanced.sentryCost.totalSocLost, 1)}%
                      </div>
                    </div>
                    <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-2.5">
                      <div className="text-[10px] text-zinc-500 uppercase">Energy</div>
                      <div className="font-bold text-zinc-100 mt-0.5">
                        {formatNumber(advanced.sentryCost.estimatedKwhLost, 1)} kWh
                      </div>
                    </div>
                  </div>
                  {advanced.sentryCost.byZone.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-zinc-800">
                      <div className="text-[11px] font-medium text-zinc-400">Per-Geofence Breakdown</div>
                      {advanced.sentryCost.byZone.map((z) => (
                        <div
                          key={z.zoneName}
                          className="flex items-center justify-between text-xs py-1 px-2.5 rounded-lg bg-zinc-950/60"
                        >
                          <span className="text-zinc-200 truncate">{z.zoneName}</span>
                          <span className="text-zinc-400 font-mono">
                            {formatNumber(z.hours, 1)}h • {formatNumber(z.kwhLost, 1)} kWh •{' '}
                            <strong className="text-amber-300">
                              {formatCurrency(z.estimatedCost, advanced.sentryCost.currency)}
                            </strong>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function KpiCard({
  icon: Icon,
  accent,
  label,
  value,
  sub,
}: {
  icon: typeof Battery;
  accent: string;
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-4 space-y-1.5">
      <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
        <Icon className={`w-4 h-4 ${accent}`} />
        <span>{label}</span>
      </div>
      <div className="text-xl font-bold text-zinc-100 tracking-tight">{value}</div>
      <div className="text-[11px] text-zinc-500">{sub}</div>
    </div>
  );
}

function MonthlyBarChart({ entries }: { entries: MonthlyStatsEntry[] }) {
  if (entries.length === 0) {
    return (
      <div className="h-52 rounded-xl bg-zinc-950/70 border border-zinc-800/80 flex items-center justify-center text-xs text-zinc-500">
        No monthly drive/energy data recorded yet.
      </div>
    );
  }

  const recent = entries.slice(-6);
  const maxDist = Math.max(10, ...recent.map((e) => e.distanceKm));
  const maxEnergy = Math.max(5, ...recent.map((e) => e.energyUsedKwh));

  const W = 520;
  const H = 200;
  const padL = 38;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const groupW = chartW / recent.length;
  const barW = Math.min(24, Math.max(10, groupW * 0.28));

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-52 min-w-[320px]">
        {[0, 0.5, 1].map((t) => {
          const y = padT + chartH * (1 - t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#27272a" strokeDasharray="3 3" />
              <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9" fill="#71717a">
                {Math.round(maxDist * t)}
              </text>
            </g>
          );
        })}

        {recent.map((entry, idx) => {
          const cx = padL + groupW * idx + groupW / 2;
          const dH = (entry.distanceKm / maxDist) * chartH;
          const eH = (entry.energyUsedKwh / maxEnergy) * chartH;

          return (
            <g key={entry.month}>
              <rect
                x={cx - barW - 2}
                y={padT + chartH - dH}
                width={barW}
                height={Math.max(2, dH)}
                rx="4"
                fill="#10b981"
              >
                <title>{`${entry.month}: ${entry.distanceKm.toFixed(1)} km`}</title>
              </rect>
              <rect
                x={cx + 2}
                y={padT + chartH - eH}
                width={barW}
                height={Math.max(2, eH)}
                rx="4"
                fill="#22d3ee"
              >
                <title>{`${entry.month}: ${entry.energyUsedKwh.toFixed(1)} kWh`}</title>
              </rect>
              <text x={cx} y={H - 12} textAnchor="middle" fontSize="10" fill="#a1a1aa">
                {entry.month}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function RangeTrendChart({ points }: { points: RangeTrendPoint[] }) {
  if (points.length === 0) {
    return (
      <div className="h-52 rounded-xl bg-zinc-950/70 border border-zinc-800/80 flex items-center justify-center text-xs text-zinc-500">
        Not enough range samples yet to plot a degradation trend.
      </div>
    );
  }

  const W = 520;
  const H = 200;
  const padL = 42;
  const padR = 18;
  const padT = 18;
  const padB = 30;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;

  const vals = points.map((p) => p.estimatedFullRangeKm);
  const minVal = Math.max(0, Math.floor(Math.min(...vals) * 0.92));
  const maxVal = Math.ceil(Math.max(...vals) * 1.05);
  const span = Math.max(10, maxVal - minVal);

  const coords = points.map((p, idx) => {
    const x =
      points.length === 1 ? padL + chartW / 2 : padL + (idx / (points.length - 1)) * chartW;
    const y = padT + chartH - ((p.estimatedFullRangeKm - minVal) / span) * chartH;
    return { x, y, point: p };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
  const areaPath =
    coords.length >= 2
      ? `${linePath} L ${coords[coords.length - 1].x} ${padT + chartH} L ${coords[0].x} ${padT + chartH} Z`
      : '';

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-52 min-w-[320px]">
        <defs>
          <linearGradient id="rangeAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#06b6d4" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {[0, 0.5, 1].map((t) => {
          const y = padT + chartH * (1 - t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#27272a" strokeDasharray="3 3" />
              <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9" fill="#71717a">
                {Math.round(minVal + span * t)} km
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill="url(#rangeAreaGrad)" />}
        {coords.length >= 2 && (
          <path d={linePath} fill="none" stroke="#22d3ee" strokeWidth="2.5" strokeLinejoin="round" />
        )}

        {coords.map((c, idx) => (
          <circle key={idx} cx={c.x} cy={c.y} r="3.5" fill="#10b981" stroke="#09090b" strokeWidth="1.5">
            <title>{`${formatDateShort(c.point.timestamp)}: ${c.point.estimatedFullRangeKm.toFixed(0)} km (at ${Math.round(c.point.soc)}% SoC)`}</title>
          </circle>
        ))}

        {coords.length > 0 && (
          <>
            <text x={padL} y={H - 8} textAnchor="start" fontSize="9" fill="#71717a">
              {formatDateShort(points[0].timestamp)}
            </text>
            {points.length > 1 && (
              <text x={W - padR} y={H - 8} textAnchor="end" fontSize="9" fill="#71717a">
                {formatDateShort(points[points.length - 1].timestamp)}
              </text>
            )}
          </>
        )}
      </svg>
    </div>
  );
}

const TEMP_BANDS: TempBand[] = ['<0°C', '0–10°C', '10–20°C', '>20°C'];
const SPEED_BANDS: SpeedBand[] = ['<60', '60–90', '90–115', '>115'];

function EfficiencyMatrixTable({ cells }: { cells: EfficiencyCell[] }) {
  const map = new Map<string, EfficiencyCell>();
  for (const c of cells) {
    map.set(`${c.tempBand}|${c.speedBand}`, c);
  }

  function cellColor(wh: number | null): string {
    if (wh == null) return 'bg-zinc-950/60 text-zinc-600';
    if (wh <= 155) return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30';
    if (wh <= 190) return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30';
    if (wh <= 225) return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-center border-separate border-spacing-1.5 text-xs">
        <thead>
          <tr className="text-[11px] text-zinc-500">
            <th className="py-1.5 px-2 text-left font-medium">Temp \ Speed (km/h)</th>
            {SPEED_BANDS.map((sb) => (
              <th key={sb} className="py-1.5 px-2 font-medium">
                {sb}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {TEMP_BANDS.map((tb) => (
            <tr key={tb}>
              <td className="py-2 px-2 text-left font-medium text-zinc-300 whitespace-nowrap">
                {tb}
              </td>
              {SPEED_BANDS.map((sb) => {
                const cell = map.get(`${tb}|${sb}`);
                const wh = cell?.avgEfficiencyWhKm ?? null;
                return (
                  <td
                    key={sb}
                    className={`py-2 px-2 rounded-lg border border-zinc-800/80 font-mono ${cellColor(wh)}`}
                    title={
                      cell && cell.driveCount > 0
                        ? `${cell.driveCount} drives • ${cell.totalDistanceKm.toFixed(1)} km`
                        : 'No drives in this band'
                    }
                  >
                    {wh != null ? `${Math.round(wh)}` : '—'}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
