import { useEffect, useState } from 'react';
import {
  Award,
  Check,
  Copy,
  Flame,
  Leaf,
  Link2,
  MapPin,
  Plus,
  Route,
  Share2,
  Sparkles,
  Zap,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import type { ShareLinkMeta, Vehicle, YearInReviewReport } from '../types';
import { formatDateShort, formatDateTime, formatNumber } from '../utils/format';
import { IS_STATIC_DEMO, appBaseUrl } from '../utils/env';
import { LeafletMap } from './LeafletMap';

interface YearReviewViewProps {
  vehicle: Vehicle | null;
}

export function YearReviewView({ vehicle }: YearReviewViewProps) {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [review, setReview] = useState<YearInReviewReport | null>(null);
  const [heatPoints, setHeatPoints] = useState<Array<{ lat: number; lon: number }>>([]);
  const [links, setLinks] = useState<ShareLinkMeta[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create Share Link form
  const [shareLabel, setShareLabel] = useState('');
  const [shareHours, setShareHours] = useState<number>(2);
  const [fuzzRadius, setFuzzRadius] = useState<number>(500);
  const [creatingShare, setCreatingShare] = useState(false);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [hasPlaces, setHasPlaces] = useState<boolean | null>(null);

  useEffect(() => {
    api
      .listGeofences()
      .then((res) => setHasPlaces(res.geofences.length > 0))
      .catch(() => setHasPlaces(null));
  }, []);

  useEffect(() => {
    if (!vehicle) {
      setReview(null);
      setHeatPoints([]);
      setLinks([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([api.getYearReview(vehicle.id, year), api.listShareLinks(vehicle.id)])
      .then(([yrRes, linksRes]) => {
        if (!cancelled) {
          setReview(yrRes.review);
          setHeatPoints(yrRes.heatmapPoints);
          setLinks(linksRes.links);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load Year in Review & share links');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [vehicle?.id, year]);

  async function handleCreateShare(e: React.FormEvent) {
    e.preventDefault();
    if (!vehicle) return;
    setCreatingShare(true);
    setError(null);
    setCreatedUrl(null);
    try {
      const res = await api.createShareLink(vehicle.id, {
        label: shareLabel.trim() || `${vehicle.displayName} On My Way`,
        expiresInHours: shareHours,
        fuzzHomeRadiusM: fuzzRadius,
      });
      setLinks((prev) => [res.link, ...prev]);
      setCreatedUrl(`${appBaseUrl()}#share/${res.rawToken}`);
      setShareLabel('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create share link');
    } finally {
      setCreatingShare(false);
    }
  }

  async function handleRevokeShare(linkId: string) {
    if (!vehicle) return;
    setError(null);
    try {
      await api.revokeShareLink(vehicle.id, linkId);
      setLinks((prev) =>
        prev.map((l) => (l.id === linkId ? { ...l, revokedAt: Date.now() } : l)),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to revoke share link');
    }
  }

  async function copyShareUrl() {
    if (!createdUrl) return;
    try {
      await navigator.clipboard.writeText(createdUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore
    }
  }

  if (!vehicle) {
    return (
      <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-sm text-zinc-400">
        Select a vehicle to view Year in Review and manage live share links.
      </div>
    );
  }

  const yearOptions = [currentYear, currentYear - 1, currentYear - 2];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-100">
            Year in Review &amp; Live Share
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Create privacy-safe expiring “On My Way” links and explore your annual EV Wrapped highlights &amp; driving heatmap.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {yearOptions.map((y) => (
            <button
              key={y}
              type="button"
              onClick={() => setYear(y)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                year === y
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200'
              }`}
            >
              {y}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      {/* Expiring "On My Way" Share Links Manager */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Share2 className="w-4 h-4 text-emerald-400" />
          <span>Expiring “On My Way” Live Share Links</span>
        </div>

        <form
          onSubmit={handleCreateShare}
          className="grid grid-cols-1 md:grid-cols-12 gap-2.5 bg-zinc-950/60 border border-zinc-800/80 rounded-xl p-3.5 items-end"
        >
          <div className="md:col-span-4">
            <label className="block text-[11px] text-zinc-400 mb-1">Label</label>
            <input
              type="text"
              value={shareLabel}
              onChange={(e) => setShareLabel(e.target.value)}
              placeholder="e.g., Airport Pickup"
              className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-[11px] text-zinc-400 mb-1">Duration</label>
            <div className="grid grid-cols-3 gap-1.5">
              {[1, 2, 24].map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setShareHours(h)}
                  className={`py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                    shareHours === h
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                  }`}
                >
                  {h}h
                </button>
              ))}
            </div>
          </div>
          <div className="md:col-span-3">
            <label className="block text-[11px] text-zinc-400 mb-1">Home Privacy Fuzz (m)</label>
            <input
              type="number"
              min={0}
              max={5000}
              step={50}
              value={fuzzRadius}
              onChange={(e) => setFuzzRadius(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={creatingShare}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {creatingShare ? 'Creating…' : 'Create Link'}
            </button>
          </div>
        </form>

        {hasPlaces === false && (
          <div
            role="note"
            className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2"
          >
            Your home is not hidden yet. Share links show the exact position everywhere except near
            saved places. Add your home under Places before sharing.
          </div>
        )}

        {createdUrl && (
          <div className="bg-emerald-500/10 border border-emerald-500/35 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5" />
                Live Share URL Created — Copy Now (Shown Once)
              </span>
              <button
                type="button"
                onClick={copyShareUrl}
                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-300 hover:text-emerald-200 cursor-pointer"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedUrl ? 'Copied' : 'Copy URL'}
              </button>
            </div>
            <code className="block text-xs font-mono bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-emerald-200 break-all select-all">
              {createdUrl}
            </code>
            {IS_STATIC_DEMO && (
              <p className="text-xs text-zinc-400">
                In this demo the link only opens in the same tab, because there is no server behind
                it.
              </p>
            )}
          </div>
        )}

        {links.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-800 text-[11px] uppercase tracking-wider text-zinc-500">
                  <th className="py-2 px-3 font-medium">Label</th>
                  <th className="py-2 px-3 font-medium">Prefix</th>
                  <th className="py-2 px-3 font-medium">Home Fuzz</th>
                  <th className="py-2 px-3 font-medium">Expires</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 px-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80">
                {links.map((l) => {
                  const revoked = l.revokedAt !== null;
                  const expired = l.expiresAt <= Date.now();
                  return (
                    <tr key={l.id} className="hover:bg-zinc-800/30">
                      <td className="py-2.5 px-3 font-medium text-zinc-200">{l.label}</td>
                      <td className="py-2.5 px-3 font-mono text-zinc-400">{l.tokenPrefix}…</td>
                      <td className="py-2.5 px-3 text-zinc-400">{l.fuzzHomeRadiusM} m</td>
                      <td className="py-2.5 px-3 text-zinc-400 whitespace-nowrap">
                        {formatDateTime(l.expiresAt)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {revoked ? (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300">
                            Revoked
                          </span>
                        ) : expired ? (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-400">
                            Expired
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {!revoked && !expired && (
                          <button
                            type="button"
                            onClick={() => handleRevokeShare(l.id)}
                            className="text-xs text-rose-400 hover:text-rose-300 font-medium cursor-pointer"
                          >
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Year in Review ("EV Wrapped") */}
      {loading && !review ? (
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-xs text-zinc-400">
          Building {year} EV Wrapped…
        </div>
      ) : review ? (
        <div className="space-y-5">
          <div className="bg-gradient-to-br from-emerald-500/15 via-cyan-500/10 to-zinc-900 border border-emerald-500/30 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-300">
              <Sparkles className="w-4 h-4" />
              <span>{review.year} EV Wrapped — {vehicle.displayName}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <WrappedCard
                icon={Route}
                label="Total Distance"
                value={`${formatNumber(review.totalDistanceKm, 1)} km`}
                sub={`${review.totalDrives} drives • ${formatNumber(review.totalEnergyUsedKwh, 1)} kWh`}
              />
              <WrappedCard
                icon={Leaf}
                label="CO₂ Avoided"
                value={`${formatNumber(review.co2AvoidedKg, 0)} kg`}
                sub={`${review.totalCharges} charges (${formatNumber(review.totalChargedKwh, 1)} kWh)`}
              />
              <WrappedCard
                icon={Award}
                label="Longest Single Drive"
                value={
                  review.longestDrive
                    ? `${formatNumber(review.longestDrive.distanceKm, 1)} km`
                    : '—'
                }
                sub={review.longestDrive ? formatDateShort(review.longestDrive.startedAt) : 'No drives yet'}
              />
              <WrappedCard
                icon={Zap}
                label="Best Efficiency"
                value={
                  review.mostEfficientDrive
                    ? `${formatNumber(review.mostEfficientDrive.efficiencyWhPerKm, 0)} Wh/km`
                    : '—'
                }
                sub={
                  review.mostEfficientDrive
                    ? `${formatNumber(review.mostEfficientDrive.distanceKm, 1)} km trip`
                    : 'No efficiency data'
                }
              />
              <WrappedCard
                icon={Flame}
                label="Longest Road Trip"
                value={
                  review.longestRoadTrip
                    ? `${formatNumber(review.longestRoadTrip.totalDistanceKm, 1)} km`
                    : '—'
                }
                sub={
                  review.longestRoadTrip
                    ? `${review.longestRoadTrip.stopCount} charge stops`
                    : 'No multi-stop road trips'
                }
              />
              <WrappedCard
                icon={MapPin}
                label="Favorite Charger"
                value={review.topChargeLocation ? review.topChargeLocation.location : '—'}
                sub={
                  review.topChargeLocation
                    ? `${review.topChargeLocation.count} sessions • ${formatNumber(review.topChargeLocation.totalKwh, 1)} kWh`
                    : 'No charge locations'
                }
              />
            </div>
          </div>

          {/* Monthly Distance SVG Bar Chart + Driving Heatmap */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3">
              <div className="text-sm font-semibold text-zinc-100">
                {review.year} Monthly Distance (km)
              </div>
              <MonthlyDistanceSvg months={review.monthlyDistanceKm} />
            </div>

            <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-emerald-400" />
                  {review.year} Driving Heatmap (OpenStreetMap)
                </span>
                <span className="text-xs text-zinc-400">{heatPoints.length} GPS points</span>
              </div>
              {heatPoints.length > 0 ? (
                <LeafletMap heatPoints={heatPoints} heightClass="h-56" zoom={11} />
              ) : (
                <div className="h-56 rounded-xl bg-zinc-950/70 border border-zinc-800 flex items-center justify-center text-xs text-zinc-500">
                  No GPS breadcrumbs recorded in {review.year}.
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function WrappedCard({
  icon: Icon,
  label,
  value,
  sub,
}: {
  icon: typeof Route;
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="bg-zinc-950/70 border border-zinc-800/90 rounded-xl p-4 space-y-1">
      <div className="text-xs text-zinc-400 flex items-center gap-1.5">
        <Icon className="w-3.5 h-3.5 text-emerald-400" />
        <span>{label}</span>
      </div>
      <div className="text-lg font-bold text-zinc-100 truncate">{value}</div>
      <div className="text-[11px] text-zinc-500 truncate">{sub}</div>
    </div>
  );
}

function MonthlyDistanceSvg({
  months,
}: {
  months: Array<{ month: string; distanceKm: number }>;
}) {
  const maxDist = Math.max(10, ...months.map((m) => m.distanceKm));
  const W = 520;
  const H = 200;
  const padL = 38;
  const padR = 12;
  const padT = 18;
  const padB = 30;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const slotW = chartW / Math.max(1, months.length);
  const barW = Math.min(26, Math.max(10, slotW * 0.6));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-56">
      {[0, 0.5, 1].map((t) => {
        const y = padT + chartH * (1 - t);
        return (
          <g key={t}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#27272a" strokeDasharray="3 3" />
            <text x={padL - 5} y={y + 3} textAnchor="end" fontSize="9" fill="#71717a">
              {Math.round(maxDist * t)}
            </text>
          </g>
        );
      })}
      {months.map((m, i) => {
        const cx = padL + slotW * i + slotW / 2;
        const h = (m.distanceKm / maxDist) * chartH;
        const shortLabel = m.month.slice(-2);
        return (
          <g key={m.month}>
            <rect
              x={cx - barW / 2}
              y={padT + chartH - h}
              width={barW}
              height={Math.max(2, h)}
              rx="4"
              fill={m.distanceKm > 0 ? '#10b981' : '#27272a'}
            >
              <title>{`${m.month}: ${m.distanceKm.toFixed(1)} km`}</title>
            </rect>
            <text x={cx} y={H - 10} textAnchor="middle" fontSize="9" fill="#a1a1aa">
              {shortLabel}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
