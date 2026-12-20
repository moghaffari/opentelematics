import { useEffect, useState } from 'react';
import { Battery, Clock, Gauge, MapPin, ShieldCheck, Zap } from 'lucide-react';
import { api, ApiError } from '../api/client';
import type { PublicShareResponse } from '../types';
import { formatDateTime, formatNumber, formatRelativeTime, getStateBadgeStyle } from '../utils/format';
import { LeafletMap } from './LeafletMap';
import { VehicleIcon } from './VehicleIcon';

interface PublicShareViewProps {
  token: string;
}

export function PublicShareView({ token }: PublicShareViewProps) {
  const [data, setData] = useState<PublicShareResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;

    async function fetchShare() {
      try {
        const res = await api.getPublicShare(token);
        if (!cancelled) {
          setData(res);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof ApiError
              ? err.message
              : 'This live share link has expired or been revoked.',
          );
          setData(null);
          if (err instanceof ApiError && err.status === 404 && timer !== null) {
            window.clearInterval(timer);
            timer = null;
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    timer = window.setInterval(() => {
      void fetchShare();
    }, 30_000);
    void fetchShare();

    return () => {
      cancelled = true;
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
  }, [token]);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-2xl space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Zap className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight">OpenTelematics Live Share</div>
              <div className="text-[11px] text-zinc-500">Privacy-Safe Read-Only View</div>
            </div>
          </div>
          {data && (
            <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800">
              <Clock className="w-3.5 h-3.5 text-emerald-400" />
              Expires {formatDateTime(data.expiresAt)}
            </span>
          )}
        </div>

        {loading ? (
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-10 text-center text-sm text-zinc-400">
            Loading live vehicle status…
          </div>
        ) : error || !data ? (
          <div className="bg-zinc-900/80 border border-rose-500/30 rounded-2xl p-8 text-center space-y-2">
            <div className="text-base font-semibold text-rose-300">Share Link Unavailable</div>
            <p className="text-xs text-zinc-400">{error ?? 'Link expired or revoked.'}</p>
          </div>
        ) : (
          <div className="bg-zinc-900/85 border border-zinc-800 rounded-2xl p-5 space-y-5 shadow-2xl">
            {/* Vehicle Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800">
                  <VehicleIcon
                    model={data.vehicle.model}
                    make={data.vehicle.make}
                    color={data.vehicle.color}
                    size="lg"
                  />
                </div>
                <div>
                  <div className="text-xs text-emerald-400 font-medium">{data.label}</div>
                  <h1 className="text-xl font-bold text-zinc-100">{data.vehicle.displayName}</h1>
                  <div className="flex items-center gap-2 mt-1">
                    {(() => {
                      const b = getStateBadgeStyle(data.vehicle.state);
                      return (
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${b.bg} ${b.text}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${b.dot}`} />
                          {b.label}
                        </span>
                      );
                    })()}
                    <span className="text-xs text-zinc-500">
                      Updated {formatRelativeTime(data.telemetry.timestamp)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Key Stats */}
            <div className="grid grid-cols-3 gap-3">
              <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3">
                <div className="text-[11px] text-zinc-500 flex items-center gap-1">
                  <Battery className="w-3.5 h-3.5 text-emerald-400" />
                  Battery SoC
                </div>
                <div className="text-lg font-bold text-zinc-100 mt-0.5">
                  {data.telemetry.soc != null ? `${Math.round(data.telemetry.soc)}%` : '—'}
                </div>
              </div>
              <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3">
                <div className="text-[11px] text-zinc-500 flex items-center gap-1">
                  <Zap className="w-3.5 h-3.5 text-cyan-400" />
                  Est. Range
                </div>
                <div className="text-lg font-bold text-zinc-100 mt-0.5">
                  {data.telemetry.rangeKm != null
                    ? `${formatNumber(data.telemetry.rangeKm, 0)} km`
                    : '—'}
                </div>
              </div>
              <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3">
                <div className="text-[11px] text-zinc-500 flex items-center gap-1">
                  <Gauge className="w-3.5 h-3.5 text-amber-400" />
                  Speed
                </div>
                <div className="text-lg font-bold text-zinc-100 mt-0.5">
                  {data.telemetry.speedKmh != null
                    ? `${formatNumber(data.telemetry.speedKmh, 0)} km/h`
                    : '0 km/h'}
                </div>
              </div>
            </div>

            {/* Location Map or Privacy-Masked Badge */}
            {data.telemetry.location.fuzzed ? (
              <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-6 text-center space-y-2">
                <ShieldCheck className="w-8 h-8 text-emerald-400 mx-auto" />
                <div className="text-sm font-semibold text-emerald-300">
                  Location masked inside a protected privacy zone
                </div>
                <p className="text-xs text-zinc-400">
                  GPS coordinates are automatically hidden whenever the vehicle is near a protected geofence.
                </p>
              </div>
            ) : data.telemetry.location.latitude != null &&
              data.telemetry.location.longitude != null ? (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                  <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Live Location (OpenStreetMap)</span>
                </div>
                <LeafletMap
                  heightClass="h-72"
                  zoom={14}
                  marker={{
                    latitude: data.telemetry.location.latitude,
                    longitude: data.telemetry.location.longitude,
                    title: data.vehicle.displayName,
                    subtitle:
                      data.telemetry.soc != null
                        ? `${Math.round(data.telemetry.soc)}% SoC`
                        : undefined,
                  }}
                />
              </div>
            ) : (
              <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-6 text-center text-xs text-zinc-500">
                No GPS coordinates available yet.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
