import { useEffect, useState } from 'react';
import {
  Briefcase,
  Check,
  Clock,
  Download,
  Gauge,
  Home,
  MapPin,
  Route,
  Tag,
  X,
  Zap,
} from 'lucide-react';
import { api, ApiError, downloadCsv } from '../api/client';
import type { Drive, DriveTag, Position, Vehicle } from '../types';
import { formatDateTime, formatDuration, formatNumber, formatTimeWindow } from '../utils/format';
import { LeafletMap, type RoutePoint } from './LeafletMap';

interface DrivesViewProps {
  vehicle: Vehicle | null;
}

type TagFilter = 'all' | DriveTag;

export function DrivesView({ vehicle }: DrivesViewProps) {
  const [filter, setFilter] = useState<TagFilter>('all');
  const [drives, setDrives] = useState<Drive[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedDrive, setSelectedDrive] = useState<Drive | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  const [editTag, setEditTag] = useState<DriveTag>('untagged');
  const [editNotes, setEditNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState(false);

  useEffect(() => {
    if (!vehicle) {
      setDrives([]);
      setSelectedDrive(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .listDrives(vehicle.id, filter === 'all' ? undefined : { tag: filter })
      .then((res) => {
        if (!cancelled) setDrives(res.drives);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Failed to load drives');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [vehicle?.id, filter]);

  async function openDriveDetail(drive: Drive) {
    setSelectedDrive(drive);
    setEditTag(drive.tag);
    setEditNotes(drive.notes ?? '');
    setSavedMsg(false);
    setDetailLoading(true);
    try {
      const res = await api.getDriveDetail(drive.id);
      setSelectedDrive(res.drive);
      setPositions(res.positions);
      setEditTag(res.drive.tag);
      setEditNotes(res.drive.notes ?? '');
    } catch {
      setPositions([]);
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleSaveLogbook(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDrive) return;
    setSaving(true);
    setSavedMsg(false);
    try {
      const res = await api.updateDrive(selectedDrive.id, {
        tag: editTag,
        notes: editNotes.trim() || null,
      });
      setSelectedDrive(res.drive);
      setDrives((prev) =>
        prev
          .map((d) => (d.id === res.drive.id ? res.drive : d))
          .filter((d) => filter === 'all' || d.tag === filter),
      );
      setSavedMsg(true);
      setTimeout(() => setSavedMsg(false), 2500);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save drive logbook');
    } finally {
      setSaving(false);
    }
  }

  async function handleDownloadCsv() {
    if (!vehicle) return;
    try {
      const qs = filter === 'all' ? '' : `?tag=${encodeURIComponent(filter)}`;
      await downloadCsv(
        `/api/vehicles/${encodeURIComponent(vehicle.id)}/drives/export.csv${qs}`,
        `drives-${vehicle.id}.csv`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'CSV export failed');
    }
  }

  if (!vehicle) {
    return (
      <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-sm text-zinc-400">
        Select a vehicle to view its driving logbook.
      </div>
    );
  }

  const totalDistance = drives.reduce((s, d) => s + (d.distanceKm ?? 0), 0);
  const totalEnergy = drives.reduce((s, d) => s + (d.energyUsedKwh ?? 0), 0);
  const avgEfficiency =
    totalDistance > 0 && totalEnergy > 0 ? (totalEnergy * 1000) / totalDistance : null;

  const routePoints: RoutePoint[] =
    positions.length > 0
      ? positions.map((p) => ({ latitude: p.latitude, longitude: p.longitude }))
      : selectedDrive &&
          selectedDrive.startLatitude != null &&
          selectedDrive.startLongitude != null
        ? [
            { latitude: selectedDrive.startLatitude, longitude: selectedDrive.startLongitude },
            ...(selectedDrive.endLatitude != null && selectedDrive.endLongitude != null
              ? [{ latitude: selectedDrive.endLatitude, longitude: selectedDrive.endLongitude }]
              : []),
          ]
        : [];

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-100">Drives &amp; Tax Logbook</h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Inspect OpenStreetMap GPS routes and classify trips as Business or Private for tax reporting.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadCsv}
          className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer shrink-0"
        >
          <Download className="w-4 h-4 text-emerald-400" />
          Download Drives CSV
        </button>
      </div>

      {/* Filter Pills + Summary */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'business', 'private', 'untagged'] as TagFilter[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setFilter(t)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium capitalize border transition cursor-pointer ${
                filter === t
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                  : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-400">
          <span>
            <strong className="text-zinc-100">{drives.length}</strong> trips
          </span>
          <span>
            <strong className="text-zinc-100">{formatNumber(totalDistance, 1)}</strong> km
          </span>
          <span>
            <strong className="text-zinc-100">
              {drives.some((d) => d.energyUsedKwh != null) ? formatNumber(totalEnergy, 2) : '—'}
            </strong>{' '}
            kWh
          </span>
          {avgEfficiency != null && (
            <span>
              <strong className="text-emerald-300">{formatNumber(avgEfficiency, 0)}</strong> Wh/km
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      {drives.length > 0 &&
        vehicle.nominalBatteryCapacityKwh == null &&
        drives.every((d) => d.energyUsedKwh == null) && (
          <div className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-2.5">
            Energy and efficiency are blank because this car does not report its battery capacity.
            The owner can enter it on the Live Dashboard with the pencil next to the car&apos;s name.
          </div>
        )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Drives List */}
        <div className={`${selectedDrive ? 'xl:col-span-6' : 'xl:col-span-12'} space-y-2.5`}>
          {loading ? (
            <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-xs text-zinc-400">
              Loading drives…
            </div>
          ) : drives.length === 0 ? (
            <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center space-y-2">
              <Route className="w-8 h-8 text-zinc-600 mx-auto" />
              <div className="text-sm font-medium text-zinc-300">No drives found</div>
              <div className="text-xs text-zinc-500">
                Try changing the tag filter or trigger a simulated drive from the Live Dashboard.
              </div>
            </div>
          ) : (
            drives.map((drive) => {
              const isSelected = selectedDrive?.id === drive.id;
              const socDelta =
                drive.startSoc != null && drive.endSoc != null
                  ? Math.round(drive.endSoc - drive.startSoc)
                  : null;
              return (
                <button
                  key={drive.id}
                  type="button"
                  onClick={() => openDriveDetail(drive)}
                  className={`w-full text-left p-4 rounded-2xl border transition cursor-pointer ${
                    isSelected
                      ? 'bg-zinc-800/90 border-emerald-500/40'
                      : 'bg-zinc-900/80 border-zinc-800 hover:border-zinc-700 hover:bg-zinc-900'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-zinc-100">
                        {drive.reconstructed
                          ? `Between ${formatTimeWindow(drive.startedAt, drive.endedAt)}`
                          : formatDateTime(drive.startedAt)}
                      </span>
                      <TagBadge tag={drive.tag} />
                    </div>
                    <span className="text-sm font-bold text-emerald-400">
                      {formatNumber(drive.distanceKm, 1)} km
                    </span>
                  </div>

                  <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-zinc-400">
                    <div className="flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-zinc-500" />
                      <span>
                        {drive.reconstructed ? 'Duration unknown' : formatDuration(drive.durationSec)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-amber-400" />
                      <span>
                        {drive.energyUsedKwh != null
                          ? `${formatNumber(drive.energyUsedKwh, 2)} kWh`
                          : '—'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Gauge className="w-3.5 h-3.5 text-cyan-400" />
                      <span>
                        {drive.efficiencyWhPerKm != null
                          ? `${formatNumber(drive.efficiencyWhPerKm, 0)} Wh/km`
                          : '—'}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-zinc-300">
                      {drive.startSoc != null && drive.endSoc != null
                        ? `${Math.round(drive.startSoc)}% → ${Math.round(drive.endSoc)}% (${socDelta != null && socDelta > 0 ? `+${socDelta}` : socDelta}%)`
                        : '—'}
                    </div>
                  </div>

                  {drive.notes && (
                    <div
                      // A rebuilt drive's note explains the missing duration, so it is shown in full
                      className={`mt-2 text-xs text-zinc-400 ${drive.reconstructed ? '' : 'truncate'} border-t border-zinc-800/80 pt-2`}
                    >
                      {drive.notes}
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Selected Drive Detail + OpenStreetMap Route + Logbook Editor */}
        {selectedDrive && (
          <div className="xl:col-span-6">
            <div className="bg-zinc-900/90 border border-zinc-800 rounded-2xl p-5 space-y-4 sticky top-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-zinc-100">Drive Route &amp; Logbook</h2>
                    <TagBadge tag={selectedDrive.tag} />
                  </div>
                  <div className="text-xs text-zinc-400 mt-0.5">
                    {selectedDrive.reconstructed
                      ? `Some time between ${formatTimeWindow(selectedDrive.startedAt, selectedDrive.endedAt)} (rebuilt from odometer readings)`
                      : (
                        <>
                          {formatDateTime(selectedDrive.startedAt)}
                          {selectedDrive.endedAt ? ` → ${formatDateTime(selectedDrive.endedAt)}` : ' (In progress)'}
                        </>
                      )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDrive(null)}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* OpenStreetMap Route Polyline */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
                  <span className="inline-flex items-center gap-1.5 font-medium text-zinc-300">
                    <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                    GPS Route (OpenStreetMap)
                  </span>
                  <div className="flex items-center gap-2.5">
                    <span>
                      {detailLoading ? 'Loading route…' : `${routePoints.length} GPS points`}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        api.downloadDriveGpx(selectedDrive.id).catch((err) => {
                          setError(err instanceof ApiError ? err.message : 'GPX export failed');
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[11px] font-semibold text-zinc-200 transition cursor-pointer"
                    >
                      <Download className="w-3 h-3 text-emerald-400" />
                      Download GPX
                    </button>
                  </div>
                </div>
                {routePoints.length > 0 ? (
                  <LeafletMap route={routePoints} heightClass="h-64" />
                ) : (
                  <div className="h-44 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center justify-center text-xs text-zinc-500">
                    No GPS waypoints recorded for this drive.
                  </div>
                )}
              </div>

              {/* Stats Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <StatBox label="Distance" value={`${formatNumber(selectedDrive.distanceKm, 2)} km`} />
                <StatBox
                  label="Duration"
                  value={selectedDrive.reconstructed ? 'Unknown' : formatDuration(selectedDrive.durationSec)}
                />
                <StatBox
                  label="Energy"
                  value={
                    selectedDrive.energyUsedKwh != null
                      ? `${formatNumber(selectedDrive.energyUsedKwh, 2)} kWh`
                      : '—'
                  }
                />
                <StatBox
                  label="Efficiency"
                  value={
                    selectedDrive.efficiencyWhPerKm != null
                      ? `${formatNumber(selectedDrive.efficiencyWhPerKm, 0)} Wh/km`
                      : '—'
                  }
                />
              </div>

              {/* Drive Telemetry SVG Charts (Speed & SoC) */}
              {positions.length >= 2 && <DriveTelemetryCharts positions={positions} />}

              {/* Tag & Notes Editor */}
              <form
                onSubmit={handleSaveLogbook}
                className="space-y-3 pt-3 border-t border-zinc-800"
              >
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Tax Classification
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'business', label: 'Business', icon: Briefcase },
                        { id: 'private', label: 'Private', icon: Home },
                        { id: 'untagged', label: 'Untagged', icon: Tag },
                      ] as const
                    ).map((opt) => {
                      const Icon = opt.icon;
                      const active = editTag === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setEditTag(opt.id)}
                          className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-medium border transition cursor-pointer ${
                            active
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                              : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Trip Notes (Client / Purpose)
                  </label>
                  <textarea
                    rows={2}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="e.g., Client site visit — Berlin Mitte"
                    className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  {savedMsg ? (
                    <span className="text-xs text-emerald-400 inline-flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" />
                      Logbook saved
                    </span>
                  ) : (
                    <span />
                  )}
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
                  >
                    {saving ? 'Saving…' : 'Save Logbook'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function TagBadge({ tag }: { tag: DriveTag }) {
  const styles: Record<DriveTag, string> = {
    business: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    private: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    untagged: 'bg-zinc-800 text-zinc-400 border-zinc-700/70',
  };
  return (
    <span className={`text-[10px] uppercase tracking-wider font-semibold px-2 py-0.5 rounded-full border ${styles[tag]}`}>
      {tag}
    </span>
  );
}

function StatBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-2.5">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</div>
      <div className="text-xs font-semibold text-zinc-100 mt-0.5">{value}</div>
    </div>
  );
}

function DriveTelemetryCharts({ positions }: { positions: Position[] }) {
  const ordered = [...positions].sort((a, b) => a.timestamp - b.timestamp);
  const speedPts = ordered
    .map((p, i) => ({ i, v: p.speedKmh, ts: p.timestamp }))
    .filter((p): p is { i: number; v: number; ts: number } => p.v != null && Number.isFinite(p.v));
  const socPts = ordered
    .map((p, i) => ({ i, v: p.soc, ts: p.timestamp }))
    .filter((p): p is { i: number; v: number; ts: number } => p.v != null && Number.isFinite(p.v));
  const elevPts = ordered
    .map((p, i) => ({ i, v: p.elevationM }))
    .filter((p): p is { i: number; v: number } => p.v != null && Number.isFinite(p.v));

  const hasSpeed = speedPts.length >= 2;
  const hasSoc = socPts.length >= 2;
  if (!hasSpeed && !hasSoc) return null;

  const minElev = elevPts.length > 0 ? Math.min(...elevPts.map((e) => e.v)) : null;
  const maxElev = elevPts.length > 0 ? Math.max(...elevPts.map((e) => e.v)) : null;
  const maxSpeed = hasSpeed ? Math.max(...speedPts.map((p) => p.v)) : 0;

  return (
    <div className="space-y-3 pt-2 border-t border-zinc-800">
      {hasSpeed && (
        <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-3 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-zinc-200">
              Speed Profile (km/h)
              {elevPts.length >= 2 && <span className="text-zinc-500 font-normal ml-1.5">+ Elevation</span>}
            </span>
            <div className="flex items-center gap-3 text-zinc-400 font-mono">
              <span className="text-cyan-300">Peak {formatNumber(maxSpeed, 0)} km/h</span>
              {minElev != null && maxElev != null && (
                <span className="text-amber-300/90">
                  Elev {Math.round(minElev)}–{Math.round(maxElev)} m
                </span>
              )}
            </div>
          </div>
          <DriveMiniSvgChart
            points={speedPts}
            totalCount={ordered.length}
            stroke="#22d3ee"
            gradientId="driveSpeedGrad"
            unit="km/h"
            minFloor={0}
            overlayPoints={elevPts.length >= 2 ? elevPts : undefined}
          />
        </div>
      )}

      {hasSoc && (
        <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-zinc-200">Battery SoC (%)</span>
            <span className="font-mono text-emerald-400">
              {Math.round(socPts[0].v)}% → {Math.round(socPts[socPts.length - 1].v)}%
            </span>
          </div>
          <DriveMiniSvgChart
            points={socPts}
            totalCount={ordered.length}
            stroke="#10b981"
            gradientId="driveSocGrad"
            unit="%"
          />
        </div>
      )}
    </div>
  );
}

function DriveMiniSvgChart({
  points,
  totalCount,
  stroke,
  gradientId,
  unit,
  minFloor,
  overlayPoints,
}: {
  points: { i: number; v: number }[];
  totalCount: number;
  stroke: string;
  gradientId: string;
  unit: string;
  minFloor?: number;
  overlayPoints?: { i: number; v: number }[];
}) {
  const W = 460;
  const H = 115;
  const padL = 36;
  const padR = 10;
  const padT = 10;
  const padB = 16;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;

  const vals = points.map((p) => p.v);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const minVal = minFloor !== undefined ? Math.min(minFloor, rawMin) : Math.max(0, Math.floor(rawMin - 2));
  const maxVal = Math.max(minVal + 5, Math.ceil(rawMax * 1.05));
  const span = Math.max(1, maxVal - minVal);
  const denom = Math.max(1, totalCount - 1);

  const coords = points.map((p) => ({
    x: padL + (p.i / denom) * chartW,
    y: padT + chartH - ((p.v - minVal) / span) * chartH,
    v: p.v,
  }));

  const linePath = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${padT + chartH} L ${coords[0].x} ${padT + chartH} Z`;

  let overlayPath = '';
  if (overlayPoints && overlayPoints.length >= 2) {
    const oVals = overlayPoints.map((p) => p.v);
    const oMin = Math.min(...oVals);
    const oMax = Math.max(...oVals);
    const oSpan = Math.max(1, oMax - oMin);
    overlayPath = overlayPoints
      .map((p, idx) => {
        const x = padL + (p.i / denom) * chartW;
        const y = padT + chartH - ((p.v - oMin) / oSpan) * chartH;
        return `${idx === 0 ? 'M' : 'L'} ${x} ${y}`;
      })
      .join(' ');
  }

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-28">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.32" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      {[0, 0.5, 1].map((t) => {
        const y = padT + chartH * (1 - t);
        return (
          <g key={t}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#27272a" strokeDasharray="3 3" />
            <text x={padL - 5} y={y + 3} textAnchor="end" fontSize="8.5" fill="#71717a">
              {Math.round(minVal + span * t)}
            </text>
          </g>
        );
      })}
      <path d={areaPath} fill={`url(#${gradientId})`} />
      {overlayPath && (
        <path
          d={overlayPath}
          fill="none"
          stroke="#f59e0b"
          strokeWidth="1.25"
          strokeDasharray="3 3"
          opacity="0.7"
        />
      )}
      <path d={linePath} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" />
      <text x={W - padR} y={H - 3} textAnchor="end" fontSize="8" fill="#52525b">
        {unit}
      </text>
    </svg>
  );
}
