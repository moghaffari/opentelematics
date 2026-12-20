import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calculator,
  CheckCircle2,
  Leaf,
  Plus,
  Trash2,
  Wrench,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import type {
  EvaluatedMaintenanceReminder,
  MaintenanceCategory,
  MaintenanceDueStatus,
  MaintenanceRecord,
  TcoReport,
  Vehicle,
} from '../types';
import { formatCurrency, formatDateShort, formatNumber } from '../utils/format';

interface MaintenanceViewProps {
  vehicle: Vehicle | null;
}

const CATEGORIES: MaintenanceCategory[] = [
  'tires',
  'brakes',
  'filter',
  'inspection',
  'insurance',
  'other',
];

export function MaintenanceView({ vehicle }: MaintenanceViewProps) {
  const [records, setRecords] = useState<MaintenanceRecord[]>([]);
  const [reminders, setReminders] = useState<EvaluatedMaintenanceReminder[]>([]);
  const [tco, setTco] = useState<TcoReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Editable ICE comparison inputs
  const [iceLiters, setIceLiters] = useState('7.5');
  const [fuelPrice, setFuelPrice] = useState('1.80');

  // Add Reminder form
  const [remTitle, setRemTitle] = useState('');
  const [remCategory, setRemCategory] = useState<MaintenanceCategory>('tires');
  const [remIntervalKm, setRemIntervalKm] = useState('10000');
  const [remIntervalDays, setRemIntervalDays] = useState('365');
  const [remBusy, setRemBusy] = useState(false);

  // Add Record form
  const [recTitle, setRecTitle] = useState('');
  const [recCategory, setRecCategory] = useState<MaintenanceCategory>('tires');
  const [recCost, setRecCost] = useState('');
  const [recCurrency, setRecCurrency] = useState('EUR');
  const [recOdometer, setRecOdometer] = useState('');
  const [recInvoice, setRecInvoice] = useState('');
  const [recDate, setRecDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [recBusy, setRecBusy] = useState(false);

  async function loadMaintenance(vehicleId: string) {
    setLoading(true);
    setError(null);
    try {
      const [maintRes, tcoRes] = await Promise.all([
        api.getMaintenance(vehicleId),
        api.getTcoReport(vehicleId, {
          iceLitersPer100Km: Number(iceLiters) || 7.5,
          fuelPricePerLiter: Number(fuelPrice) || 1.8,
        }),
      ]);
      setRecords(maintRes.records);
      setReminders(maintRes.reminders);
      setTco(tcoRes);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load maintenance & TCO data');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!vehicle) {
      setRecords([]);
      setReminders([]);
      setTco(null);
      return;
    }
    setRecOdometer(vehicle.odometerKm != null ? String(Math.round(vehicle.odometerKm)) : '');
    void loadMaintenance(vehicle.id);
  }, [vehicle?.id]);

  async function handleRecalcTco(e: React.FormEvent) {
    e.preventDefault();
    if (!vehicle) return;
    setError(null);
    try {
      const res = await api.getTcoReport(vehicle.id, {
        iceLitersPer100Km: Number(iceLiters) || 7.5,
        fuelPricePerLiter: Number(fuelPrice) || 1.8,
      });
      setTco(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to calculate TCO');
    }
  }

  async function handleAddReminder(e: React.FormEvent) {
    e.preventDefault();
    if (!vehicle || !remTitle.trim()) return;
    setRemBusy(true);
    setError(null);
    try {
      await api.createMaintenanceReminder(vehicle.id, {
        title: remTitle.trim(),
        category: remCategory,
        intervalKm: remIntervalKm.trim() ? Number(remIntervalKm) : null,
        intervalDays: remIntervalDays.trim() ? Number(remIntervalDays) : null,
        lastDoneOdometerKm: vehicle.odometerKm ?? 0,
        lastDoneAt: Date.now(),
      });
      setRemTitle('');
      await loadMaintenance(vehicle.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create reminder');
    } finally {
      setRemBusy(false);
    }
  }

  async function handleDeleteReminder(reminderId: string) {
    if (!vehicle) return;
    setError(null);
    try {
      await api.deleteMaintenanceReminder(vehicle.id, reminderId);
      setReminders((prev) => prev.filter((r) => r.id !== reminderId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete reminder');
    }
  }

  async function handleAddRecord(e: React.FormEvent) {
    e.preventDefault();
    if (!vehicle || !recTitle.trim()) return;
    setRecBusy(true);
    setError(null);
    try {
      await api.createMaintenanceRecord(vehicle.id, {
        title: recTitle.trim(),
        category: recCategory,
        cost: Number(recCost) || 0,
        currency: recCurrency.trim().toUpperCase() || 'EUR',
        odometerKm: recOdometer.trim() ? Number(recOdometer) : null,
        invoiceNumber: recInvoice.trim() || null,
        performedAt: recDate ? Date.parse(recDate) : Date.now(),
      });
      setRecTitle('');
      setRecCost('');
      setRecInvoice('');
      await loadMaintenance(vehicle.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to log maintenance record');
    } finally {
      setRecBusy(false);
    }
  }

  async function handleDeleteRecord(recordId: string) {
    if (!vehicle) return;
    setError(null);
    try {
      await api.deleteMaintenanceRecord(vehicle.id, recordId);
      await loadMaintenance(vehicle.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete maintenance record');
    }
  }

  if (!vehicle) {
    return (
      <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-sm text-zinc-400">
        Select a vehicle to view Maintenance &amp; TCO analytics.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-zinc-100">
          Maintenance Tracker &amp; Total Cost of Ownership
        </h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Compare EV charging + service costs against an equivalent gas car, and track odometer &amp; time-based service reminders.
        </p>
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      {/* TCO & Gas Savings Card */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Calculator className="w-4 h-4 text-emerald-400" />
            <span>TCO &amp; Gas Savings Comparison</span>
          </div>
          <form onSubmit={handleRecalcTco} className="flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5 text-zinc-400">
              <span>ICE L/100km:</span>
              <input
                type="number"
                step="0.1"
                min="1"
                value={iceLiters}
                onChange={(e) => setIceLiters(e.target.value)}
                className="w-16 px-2 py-1 rounded-lg bg-zinc-950 border border-zinc-800 font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-zinc-400">
              <span>Fuel/L:</span>
              <input
                type="number"
                step="0.05"
                min="0.1"
                value={fuelPrice}
                onChange={(e) => setFuelPrice(e.target.value)}
                className="w-16 px-2 py-1 rounded-lg bg-zinc-950 border border-zinc-800 font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
            </label>
            <button
              type="submit"
              className="px-3 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-200 font-medium cursor-pointer"
            >
              Recalculate
            </button>
          </form>
        </div>

        {loading && !tco ? (
          <div className="py-6 text-center text-xs text-zinc-400">Calculating TCO…</div>
        ) : tco ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-4 space-y-1">
              <div className="text-xs text-zinc-400">EV Total Cost</div>
              <div className="text-xl font-bold text-zinc-100">
                {formatCurrency(tco.totalEvCost, tco.currency)}
              </div>
              <div className="text-[11px] text-zinc-500">
                Charging {formatCurrency(tco.totalChargingCost, tco.currency)} + Service{' '}
                {formatCurrency(tco.totalMaintenanceCost, tco.currency)}
              </div>
            </div>

            <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-4 space-y-1">
              <div className="text-xs text-zinc-400">Est. ICE Fuel Cost</div>
              <div className="text-xl font-bold text-amber-300">
                {formatCurrency(tco.estimatedIceFuelCost, tco.currency)}
              </div>
              <div className="text-[11px] text-zinc-500">
                Over {formatNumber(tco.totalDistanceKm, 1)} km driven
              </div>
            </div>

            <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-4 space-y-1">
              <div className="text-xs text-emerald-300 font-medium">Net Savings vs. ICE</div>
              <div className="text-xl font-bold text-emerald-400">
                {formatCurrency(tco.estimatedSavingsVsIce, tco.currency)}
              </div>
              <div className="text-[11px] text-zinc-400">
                {tco.costPerKm != null
                  ? `${formatCurrency(tco.costPerKm, tco.currency, 3)} / km EV cost`
                  : 'Drive to track cost/km'}
              </div>
            </div>

            <div className="bg-cyan-500/10 border border-cyan-500/30 rounded-xl p-4 space-y-1">
              <div className="text-xs text-cyan-300 font-medium flex items-center gap-1.5">
                <Leaf className="w-3.5 h-3.5" />
                CO₂ Avoided
              </div>
              <div className="text-xl font-bold text-cyan-300">
                {formatNumber(tco.co2AvoidedKg, 0)} kg
              </div>
              <div className="text-[11px] text-zinc-400">Estimated tailpipe emissions saved</div>
            </div>
          </div>
        ) : null}
      </div>

      {/* Reminders & Service Log */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Odometer & Time Reminders */}
        <div className="xl:col-span-5 bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <Bell className="w-4 h-4 text-emerald-400" />
            Odometer &amp; Time Reminders ({reminders.length})
          </h2>

          <form
            onSubmit={handleAddReminder}
            className="space-y-2.5 bg-zinc-950/60 border border-zinc-800/80 rounded-xl p-3.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={remTitle}
                onChange={(e) => setRemTitle(e.target.value)}
                placeholder="e.g., Tire Rotation"
                className="sm:col-span-2 px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
              <select
                value={remCategory}
                onChange={(e) => setRemCategory(e.target.value as MaintenanceCategory)}
                className="px-2.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs capitalize text-zinc-100 focus:outline-none focus:border-emerald-500"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={0}
                value={remIntervalKm}
                onChange={(e) => setRemIntervalKm(e.target.value)}
                placeholder="Every km (e.g. 10000)"
                className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
              <input
                type="number"
                min={0}
                value={remIntervalDays}
                onChange={(e) => setRemIntervalDays(e.target.value)}
                placeholder="Every days (e.g. 365)"
                className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <button
              type="submit"
              disabled={remBusy || !remTitle.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {remBusy ? 'Adding…' : 'Add Reminder'}
            </button>
          </form>

          {reminders.length === 0 ? (
            <div className="text-xs text-zinc-500 text-center py-4">
              No maintenance reminders configured.
            </div>
          ) : (
            <div className="space-y-2">
              {reminders.map((r) => (
                <div
                  key={r.id}
                  className="p-3 rounded-xl bg-zinc-950/70 border border-zinc-800 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-zinc-100 truncate">{r.title}</span>
                      <DueStatusBadge status={r.dueStatus} />
                    </div>
                    <div className="text-[11px] text-zinc-400 flex flex-wrap gap-x-2">
                      <span className="capitalize text-zinc-500">{r.category}</span>
                      {r.remainingKm != null && (
                        <span>
                          • {r.remainingKm >= 0 ? `${formatNumber(r.remainingKm, 0)} km left` : `${formatNumber(Math.abs(r.remainingKm), 0)} km overdue`}
                        </span>
                      )}
                      {r.remainingDays != null && (
                        <span>
                          • {r.remainingDays >= 0 ? `${Math.round(r.remainingDays)}d left` : `${Math.round(Math.abs(r.remainingDays))}d overdue`}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteReminder(r.id)}
                    className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                    title="Delete reminder"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Service & Ownership Log */}
        <div className="xl:col-span-7 bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <Wrench className="w-4 h-4 text-emerald-400" />
            Service &amp; Ownership Log ({records.length})
          </h2>

          <form
            onSubmit={handleAddRecord}
            className="space-y-2.5 bg-zinc-950/60 border border-zinc-800/80 rounded-xl p-3.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={recTitle}
                onChange={(e) => setRecTitle(e.target.value)}
                placeholder="Service item (e.g., Winter Tires)"
                className="sm:col-span-2 px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
              <select
                value={recCategory}
                onChange={(e) => setRecCategory(e.target.value as MaintenanceCategory)}
                className="px-2.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs capitalize text-zinc-100 focus:outline-none focus:border-emerald-500"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <input
                type="number"
                required
                min={0}
                step="0.01"
                value={recCost}
                onChange={(e) => setRecCost(e.target.value)}
                placeholder="Cost"
                className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
              <input
                type="text"
                maxLength={8}
                value={recCurrency}
                onChange={(e) => setRecCurrency(e.target.value.toUpperCase())}
                placeholder="EUR"
                className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono uppercase text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
              <input
                type="number"
                min={0}
                value={recOdometer}
                onChange={(e) => setRecOdometer(e.target.value)}
                placeholder="Odometer km"
                className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
              <input
                type="date"
                value={recDate}
                onChange={(e) => setRecDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                value={recInvoice}
                onChange={(e) => setRecInvoice(e.target.value)}
                placeholder="Invoice # (optional)"
                className="flex-1 px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={recBusy || !recTitle.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                {recBusy ? 'Saving…' : 'Log Service'}
              </button>
            </div>
          </form>

          {records.length === 0 ? (
            <div className="text-xs text-zinc-500 text-center py-6">
              No service or ownership expenses logged yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-800 text-[11px] uppercase tracking-wider text-zinc-500">
                    <th className="py-2.5 px-3 font-medium">Date</th>
                    <th className="py-2.5 px-3 font-medium">Item</th>
                    <th className="py-2.5 px-3 font-medium">Category</th>
                    <th className="py-2.5 px-3 font-medium text-right">Odometer</th>
                    <th className="py-2.5 px-3 font-medium text-right">Cost</th>
                    <th className="py-2.5 px-3 font-medium text-right" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80">
                  {records.map((rec) => (
                    <tr key={rec.id} className="hover:bg-zinc-800/30 transition">
                      <td className="py-2.5 px-3 text-zinc-300 whitespace-nowrap">
                        {formatDateShort(rec.performedAt)}
                      </td>
                      <td className="py-2.5 px-3 text-zinc-100 font-medium">
                        <div>{rec.title}</div>
                        {rec.invoiceNumber && (
                          <div className="text-[10px] font-mono text-zinc-500">#{rec.invoiceNumber}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 capitalize text-zinc-400 whitespace-nowrap">
                        {rec.category}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-zinc-400 whitespace-nowrap">
                        {rec.odometerKm != null ? `${formatNumber(rec.odometerKm, 0)} km` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-emerald-400 whitespace-nowrap">
                        {formatCurrency(rec.cost, rec.currency)}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteRecord(rec.id)}
                          className="p-1 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          title="Delete record"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DueStatusBadge({ status }: { status: MaintenanceDueStatus }) {
  if (status === 'overdue') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
        <AlertTriangle className="w-3 h-3" />
        Overdue
      </span>
    );
  }
  if (status === 'due_soon') {
    return (
      <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
        Due Soon
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
      <CheckCircle2 className="w-3 h-3" />
      OK
    </span>
  );
}
