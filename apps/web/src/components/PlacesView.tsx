import { useEffect, useState } from 'react';
import { Bot, Clock, DollarSign, EyeOff, MapPin, Plus, Sparkles, Star, Tag, Trash2 } from 'lucide-react';
import { api, ApiError } from '../api/client';
import type { AutoTagRule, Geofence, Tariff, TouSlot, Vehicle } from '../types';
import { formatCurrency } from '../utils/format';
import { IS_STATIC_DEMO } from '../utils/env';
import { LeafletMap } from './LeafletMap';

/** How a place appears in AI answers: its own AI name, or hidden as "unnamed place". */
function PlaceAiControls({ place, onSaved }: { place: Geofence; onSaved: (g: Geofence) => void }) {
  const [aiName, setAiName] = useState(place.aiName ?? '');
  const [hidden, setHidden] = useState(place.hiddenFromAi === true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: { aiName?: string; hiddenFromAi?: boolean }) {
    const wasHidden = hidden;
    // Show the switch at once; put it back if the save fails.
    if (next.hiddenFromAi !== undefined) setHidden(next.hiddenFromAi);
    setBusy(true);
    setError(null);
    try {
      const { geofence } = await api.createGeofence({
        id: place.id,
        name: place.name,
        latitude: place.latitude,
        longitude: place.longitude,
        radiusM: place.radiusM,
        tariffId: place.tariffId ?? null,
        aiName: next.aiName ?? aiName,
        hiddenFromAi: next.hiddenFromAi ?? hidden,
      });
      onSaved(geofence);
    } catch (err) {
      setHidden(wasHidden);
      setError(err instanceof ApiError ? err.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
      <Bot className="w-3.5 h-3.5 text-violet-400" aria-hidden />
      <input
        value={aiName}
        onChange={(e) => setAiName(e.target.value)}
        onBlur={() => {
          if (aiName.trim() !== (place.aiName ?? '')) void save({ aiName });
        }}
        maxLength={80}
        disabled={busy || hidden}
        placeholder="Name for AI (optional)"
        aria-label={`Name for AI assistants for ${place.name}`}
        className="w-40 bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1 text-zinc-200 placeholder:text-zinc-600 disabled:opacity-50"
      />
      <label className="inline-flex items-center gap-1.5 text-zinc-400 cursor-pointer">
        <input
          type="checkbox"
          checked={hidden}
          disabled={busy}
          onChange={(e) => void save({ hiddenFromAi: e.target.checked })}
        />
        <EyeOff className="w-3.5 h-3.5" aria-hidden />
        Hide from AI
      </label>
      {error && <span className="text-rose-400">{error}</span>}
    </div>
  );
}

interface PlacesViewProps {
  vehicle: Vehicle | null;
  /** Only the owner may change places; the server refuses everyone else. */
  isOwner: boolean;
}

export function PlacesView({ vehicle, isOwner }: PlacesViewProps) {
  const [geofences, setGeofences] = useState<Geofence[]>([]);
  const [tariffs, setTariffs] = useState<Tariff[]>([]);
  const [rules, setRules] = useState<AutoTagRule[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retagMsg, setRetagMsg] = useState<string | null>(null);
  const [retagging, setRetagging] = useState(false);

  // Geofence form
  const [gfName, setGfName] = useState('');
  const [gfLat, setGfLat] = useState('52.5200');
  const [gfLon, setGfLon] = useState('13.4050');
  const [gfRadius, setGfRadius] = useState('150');
  const [gfBusy, setGfBusy] = useState(false);

  // Tariff form (+ optional TOU off-peak slot)
  const [tfName, setTfName] = useState('');
  const [tfCost, setTfCost] = useState('0.32');
  const [tfCurrency, setTfCurrency] = useState('EUR');
  const [tfGeofenceId, setTfGeofenceId] = useState('');
  const [tfDefault, setTfDefault] = useState(false);
  const [touEnabled, setTouEnabled] = useState(false);
  const [touStartHour, setTouStartHour] = useState('22');
  const [touEndHour, setTouEndHour] = useState('6');
  const [touPrice, setTouPrice] = useState('0.18');
  const [tfBusy, setTfBusy] = useState(false);

  // Auto-Tag Rule form
  const [ruleName, setRuleName] = useState('');
  const [ruleTag, setRuleTag] = useState<'business' | 'private'>('business');
  const [ruleStartGf, setRuleStartGf] = useState('');
  const [ruleEndGf, setRuleEndGf] = useState('');
  const [ruleStartHour, setRuleStartHour] = useState('');
  const [ruleEndHour, setRuleEndHour] = useState('');
  const [rulePriority, setRulePriority] = useState('10');
  const [ruleBusy, setRuleBusy] = useState(false);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [gfRes, tfRes, rulesRes] = await Promise.all([
        api.listGeofences(),
        api.listTariffs(),
        api.listAutoTagRules().catch(() => ({ rules: [] as AutoTagRule[] })),
      ]);
      setGeofences(gfRes.geofences);
      setTariffs(tfRes.tariffs);
      setRules(rulesRes.rules);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load places & tariffs');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function useCurrentVehicleCoords() {
    const loc = vehicle?.latestSnapshot?.location;
    if (!loc) return;
    setGfLat(loc.latitude.toFixed(5));
    setGfLon(loc.longitude.toFixed(5));
  }

  async function handleCreateGeofence(e: React.FormEvent) {
    e.preventDefault();
    setGfBusy(true);
    setError(null);
    try {
      const res = await api.createGeofence({
        name: gfName.trim(),
        latitude: Number(gfLat),
        longitude: Number(gfLon),
        radiusM: Number(gfRadius),
      });
      setGeofences((prev) => [...prev, res.geofence]);
      setGfName('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create geofence');
    } finally {
      setGfBusy(false);
    }
  }

  async function handleDeleteGeofence({ id, hiddenFromAi }: Geofence) {
    // Its name and coordinates are only withheld from AI answers while the place exists
    if (
      hiddenFromAi &&
      !window.confirm(
        'This place is hidden from AI. After deleting it, AI assistants with the Locations switch can see the addresses and coordinates of past drives and charges there. Delete it?',
      )
    ) {
      return;
    }
    setError(null);
    try {
      await api.deleteGeofence(id);
      setGeofences((prev) => prev.filter((g) => g.id !== id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete geofence');
    }
  }

  async function handleCreateTariff(e: React.FormEvent) {
    e.preventDefault();
    setTfBusy(true);
    setError(null);
    try {
      let touSchedule: TouSlot[] | undefined;
      if (touEnabled) {
        touSchedule = [
          {
            startHour: Math.max(0, Math.min(23, Math.floor(Number(touStartHour) || 0))),
            endHour: Math.max(0, Math.min(23, Math.floor(Number(touEndHour) || 0))),
            costPerKwh: Math.max(0, Number(touPrice) || 0),
          },
        ];
      }
      const res = await api.createTariff({
        name: tfName.trim(),
        costPerKwh: Number(tfCost),
        currency: tfCurrency.trim().toUpperCase() || 'EUR',
        geofenceId: tfGeofenceId || null,
        isDefault: tfDefault,
        touSchedule,
      });
      setTariffs((prev) => [...prev, res.tariff]);
      setTfName('');
      setTfGeofenceId('');
      setTfDefault(false);
      setTouEnabled(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create tariff');
    } finally {
      setTfBusy(false);
    }
  }

  async function handleCreateRule(e: React.FormEvent) {
    e.preventDefault();
    if (!ruleName.trim()) return;
    setRuleBusy(true);
    setError(null);
    try {
      const res = await api.createAutoTagRule({
        name: ruleName.trim(),
        tag: ruleTag,
        startGeofenceId: ruleStartGf || null,
        endGeofenceId: ruleEndGf || null,
        startHour: ruleStartHour.trim() !== '' ? Number(ruleStartHour) : null,
        endHour: ruleEndHour.trim() !== '' ? Number(ruleEndHour) : null,
        priority: Number(rulePriority) || 0,
      });
      setRules((prev) => [...prev, res.rule].sort((a, b) => b.priority - a.priority));
      setRuleName('');
      setRuleStartGf('');
      setRuleEndGf('');
      setRuleStartHour('');
      setRuleEndHour('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create auto-tag rule');
    } finally {
      setRuleBusy(false);
    }
  }

  async function handleDeleteRule(id: string) {
    setError(null);
    try {
      await api.deleteAutoTagRule(id);
      setRules((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete rule');
    }
  }

  async function handleRetagDrives() {
    if (!vehicle) return;
    setRetagging(true);
    setRetagMsg(null);
    setError(null);
    try {
      const res = await api.retagDrives(vehicle.id);
      setRetagMsg(
        `Applied rules to ${vehicle.displayName}: ${res.updatedCount} untagged drive${res.updatedCount === 1 ? '' : 's'} classified.`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to retag drives');
    } finally {
      setRetagging(false);
    }
  }

  async function handleDeleteTariff(id: string) {
    setError(null);
    try {
      await api.deleteTariff(id);
      setTariffs((prev) => prev.filter((t) => t.id !== id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete tariff');
    }
  }

  const circles = geofences.map((g) => ({
    lat: g.latitude,
    lon: g.longitude,
    radiusM: g.radiusM,
    label: g.name,
  }));

  const geofenceNameById = new Map(geofences.map((g) => [g.id, g.name]));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-zinc-100">
          Places &amp; Charging Tariffs
        </h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Define OpenStreetMap geofences (Home, Office, Superchargers) and per-location electricity rates for automatic charge cost calculation.
        </p>
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      {/* OpenStreetMap Geofence Overview */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <MapPin className="w-4 h-4 text-emerald-400" />
            <span>Geofences Map (OpenStreetMap)</span>
          </div>
          <span className="text-xs text-zinc-400">{geofences.length} active zones</span>
        </div>
        <LeafletMap circles={circles} heightClass="h-72" zoom={12} />
      </div>

      {/* Geofences & Tariffs Two-Column Management */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Geofences Panel */}
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-emerald-400" />
              Geofences
            </h2>
            {vehicle?.latestSnapshot?.location && (
              <button
                type="button"
                onClick={useCurrentVehicleCoords}
                className="text-[11px] text-cyan-400 hover:text-cyan-300 cursor-pointer"
              >
                Use {vehicle.displayName} GPS
              </button>
            )}
          </div>

          <form onSubmit={handleCreateGeofence} className="space-y-3 bg-zinc-950/60 border border-zinc-800/80 rounded-xl p-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                value={gfName}
                onChange={(e) => setGfName(e.target.value)}
                placeholder="Place name (e.g., Home Wallbox)"
                className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
              <input
                type="number"
                required
                min={25}
                step={5}
                value={gfRadius}
                onChange={(e) => setGfRadius(e.target.value)}
                placeholder="Radius (m)"
                className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="number"
                required
                step="any"
                value={gfLat}
                onChange={(e) => setGfLat(e.target.value)}
                placeholder="Latitude"
                className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
              <input
                type="number"
                required
                step="any"
                value={gfLon}
                onChange={(e) => setGfLon(e.target.value)}
                placeholder="Longitude"
                className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <button
              type="submit"
              disabled={gfBusy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {gfBusy ? 'Adding…' : 'Add Geofence'}
            </button>
          </form>

          {loading ? (
            <div className="text-xs text-zinc-500 text-center py-4">Loading…</div>
          ) : geofences.length === 0 ? (
            <div className="text-xs text-zinc-500 text-center py-4">
              No geofences created yet.
            </div>
          ) : (
            <div className="space-y-2">
              {geofences.map((g) => (
                <div
                  key={g.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-100 truncate">{g.name}</div>
                    <div className="text-[11px] font-mono text-zinc-500">
                      {g.latitude.toFixed(4)}, {g.longitude.toFixed(4)} • {Math.round(g.radiusM)} m
                    </div>
                    {isOwner && !IS_STATIC_DEMO && (
                      <PlaceAiControls
                        // Starts over when the place changes elsewhere, for example after a reload
                        key={g.updatedAt}
                        place={g}
                        onSaved={(saved) =>
                          setGeofences((all) => all.map((x) => (x.id === saved.id ? saved : x)))
                        }
                      />
                    )}
                  </div>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => handleDeleteGeofence(g)}
                      className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                      title="Delete geofence"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Tariffs Panel */}
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <DollarSign className="w-4 h-4 text-emerald-400" />
            Per-Location Electricity Tariffs
          </h2>

          <form onSubmit={handleCreateTariff} className="space-y-3 bg-zinc-950/60 border border-zinc-800/80 rounded-xl p-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                required
                value={tfName}
                onChange={(e) => setTfName(e.target.value)}
                placeholder="Tariff name"
                className="sm:col-span-2 px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
              <input
                type="text"
                required
                maxLength={8}
                value={tfCurrency}
                onChange={(e) => setTfCurrency(e.target.value.toUpperCase())}
                placeholder="EUR"
                className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono uppercase text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="number"
                required
                min={0}
                step="0.001"
                value={tfCost}
                onChange={(e) => setTfCost(e.target.value)}
                placeholder="Price per kWh (e.g., 0.32)"
                className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
              <select
                value={tfGeofenceId}
                onChange={(e) => setTfGeofenceId(e.target.value)}
                className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
              >
                <option value="">Any location (unlinked)</option>
                {geofences.map((g) => (
                  <option key={g.id} value={g.id}>
                    Linked to: {g.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2 pt-1 border-t border-zinc-800/70">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={touEnabled}
                  onChange={(e) => setTouEnabled(e.target.checked)}
                  className="rounded border-zinc-700 accent-emerald-500"
                />
                <Clock className="w-3.5 h-3.5 text-cyan-400" />
                <span>Add Time-of-Use (TOU) Off-Peak Slot</span>
              </label>
              {touEnabled && (
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={touStartHour}
                    onChange={(e) => setTouStartHour(e.target.value)}
                    placeholder="Start hr (22)"
                    title="Off-peak start hour (0-23 UTC)"
                    className="px-2.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={touEndHour}
                    onChange={(e) => setTouEndHour(e.target.value)}
                    placeholder="End hr (6)"
                    title="Off-peak end hour (0-23 UTC)"
                    className="px-2.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                  <input
                    type="number"
                    min={0}
                    step="0.001"
                    value={touPrice}
                    onChange={(e) => setTouPrice(e.target.value)}
                    placeholder="Off-peak /kWh"
                    title="Off-peak price per kWh"
                    className="px-2.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tfDefault}
                  onChange={(e) => setTfDefault(e.target.checked)}
                  className="rounded border-zinc-700 accent-emerald-500"
                />
                <span>Use as fallback Default Tariff</span>
              </label>
              <button
                type="submit"
                disabled={tfBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {tfBusy ? 'Adding…' : 'Add Tariff'}
              </button>
            </div>
          </form>

          {loading ? (
            <div className="text-xs text-zinc-500 text-center py-4">Loading…</div>
          ) : tariffs.length === 0 ? (
            <div className="text-xs text-zinc-500 text-center py-4">No tariffs configured yet.</div>
          ) : (
            <div className="space-y-2">
              {tariffs.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-zinc-100 truncate">{t.name}</span>
                      {t.isDefault && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          <Star className="w-2.5 h-2.5" />
                          Default
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      <span className="font-mono text-emerald-300 font-semibold">
                        {formatCurrency(t.costPerKwh, t.currency, 3)}/kWh
                      </span>
                      {t.geofenceId && geofenceNameById.get(t.geofenceId) && (
                        <span className="text-zinc-500 ml-2">
                          • Zone: {geofenceNameById.get(t.geofenceId)}
                        </span>
                      )}
                      {t.touSchedule && t.touSchedule.length > 0 && (
                        <span className="text-cyan-400 ml-2">
                          • TOU {t.touSchedule[0].startHour}:00–{t.touSchedule[0].endHour}:00 ({formatCurrency(t.touSchedule[0].costPerKwh, t.currency, 3)}/kWh)
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteTariff(t.id)}
                    className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                    title="Delete tariff"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {/* WP-20: Auto-Tagging Rules */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <Tag className="w-4 h-4 text-emerald-400" />
              Drive Auto-Tagging Rules ({rules.length})
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Automatically classify trips as Business or Private based on start/end geofences and time-of-day.
            </p>
          </div>
          {vehicle && (
            <button
              type="button"
              disabled={retagging || rules.length === 0}
              onClick={handleRetagDrives}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
              {retagging ? 'Applying…' : 'Apply Rules to Untagged Drives'}
            </button>
          )}
        </div>

        {retagMsg && (
          <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-3.5 py-2">
            {retagMsg}
          </div>
        )}

        <form
          onSubmit={handleCreateRule}
          className="grid grid-cols-1 md:grid-cols-12 gap-2.5 bg-zinc-950/60 border border-zinc-800/80 rounded-xl p-3.5"
        >
          <input
            type="text"
            required
            value={ruleName}
            onChange={(e) => setRuleName(e.target.value)}
            placeholder="Rule name (e.g., Office Commute)"
            className="md:col-span-3 px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
          />
          <select
            value={ruleTag}
            onChange={(e) => setRuleTag(e.target.value as 'business' | 'private')}
            className="md:col-span-2 px-2.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs capitalize text-zinc-100 focus:outline-none focus:border-emerald-500"
          >
            <option value="business">Business</option>
            <option value="private">Private</option>
          </select>
          <select
            value={ruleStartGf}
            onChange={(e) => setRuleStartGf(e.target.value)}
            className="md:col-span-2 px-2.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
          >
            <option value="">Any start zone</option>
            {geofences.map((g) => (
              <option key={g.id} value={g.id}>
                From: {g.name}
              </option>
            ))}
          </select>
          <select
            value={ruleEndGf}
            onChange={(e) => setRuleEndGf(e.target.value)}
            className="md:col-span-2 px-2.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
          >
            <option value="">Any end zone</option>
            {geofences.map((g) => (
              <option key={g.id} value={g.id}>
                To: {g.name}
              </option>
            ))}
          </select>
          <div className="md:col-span-2 grid grid-cols-3 gap-1.5">
            <input
              type="number"
              min={0}
              max={23}
              value={ruleStartHour}
              onChange={(e) => setRuleStartHour(e.target.value)}
              placeholder="Hr1"
              title="Optional start hour (0-23)"
              className="px-2 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
            />
            <input
              type="number"
              min={0}
              max={23}
              value={ruleEndHour}
              onChange={(e) => setRuleEndHour(e.target.value)}
              placeholder="Hr2"
              title="Optional end hour (0-23)"
              className="px-2 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
            />
            <input
              type="number"
              value={rulePriority}
              onChange={(e) => setRulePriority(e.target.value)}
              placeholder="Pri"
              title="Rule priority (higher evaluated first)"
              className="px-2 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <button
            type="submit"
            disabled={ruleBusy || !ruleName.trim()}
            className="md:col-span-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add
          </button>
        </form>

        {rules.length === 0 ? (
          <div className="text-xs text-zinc-500 text-center py-3">
            No auto-tagging rules configured yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {rules.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-zinc-100 truncate">{r.name}</span>
                    <span
                      className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded-full border ${
                        r.tag === 'business'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                      }`}
                    >
                      {r.tag}
                    </span>
                    <span className="text-[10px] font-mono text-zinc-500">P{r.priority}</span>
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    {r.startGeofenceId ? `From ${geofenceNameById.get(r.startGeofenceId) ?? 'Zone'}` : 'Any start'} →{' '}
                    {r.endGeofenceId ? `To ${geofenceNameById.get(r.endGeofenceId) ?? 'Zone'}` : 'Any end'}
                    {r.startHour != null && r.endHour != null
                      ? ` • ${r.startHour}:00–${r.endHour}:00`
                      : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteRule(r.id)}
                  className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                  title="Delete rule"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
