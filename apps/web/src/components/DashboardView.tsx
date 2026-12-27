import { useState } from 'react';
import {
  Activity,
  Battery,
  BatteryCharging,
  Car,
  Clock,
  Cpu,
  DoorClosed,
  FastForward,
  Gauge,
  Lock,
  MapPin,
  Moon,
  ParkingSquare,
  Pencil,
  Play,
  RefreshCw,
  Shield,
  Thermometer,
  Unlock,
  X,
  Zap,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import type { DemoAction, Vehicle } from '../types';
import {
  formatNumber,
  formatRelativeTime,
  getStateBadgeStyle,
  hasAnyCapability,
  hasCapability,
} from '../utils/format';
import { LeafletMap } from './LeafletMap';
import {
  resolveVehiclePaint,
  TESLA_MODEL_PRESETS,
  VEHICLE_PAINT_PRESETS,
  VehicleIcon,
} from './VehicleIcon';

interface DashboardViewProps {
  vehicle: Vehicle | null;
  demoMode: boolean;
  onRefreshVehicles: () => Promise<void>;
  onVehicleUpdated?: () => Promise<void>;
}

export function DashboardView({
  vehicle,
  demoMode,
  onRefreshVehicles,
  onVehicleUpdated,
}: DashboardViewProps) {
  const [polling, setPolling] = useState(false);
  const [simBusy, setSimBusy] = useState<DemoAction | null>(null);
  const [notice, setNotice] = useState<{ kind: 'info' | 'warn' | 'error'; text: string } | null>(
    null,
  );

  // Customize Vehicle modal state
  const [customizing, setCustomizing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editModel, setEditModel] = useState('');
  const [editColor, setEditColor] = useState('');
  const [editCapacity, setEditCapacity] = useState('');
  const [savingCustom, setSavingCustom] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);

  if (!vehicle) {
    return (
      <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center space-y-2">
        <Car className="w-10 h-10 text-zinc-600 mx-auto" />
        <h2 className="text-lg font-semibold text-zinc-200">No Vehicle Selected</h2>
        <p className="text-sm text-zinc-400">
          Connect a read-only vehicle provider on one of the Setup pages or enable Simulator Demo Mode.
        </p>
      </div>
    );
  }

  const snap = vehicle.latestSnapshot;
  const badge = getStateBadgeStyle(vehicle.state);
  const soc = snap?.battery?.soc ?? null;
  const rangeKm = snap?.battery?.rangeKm ?? snap?.battery?.estRangeKm ?? null;
  // Some makers leave values out; that must not read as "standing still" or "closed"
  const reportsMotion = snap?.drive?.gear != null || snap?.drive?.speedKmh != null;
  const isKnown = (parts?: Record<string, boolean | undefined>) =>
    Object.values(parts ?? {}).some((v) => v != null);
  const doorsKnown = isKnown(snap?.closures?.doorsOpen);
  const windowsKnown = isKnown(snap?.closures?.windowsOpen);
  const odometerKm = snap?.drive?.odometerKm ?? vehicle.odometerKm ?? null;

  async function handleSleepSafeRefresh() {
    if (!vehicle) return;
    setPolling(true);
    setNotice(null);
    try {
      const res = await api.pollVehicle(vehicle.id);
      await onRefreshVehicles();
      if (res.skipped) {
        setNotice({
          kind: 'warn',
          text: res.reason ?? 'Poll skipped (vehicle asleep or offline — never woken in read-only mode).',
        });
      } else {
        setNotice({
          kind: 'info',
          text: 'Telemetry refreshed (sleep-safe read-only poll).',
        });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to poll vehicle',
      });
    } finally {
      setPolling(false);
    }
  }

  async function handleDemoAction(action: DemoAction, seconds?: number) {
    if (!vehicle) return;
    setSimBusy(action);
    setNotice(null);
    try {
      await api.triggerDemoAction(vehicle.id, action, seconds);
      await onRefreshVehicles();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Simulator action failed',
      });
    } finally {
      setSimBusy(null);
    }
  }

  function openCustomizeModal() {
    if (!vehicle) return;
    setEditName(vehicle.displayName);
    setEditModel(vehicle.model ?? '');
    setEditColor(vehicle.color ?? 'Stealth Grey');
    setEditCapacity(vehicle.nominalBatteryCapacityKwh?.toString() ?? '');
    setCustomError(null);
    setCustomizing(true);
  }

  async function handleSaveCustomization(e: React.FormEvent) {
    e.preventDefault();
    if (!vehicle) return;
    const trimmedName = editName.trim();
    if (!trimmedName) {
      setCustomError('Vehicle name cannot be empty.');
      return;
    }
    setSavingCustom(true);
    setCustomError(null);
    try {
      await api.updateVehicle(vehicle.id, {
        displayName: trimmedName,
        model: editModel.trim() || null,
        color: editColor.trim() || null,
        ...(!capacityReported && {
          nominalBatteryCapacityKwh: editCapacity.trim() ? Number(editCapacity) : null,
        }),
      });
      await (onVehicleUpdated ?? onRefreshVehicles)();
      setCustomizing(false);
      setNotice({ kind: 'info', text: 'Vehicle profile updated.' });
    } catch (err) {
      setCustomError(err instanceof ApiError ? err.message : 'Failed to update vehicle');
    } finally {
      setSavingCustom(false);
    }
  }

  // Some makers report the capacity, and their value always wins
  const capacityReported =
    typeof (vehicle.extensions?.batteryCapacityKwh ?? snap?.battery?.capacityKwh) === 'number';

  const stateMarkerColor =
    vehicle.state === 'driving'
      ? '#06b6d4'
      : vehicle.state === 'charging'
        ? '#10b981'
        : vehicle.state === 'asleep'
          ? '#818cf8'
          : '#f59e0b';

  const anyDoorOpen = snap?.closures?.doorsOpen
    ? Object.values(snap.closures.doorsOpen).some(Boolean)
    : false;
  const anyWindowOpen = snap?.closures?.windowsOpen
    ? Object.values(snap.closures.windowsOpen).some(Boolean)
    : false;

  return (
    <div className="space-y-5">
      {/* Demo Mode Simulation Bar */}
      {demoMode && (
        <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-2xl p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-emerald-200">
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-500/30 font-semibold text-emerald-300">
              SIMULATOR DEMO
            </span>
            <span className="text-zinc-300">
              Trigger simulated vehicle states for <strong>{vehicle.displayName}</strong>:
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <SimButton
              label="Start Drive"
              icon={Play}
              busy={simBusy === 'drive'}
              disabled={simBusy !== null}
              onClick={() => handleDemoAction('drive', 120)}
            />
            <SimButton
              label="Charge AC"
              icon={BatteryCharging}
              busy={simBusy === 'charge_ac'}
              disabled={simBusy !== null}
              onClick={() => handleDemoAction('charge_ac', 300)}
            />
            <SimButton
              label="Charge DC"
              icon={Zap}
              busy={simBusy === 'charge_dc'}
              disabled={simBusy !== null}
              onClick={() => handleDemoAction('charge_dc', 300)}
            />
            <SimButton
              label="Park"
              icon={ParkingSquare}
              busy={simBusy === 'park'}
              disabled={simBusy !== null}
              onClick={() => handleDemoAction('park')}
            />
            <SimButton
              label="Sleep"
              icon={Moon}
              busy={simBusy === 'sleep'}
              disabled={simBusy !== null}
              onClick={() => handleDemoAction('sleep')}
            />
            <SimButton
              label="Tick +5m"
              icon={FastForward}
              busy={simBusy === 'tick'}
              disabled={simBusy !== null}
              onClick={() => handleDemoAction('tick', 300)}
            />
          </div>
        </div>
      )}

      {/* Status Header */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 min-w-0">
          <div className="px-3 py-2 rounded-xl bg-zinc-950/80 border border-zinc-800/90 flex items-center justify-center shrink-0">
            <VehicleIcon
              model={vehicle.model}
              make={vehicle.make}
              color={vehicle.color}
              size="lg"
            />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-zinc-100 truncate">
                {vehicle.displayName}
              </h1>
              <button
                type="button"
                onClick={openCustomizeModal}
                title="Customize vehicle name, model silhouette, paint color & battery capacity"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-emerald-300 hover:bg-zinc-800 border border-transparent hover:border-zinc-700 transition cursor-pointer"
                aria-label="Customize vehicle"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${badge.bg} ${badge.text}`}
              >
                <span className={`w-2 h-2 rounded-full ${badge.dot}`} />
                {badge.label}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-400 border border-zinc-700/60">
                Read-Only Telemetry
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
              <span>
                {vehicle.make} {vehicle.model ?? ''} {vehicle.year ? `(${vehicle.year})` : ''}
                {vehicle.trim ? ` • ${vehicle.trim}` : ''}
                {vehicle.color ? ` • ${vehicle.color}` : ''}
              </span>
              <span className="text-zinc-600">•</span>
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-zinc-500" />
                Freshness: {formatRelativeTime(snap?.timestamp ?? vehicle.lastSeenAt)}
                {/* Some makers answer from their servers, where the car's data can be older */}
                {typeof snap?.extensions?.reportedAt === 'number' &&
                  ` (car last reported ${formatRelativeTime(snap.extensions.reportedAt)})`}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSleepSafeRefresh}
          disabled={polling}
          title="Non-waking poll: checks online state first and never wakes a sleeping vehicle"
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${polling ? 'animate-spin text-emerald-400' : ''}`} />
          {polling ? 'Polling…' : 'Refresh (Sleep-Safe)'}
        </button>
      </div>

      {/* Customize Vehicle Modal */}
      {customizing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-zinc-100">Customize Vehicle</h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Change the name, model silhouette, paint color, and battery capacity.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustomizing(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Live Preview */}
            <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col items-center justify-center gap-2">
              <VehicleIcon
                model={editModel || vehicle.model}
                make={vehicle.make}
                color={editColor}
                size="lg"
              />
              <div className="text-xs font-semibold text-zinc-200">
                {editName.trim() || vehicle.displayName}
              </div>
              <div className="text-[11px] text-zinc-500">
                {editModel.trim() || 'Generic EV'} • {editColor.trim() || 'Default Paint'}
              </div>
            </div>

            <form onSubmit={handleSaveCustomization} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Custom Name
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="My Model Y"
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-zinc-300">
                  Model Silhouette
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {TESLA_MODEL_PRESETS.map((preset) => {
                    const active = editModel.trim().toLowerCase() === preset.toLowerCase();
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setEditModel(preset)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
                          active
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                            : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  value={editModel}
                  onChange={(e) => setEditModel(e.target.value)}
                  placeholder="Or type any model (e.g., Ioniq 5, Polestar 2)"
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-zinc-300">Paint Color</label>
                <div className="flex flex-wrap items-center gap-2">
                  {VEHICLE_PAINT_PRESETS.map((swatch) => {
                    const active =
                      editColor.trim().toLowerCase() === swatch.name.toLowerCase() ||
                      editColor.trim().toLowerCase() === swatch.hex.toLowerCase();
                    return (
                      <button
                        key={swatch.name}
                        type="button"
                        title={swatch.name}
                        onClick={() => setEditColor(swatch.name)}
                        className={`w-7 h-7 rounded-full border-2 transition cursor-pointer ${
                          active
                            ? 'border-emerald-400 scale-110 ring-2 ring-emerald-400/30'
                            : 'border-zinc-700 hover:scale-105'
                        }`}
                        style={{ backgroundColor: swatch.hex }}
                        aria-label={swatch.name}
                      />
                    );
                  })}
                  <label
                    title="Pick custom hex color"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300 cursor-pointer hover:border-zinc-700"
                  >
                    <input
                      type="color"
                      value={resolveVehiclePaint(editColor).fill}
                      onChange={(e) => setEditColor(e.target.value)}
                      className="w-4 h-4 bg-transparent border-0 p-0 cursor-pointer"
                    />
                    <span>Custom</span>
                  </label>
                </div>
              </div>

              <div>
                <label
                  htmlFor="battery-capacity"
                  className="block text-xs font-medium text-zinc-300 mb-1"
                >
                  Battery Capacity (kWh)
                </label>
                <input
                  id="battery-capacity"
                  type="number"
                  min={1}
                  max={300}
                  step="any"
                  disabled={capacityReported}
                  value={editCapacity}
                  onChange={(e) => setEditCapacity(e.target.value)}
                  placeholder="e.g., 75"
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 disabled:opacity-60 focus:outline-none focus:border-emerald-500"
                />
                <p className="text-[11px] text-zinc-500 mt-1">
                  {capacityReported
                    ? 'Reported by the car.'
                    : 'Usable capacity. Used to estimate the energy and efficiency of your drives, including past ones.'}
                </p>
              </div>

              {customError && (
                <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
                  {customError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCustomizing(false)}
                  className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCustom}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
                >
                  {savingCustom ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {notice && (
        <div
          className={`text-xs rounded-xl px-4 py-2.5 border ${
            notice.kind === 'error'
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              : notice.kind === 'warn'
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Primary Telemetry Cards Grid (Capability-Driven) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* Battery Card */}
        {hasCapability(vehicle, 'battery') && (
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 flex items-center justify-between gap-4">
            <div className="space-y-2 flex-1 min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                <Battery className="w-4 h-4 text-emerald-400" />
                <span>Battery &amp; Range</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-bold tracking-tight text-zinc-100">
                  {soc != null ? `${Math.round(soc)}%` : '—'}
                </span>
                {rangeKm != null && (
                  <span className="text-sm text-zinc-400 font-medium">
                    {formatNumber(rangeKm, 0)} km
                  </span>
                )}
              </div>
              <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(0, soc ?? 0))}%` }}
                />
              </div>
              <div className="text-[11px] text-zinc-500 flex items-center gap-3">
                {snap?.battery?.capacityKwh && (
                  <span>Pack: {formatNumber(snap.battery.capacityKwh, 1)} kWh</span>
                )}
                {snap?.battery?.voltage && (
                  <span>{formatNumber(snap.battery.voltage, 0)} V</span>
                )}
              </div>
            </div>
            <SocRing soc={soc ?? 0} />
          </div>
        )}

        {/* Odometer & Live Drive Telemetry */}
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
              <Gauge className="w-4 h-4 text-cyan-400" />
              <span>Odometer &amp; Motion</span>
            </div>
            {snap?.drive?.gear && (
              <span className="px-2 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-xs font-mono font-bold text-cyan-300">
                Gear {snap.drive.gear}
              </span>
            )}
          </div>
          <div className="text-2xl font-bold tracking-tight text-zinc-100">
            {odometerKm != null ? `${formatNumber(odometerKm, 1)} km` : '—'}
          </div>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <MetricPill
              label="Speed"
              value={snap?.drive?.speedKmh != null ? `${formatNumber(snap.drive.speedKmh, 0)} km/h` : reportsMotion ? '0 km/h' : '—'}
            />
            <MetricPill
              label="Power"
              value={snap?.drive?.powerKw != null ? `${formatNumber(snap.drive.powerKw, 1)} kW` : reportsMotion ? '0.0 kW' : '—'}
            />
          </div>
        </div>

        {/* Charging Status (Read-Only) */}
        {hasCapability(vehicle, 'charging') && (
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                <BatteryCharging className="w-4 h-4 text-emerald-400" />
                <span>Charging Status</span>
              </div>
              <span
                className={`text-[11px] font-medium px-2 py-0.5 rounded-full capitalize ${
                  snap?.charging?.state === 'charging'
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'bg-zinc-800 text-zinc-400'
                }`}
              >
                {snap?.charging?.state ?? 'disconnected'}
              </span>
            </div>

            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-bold text-zinc-100">
                {snap?.charging?.powerKw != null ? `${formatNumber(snap.charging.powerKw, 1)} kW` : snap?.charging?.state === 'charging' ? '—' : '0.0 kW'}
              </span>
              {snap?.charging?.fastChargerPresent && (
                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300">
                  DC Fast
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1">
              <MetricPill
                label="Limit"
                value={
                  snap?.charging?.chargeLimitSoc != null ? `${snap.charging.chargeLimitSoc}%` : '—'
                }
              />
              <MetricPill
                label="Voltage"
                value={snap?.charging?.voltage != null ? `${snap.charging.voltage} V` : '—'}
              />
              <MetricPill
                label="Added"
                value={
                  snap?.charging?.energyAddedKwh != null
                    ? `${formatNumber(snap.charging.energyAddedKwh, 1)} kWh`
                    : '—'
                }
              />
            </div>
          </div>
        )}

        {/* Climate (Read-Only) */}
        {hasCapability(vehicle, 'climate') && (
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                <Thermometer className="w-4 h-4 text-amber-400" />
                <span>Climate (Read-Only)</span>
              </div>
              <span
                className={`text-[11px] px-2 py-0.5 rounded-full ${
                  snap?.climate?.isClimateOn
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                    : 'bg-zinc-800 text-zinc-400'
                }`}
              >
                {snap?.climate?.isClimateOn ? 'HVAC Active' : 'HVAC Off'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-3">
                <div className="text-[11px] text-zinc-500">Cabin Inside</div>
                <div className="text-xl font-bold text-zinc-100 mt-0.5">
                  {snap?.climate?.insideTempC != null
                    ? `${formatNumber(snap.climate.insideTempC, 1)}°C`
                    : '—'}
                </div>
              </div>
              <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-3">
                <div className="text-[11px] text-zinc-500">Ambient Outside</div>
                <div className="text-xl font-bold text-zinc-100 mt-0.5">
                  {snap?.climate?.outsideTempC != null
                    ? `${formatNumber(snap.climate.outsideTempC, 1)}°C`
                    : '—'}
                </div>
              </div>
            </div>
            {snap?.climate?.driverTempSettingC != null && (
              <div className="text-[11px] text-zinc-500">
                Target cabin setpoint: {formatNumber(snap.climate.driverTempSettingC, 1)}°C
              </div>
            )}
          </div>
        )}

        {/* Closures & Security (Strictly Read-Only Status Indicators) */}
        {hasAnyCapability(vehicle, ['locks', 'closures', 'sentry', 'windows', 'trunk', 'frunk']) && (
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
              <Shield className="w-4 h-4 text-indigo-400" />
              <span>Security &amp; Closures (Read-Only)</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(hasCapability(vehicle, 'locks') || snap?.closures?.locked != null) && (
                <StatusBadge
                  icon={snap?.closures?.locked ? Lock : Unlock}
                  label="Locks"
                  value={snap?.closures?.locked == null ? 'Unknown' : snap.closures.locked ? 'Locked' : 'Unlocked'}
                  good={Boolean(snap?.closures?.locked)}
                />
              )}
              {hasCapability(vehicle, 'sentry') && (
                <StatusBadge
                  icon={Shield}
                  label="Sentry"
                  value={snap?.closures?.sentryMode ? 'Armed' : 'Off'}
                  good={Boolean(snap?.closures?.sentryMode)}
                />
              )}
              {hasCapability(vehicle, 'closures') && (
                <StatusBadge
                  icon={DoorClosed}
                  label="Doors"
                  value={!doorsKnown ? 'Unknown' : anyDoorOpen ? 'Open' : 'All Closed'}
                  good={doorsKnown && !anyDoorOpen}
                />
              )}
              {(hasCapability(vehicle, 'windows') || windowsKnown) && (
                <StatusBadge
                  icon={Activity}
                  label="Windows"
                  value={anyWindowOpen ? 'Vented' : 'Closed'}
                  good={!anyWindowOpen}
                />
              )}
              {(hasCapability(vehicle, 'trunk') || snap?.closures?.trunkOpen != null) && (
                <StatusBadge
                  icon={DoorClosed}
                  label="Trunk"
                  value={snap?.closures?.trunkOpen ? 'Open' : 'Closed'}
                  good={!snap?.closures?.trunkOpen}
                />
              )}
              {(hasCapability(vehicle, 'frunk') || snap?.closures?.frunkOpen != null) && (
                <StatusBadge
                  icon={DoorClosed}
                  label="Frunk"
                  value={snap?.closures?.frunkOpen ? 'Open' : 'Closed'}
                  good={!snap?.closures?.frunkOpen}
                />
              )}
            </div>
          </div>
        )}

        {/* TPMS Tire Pressures */}
        {hasCapability(vehicle, 'tires') && (
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                <Activity className="w-4 h-4 text-emerald-400" />
                <span>TPMS Tire Pressures</span>
              </div>
              {snap?.tires?.warning && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
                  Low Pressure
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <MetricPill
                label="Front Left"
                value={
                  snap?.tires?.pressureBar?.fl != null
                    ? `${formatNumber(snap.tires.pressureBar.fl, 2)} bar`
                    : '—'
                }
              />
              <MetricPill
                label="Front Right"
                value={
                  snap?.tires?.pressureBar?.fr != null
                    ? `${formatNumber(snap.tires.pressureBar.fr, 2)} bar`
                    : '—'
                }
              />
              <MetricPill
                label="Rear Left"
                value={
                  snap?.tires?.pressureBar?.rl != null
                    ? `${formatNumber(snap.tires.pressureBar.rl, 2)} bar`
                    : '—'
                }
              />
              <MetricPill
                label="Rear Right"
                value={
                  snap?.tires?.pressureBar?.rr != null
                    ? `${formatNumber(snap.tires.pressureBar.rr, 2)} bar`
                    : '—'
                }
              />
            </div>
          </div>
        )}

        {/* Software Version */}
        {hasCapability(vehicle, 'software') && (
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
              <Cpu className="w-4 h-4 text-zinc-400" />
              <span>Vehicle Firmware</span>
            </div>
            <div className="text-lg font-mono font-semibold text-zinc-100">
              {snap?.software?.version ?? 'Unknown'}
            </div>
            <div className="text-xs text-zinc-400">
              Update status:{' '}
              <span className="text-zinc-200 capitalize">
                {snap?.software?.updateStatus ?? 'none'}
              </span>
              {snap?.software?.updateVersion ? ` (${snap.software.updateVersion})` : ''}
            </div>
          </div>
        )}
      </div>

      {/* Embedded OpenStreetMap Live Location Card */}
      {hasCapability(vehicle, 'location') && (
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <MapPin className="w-4 h-4 text-emerald-400" />
              <span>Live Location (OpenStreetMap)</span>
            </div>
            {snap?.location && (
              <div className="text-xs font-mono text-zinc-400">
                {snap.location.latitude.toFixed(5)}, {snap.location.longitude.toFixed(5)}
                {snap.location.elevationM != null
                  ? ` • ${Math.round(snap.location.elevationM)} m`
                  : ''}
              </div>
            )}
          </div>

          {snap?.location ? (
            <LeafletMap
              heightClass="h-80"
              zoom={14}
              marker={{
                latitude: snap.location.latitude,
                longitude: snap.location.longitude,
                title: vehicle.displayName,
                subtitle: `${badge.label}${soc != null ? ` • ${Math.round(soc)}% SoC` : ''}`,
                heading: snap.location.heading,
                stateColor: stateMarkerColor,
              }}
            />
          ) : (
            <div className="h-48 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center justify-center text-xs text-zinc-500">
              No GPS coordinates received yet.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SocRing({ soc }: { soc: number }) {
  const clamped = Math.min(100, Math.max(0, soc));
  const r = 28;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  return (
    <svg className="w-20 h-20 shrink-0 -rotate-90" viewBox="0 0 72 72">
      <circle cx="36" cy="36" r={r} fill="none" stroke="#27272a" strokeWidth="6" />
      <circle
        cx="36"
        cy="36"
        r={r}
        fill="none"
        stroke="#10b981"
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={offset}
        className="transition-all duration-500"
      />
    </svg>
  );
}

function MetricPill({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl px-2.5 py-2">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</div>
      <div className="text-xs font-semibold text-zinc-200 mt-0.5 truncate">{value}</div>
    </div>
  );
}

function StatusBadge({
  icon: Icon,
  label,
  value,
  good,
}: {
  icon: typeof Lock;
  label: string;
  value: string;
  good: boolean;
}) {
  return (
    <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl px-2.5 py-2 flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5 min-w-0">
        <Icon className={`w-3.5 h-3.5 shrink-0 ${good ? 'text-emerald-400' : 'text-amber-400'}`} />
        <span className="text-[11px] text-zinc-400 truncate">{label}</span>
      </div>
      <span className={`text-[11px] font-semibold shrink-0 ${good ? 'text-zinc-200' : 'text-amber-300'}`}>
        {value}
      </span>
    </div>
  );
}

function SimButton({
  label,
  icon: Icon,
  busy,
  disabled,
  onClick,
}: {
  label: string;
  icon: typeof Play;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 border border-zinc-700/80 text-xs font-medium text-zinc-200 transition cursor-pointer"
    >
      <Icon className={`w-3.5 h-3.5 text-emerald-400 ${busy ? 'animate-pulse' : ''}`} />
      <span>{label}</span>
    </button>
  );
}
