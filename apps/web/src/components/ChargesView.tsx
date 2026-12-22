import { useEffect, useState } from 'react';
import {
  Activity,
  BatteryCharging,
  Download,
  FileText,
  Paperclip,
  Pencil,
  RefreshCw,
  Sun,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { api, ApiError, downloadCsv } from '../api/client';
import type { ChargeCurvePoint, ChargeSession, DriveTag, Vehicle } from '../types';
import { formatCurrency, formatDateTime, formatDuration,
  formatTimeWindow, formatNumber } from '../utils/format';

interface ChargesViewProps {
  vehicle: Vehicle | null;
}

type TagFilter = 'all' | DriveTag;
const MAX_RECEIPT_BYTES = 2 * 1024 * 1024; // 2 MB
const VALID_RECEIPT_DATA_URL_RE =
  /^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,[A-Za-z0-9+/=]+$/;

function isValidReceiptDataUrl(dataUrl: string | null | undefined): dataUrl is string {
  return typeof dataUrl === 'string' && VALID_RECEIPT_DATA_URL_RE.test(dataUrl);
}

function downloadValidatedDataUrl(dataUrl: string, filename: string): void {
  const match = VALID_RECEIPT_DATA_URL_RE.exec(dataUrl);
  if (!match) return;
  const mimeType = match[1];
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    return;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const safeFilename = filename.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'receipt';
  const blob = new Blob([bytes], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = safeFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

const durationLabel = (session: ChargeSession): string =>
  session.reconstructed ? 'Duration unknown' : formatDuration(session.durationSec);

export function ChargesView({ vehicle }: ChargesViewProps) {
  const [filter, setFilter] = useState<TagFilter>('all');
  const [charges, setCharges] = useState<ChargeSession[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncingReceipts, setSyncingReceipts] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const [selectedCharge, setSelectedCharge] = useState<ChargeSession | null>(null);
  const [curve, setCurve] = useState<ChargeCurvePoint[]>([]);
  const [curveLoading, setCurveLoading] = useState(false);

  const [editing, setEditing] = useState<ChargeSession | null>(null);
  const [costStr, setCostStr] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [tariffName, setTariffName] = useState('');
  const [tag, setTag] = useState<DriveTag>('untagged');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [solarShareStr, setSolarShareStr] = useState('');
  const [receiptFilename, setReceiptFilename] = useState<string | null>(null);
  const [receiptMimeType, setReceiptMimeType] = useState<string | null>(null);
  const [receiptData, setReceiptData] = useState<string | null>(null);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!vehicle) {
      setCharges([]);
      setSelectedCharge(null);
      setCurve([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .listCharges(vehicle.id, filter === 'all' ? undefined : { tag: filter })
      .then((res) => {
        if (!cancelled) setCharges(res.charges);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Failed to load charges');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [vehicle?.id, filter]);

  async function selectChargeSession(session: ChargeSession) {
    if (selectedCharge?.id === session.id) {
      setSelectedCharge(null);
      setCurve([]);
      return;
    }
    setSelectedCharge(session);
    setCurve([]);
    setCurveLoading(true);
    try {
      const detail = await api.getChargeDetail(session.id);
      setSelectedCharge(detail.charge);
      setCurve(detail.curve);
    } catch {
      setCurve([]);
    } finally {
      setCurveLoading(false);
    }
  }

  function openEditModal(session: ChargeSession) {
    setEditing(session);
    setCostStr(session.cost != null ? String(session.cost) : '');
    setCurrency(session.currency || 'EUR');
    setTariffName(session.tariffName ?? '');
    setTag(session.tag);
    setInvoiceNumber(session.invoiceNumber ?? '');
    setNotes(session.notes ?? '');
    setSolarShareStr(session.solarSharePct != null ? String(session.solarSharePct) : '');
    setReceiptFilename(session.receiptFilename ?? null);
    setReceiptMimeType(session.receiptMimeType ?? null);
    setReceiptData(session.receiptData ?? null);
    setFileError(null);

    if (!session.receiptData && (session.receiptFilename || session.receiptMimeType)) {
      setReceiptLoading(true);
      api
        .getChargeDetail(session.id)
        .then((detail) => {
          setReceiptFilename(detail.charge.receiptFilename ?? null);
          setReceiptMimeType(detail.charge.receiptMimeType ?? null);
          setReceiptData(detail.charge.receiptData ?? null);
        })
        .catch(() => {
          setFileError('Failed to load stored receipt preview.');
        })
        .finally(() => {
          setReceiptLoading(false);
        });
    } else {
      setReceiptLoading(false);
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setFileError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_RECEIPT_BYTES) {
      setFileError('Receipt file exceeds 2 MB limit. Please upload a smaller image or PDF.');
      return;
    }
    const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
    if (!allowedTypes.has(file.type)) {
      setFileError('Unsupported file type. Only PNG, JPEG, WebP, or PDF receipts are allowed.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : null;
      if (result && isValidReceiptDataUrl(result)) {
        setReceiptFilename(file.name);
        setReceiptMimeType(file.type);
        setReceiptData(result);
      } else {
        setFileError('Invalid receipt file encoding. Only PNG, JPEG, WebP, or PDF are allowed.');
      }
    };
    reader.onerror = () => {
      setFileError('Failed to read receipt file.');
    };
    reader.readAsDataURL(file);
  }

  function handleRemoveReceipt() {
    setReceiptFilename(null);
    setReceiptMimeType(null);
    setReceiptData(null);
    setFileError(null);
  }

  async function handleSaveCharge(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setFileError(null);

    const parsedCost = costStr.trim() === '' ? null : Number(costStr);
    if (parsedCost !== null && (!Number.isFinite(parsedCost) || parsedCost < 0)) {
      setFileError('Cost must be a valid non-negative number.');
      setSaving(false);
      return;
    }

    const parsedSolar = solarShareStr.trim() === '' ? null : Number(solarShareStr);
    if (
      parsedSolar !== null &&
      (!Number.isFinite(parsedSolar) || parsedSolar < 0 || parsedSolar > 100)
    ) {
      setFileError('Solar share must be between 0 and 100%.');
      setSaving(false);
      return;
    }

    try {
      const res = await api.updateCharge(editing.id, {
        cost: parsedCost,
        currency: currency.trim().toUpperCase() || 'EUR',
        tariffName: tariffName.trim() || null,
        tag,
        invoiceNumber: invoiceNumber.trim() || null,
        notes: notes.trim() || null,
        solarSharePct: parsedSolar,
        receiptFilename,
        receiptMimeType,
        receiptData,
      });
      setCharges((prev) =>
        prev
          .map((c) => (c.id === res.charge.id ? res.charge : c))
          .filter((c) => filter === 'all' || c.tag === filter),
      );
      if (selectedCharge?.id === res.charge.id) {
        setSelectedCharge(res.charge);
      }
      setEditing(null);
    } catch (err) {
      setFileError(err instanceof ApiError ? err.message : 'Failed to save charging session');
    } finally {
      setSaving(false);
    }
  }

  async function handleSyncSuperchargerReceipts() {
    if (!vehicle) return;
    setSyncingReceipts(true);
    setError(null);
    setSyncNotice(null);
    try {
      const res = await api.syncTeslaReceipts({ vehicleId: vehicle.id, days: 90 });
      setSyncNotice(
        `Synced ${res.totalHistoryItems} Supercharger session(s): ${res.matchedSessions} matched, ${res.createdSessions} imported, ${res.receiptsAttached} PDF receipt(s) attached.`,
      );
      const listRes = await api.listCharges(
        vehicle.id,
        filter === 'all' ? undefined : { tag: filter },
      );
      setCharges(listRes.charges);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Supercharger receipt sync failed');
    } finally {
      setSyncingReceipts(false);
    }
  }

  async function handleDownloadCsv() {
    if (!vehicle) return;
    try {
      const qs = filter === 'all' ? '' : `?tag=${encodeURIComponent(filter)}`;
      await downloadCsv(
        `/api/vehicles/${encodeURIComponent(vehicle.id)}/charges/export.csv${qs}`,
        `charges-${vehicle.id}.csv`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'CSV export failed');
    }
  }

  if (!vehicle) {
    return (
      <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-sm text-zinc-400">
        Select a vehicle to view charging sessions and receipts.
      </div>
    );
  }

  const totalKwh = charges.reduce((s, c) => s + (c.energyAddedKwh ?? 0), 0);
  const totalCost = charges.reduce((s, c) => s + (c.cost ?? 0), 0);
  const receiptsCount = charges.filter((c) => Boolean(c.receiptData || c.receiptFilename)).length;
  const primaryCurrency = charges.find((c) => c.currency)?.currency ?? 'EUR';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-100">
            Charging Sessions &amp; Tax Receipts
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Track AC/DC charging energy, actual electricity costs, invoice numbers, and receipt uploads.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {vehicle.providerId === 'tesla-fleet' && (
            <button
              type="button"
              disabled={syncingReceipts}
              onClick={handleSyncSuperchargerReceipts}
              className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer"
            >
              <RefreshCw
                className={`w-4 h-4 text-cyan-400 ${syncingReceipts ? 'animate-spin' : ''}`}
              />
              {syncingReceipts ? 'Syncing Receipts…' : 'Sync Supercharger Receipts'}
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer"
          >
            <Download className="w-4 h-4 text-emerald-400" />
            Download Charges CSV
          </button>
        </div>
      </div>

      {syncNotice && (
        <div className="text-xs text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 rounded-xl px-4 py-2.5">
          {syncNotice}
        </div>
      )}

      {/* Filters & Summary */}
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
            <strong className="text-zinc-100">{charges.length}</strong> sessions
          </span>
          <span>
            <strong className="text-emerald-300">{formatNumber(totalKwh, 1)}</strong> kWh added
          </span>
          <span>
            <strong className="text-zinc-100">{formatCurrency(totalCost, primaryCurrency)}</strong>
          </span>
          <span>
            <strong className="text-cyan-300">{receiptsCount}</strong> receipts
          </span>
        </div>
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      {/* Sessions List */}
      {loading ? (
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-xs text-zinc-400">
          Loading charging sessions…
        </div>
      ) : charges.length === 0 ? (
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center space-y-2">
          <BatteryCharging className="w-8 h-8 text-zinc-600 mx-auto" />
          <div className="text-sm font-medium text-zinc-300">No charging sessions found</div>
          <div className="text-xs text-zinc-500">
            Trigger an AC or DC charge from the Live Dashboard or adjust the tag filter.
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {charges.map((session) => {
            const hasReceipt = Boolean(session.receiptData || session.receiptFilename);
            const isSelected = selectedCharge?.id === session.id;
            const ratePerKwh =
              session.cost != null && (session.energyUsedKwh || session.energyAddedKwh) > 0
                ? session.cost / (session.energyUsedKwh || session.energyAddedKwh)
                : null;
            return (
              <div
                key={session.id}
                onClick={() => selectChargeSession(session)}
                className={`border rounded-2xl p-4 space-y-3 transition cursor-pointer ${
                  isSelected
                    ? 'bg-zinc-800/80 border-emerald-500/45'
                    : 'bg-zinc-900/80 border-zinc-800 hover:border-zinc-700'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-2 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-zinc-100">
                      {session.reconstructed
                        ? `Between ${formatTimeWindow(session.startedAt, session.endedAt)}`
                        : formatDateTime(session.startedAt)}
                    </span>
                    <span
                      className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded-full border ${
                        session.chargerType === 'dc'
                          ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                          : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                      }`}
                    >
                      {session.chargerType === 'dc' ? 'DC Fast' : session.chargerType === 'ac' ? 'AC' : 'Unknown'}
                    </span>
                    <ChargeTagBadge tag={session.tag} />
                    {hasReceipt && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        <Paperclip className="w-3 h-3" />
                        Receipt Attached
                      </span>
                    )}
                    {session.solarSharePct != null && session.solarSharePct > 0 && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        <Sun className="w-3 h-3" />
                        {Math.round(session.solarSharePct)}% Solar
                      </span>
                    )}
                    {session.invoiceNumber && (
                      <span className="text-[11px] font-mono text-zinc-400">
                        Inv #{session.invoiceNumber}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <span className="text-zinc-500 block text-[11px]">Energy Added</span>
                      <span className="font-semibold text-emerald-400">
                        +{formatNumber(session.energyAddedKwh, 2)} kWh
                      </span>
                      {session.energyUsedKwh != null && session.energyUsedKwh > 0 && (
                        <span className="text-[11px] text-zinc-500 block">
                          {formatNumber(session.energyUsedKwh, 2)} kWh from grid
                        </span>
                      )}
                    </div>
                    <div>
                      <span className="text-zinc-500 block text-[11px]">
                        {session.maxPowerKw > 0 ? 'Peak Power' : 'Avg Power'}
                      </span>
                      <span className="font-semibold text-zinc-200 inline-flex items-center gap-1">
                        <Zap className="w-3 h-3 text-cyan-400" />
                        {session.maxPowerKw > 0
                          ? `${formatNumber(session.maxPowerKw, 1)} kW`
                          : session.avgPowerKw && session.avgPowerKw > 0
                            ? `~${formatNumber(session.avgPowerKw, 1)} kW`
                            : !session.reconstructed && session.durationSec > 0 && session.energyAddedKwh > 0
                              ? `~${formatNumber(session.energyAddedKwh / (session.durationSec / 3600), 1)} kW`
                              : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-zinc-500 block text-[11px]">
                        {session.startSoc != null && session.endSoc != null
                          ? 'SoC & Duration'
                          : 'Duration'}
                      </span>
                      <span className="font-medium text-zinc-300">
                        {session.startSoc != null && session.endSoc != null
                          ? `${Math.round(session.startSoc)}% → ${Math.round(session.endSoc)}% • ${durationLabel(session)}`
                          : durationLabel(session)}
                      </span>
                    </div>
                    <div>
                      <span className="text-zinc-500 block text-[11px]">Cost</span>
                      <span className="font-semibold text-zinc-100">
                        {session.cost != null
                          ? formatCurrency(session.cost, session.currency || 'EUR')
                          : 'Unpriced'}
                      </span>
                      {ratePerKwh != null && (
                        <span className="text-[11px] text-zinc-500 ml-1.5">
                          ({formatCurrency(ratePerKwh, session.currency || 'EUR', 3)}/kWh)
                        </span>
                      )}
                    </div>
                  </div>

                  {(session.tariffName || session.notes) && (
                    <div className="text-xs text-zinc-400 flex flex-wrap gap-x-3 gap-y-1">
                      {session.tariffName && <span>Tariff: {session.tariffName}</span>}
                      {session.notes && <span className="text-zinc-500">{session.notes}</span>}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditModal(session);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer shrink-0"
                >
                  <Pencil className="w-3.5 h-3.5 text-emerald-400" />
                  Edit / Add Receipt
                </button>
                </div>

                {isSelected && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="border-t border-zinc-700/70 pt-3 space-y-3 cursor-default"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                        <Activity className="w-3.5 h-3.5 text-emerald-400" />
                        Charge Power Curve
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedCharge(null)}
                        className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
                        title="Collapse"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {curveLoading ? (
                      <div className="py-5 rounded-xl bg-zinc-950/70 border border-zinc-800 flex items-center justify-center text-xs text-zinc-400">
                        Loading charge curve snapshots…
                      </div>
                    ) : (
                      <ChargeCurveChart curve={curve} peakKw={session.maxPowerKw} />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Edit / Add Receipt Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-zinc-100">Edit Charge &amp; Tax Receipt</h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {formatDateTime(editing.startedAt)} • +{formatNumber(editing.energyAddedKwh, 2)} kWh
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCharge} className="space-y-3.5">
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Total Cost
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={costStr}
                    onChange={(e) => setCostStr(e.target.value)}
                    placeholder="18.45"
                    className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">Currency</label>
                  <input
                    type="text"
                    maxLength={8}
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                    placeholder="EUR"
                    className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm font-mono uppercase text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Tariff / Network
                  </label>
                  <input
                    type="text"
                    value={tariffName}
                    onChange={(e) => setTariffName(e.target.value)}
                    placeholder="Home Wallbox / Ionity"
                    className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Invoice / Receipt #
                  </label>
                  <input
                    type="text"
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    placeholder="INV-2026-0042"
                    className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">Tag</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['business', 'private', 'untagged'] as DriveTag[]).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setTag(opt)}
                      className={`py-1.5 px-3 rounded-xl text-xs font-medium capitalize border transition cursor-pointer ${
                        tag === opt
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                          : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1 flex items-center gap-1.5">
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                  Solar Share % (0–100, optional)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={solarShareStr}
                  onChange={(e) => setSolarShareStr(e.target.value)}
                  placeholder="e.g., 75"
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional accounting or station notes"
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
                />
              </div>

              {/* Receipt Upload & Preview */}
              <div className="space-y-2 pt-2 border-t border-zinc-800">
                <label className="block text-xs font-medium text-zinc-300">
                  Receipt Attachment (Image or PDF, max 2 MB)
                </label>

                {receiptLoading ? (
                  <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 text-center text-xs text-zinc-400">
                    Loading receipt preview…
                  </div>
                ) : isValidReceiptDataUrl(receiptData) ? (
                  <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span className="text-xs text-zinc-200 truncate">
                          {receiptFilename ?? 'Attached receipt'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleRemoveReceipt}
                        className="inline-flex items-center gap-1 text-xs text-rose-400 hover:text-rose-300 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    </div>
                    {receiptData.startsWith('data:image/') ? (
                      <div className="space-y-2">
                        <img
                          src={receiptData}
                          alt="Charging receipt preview"
                          className="max-h-48 rounded-lg border border-zinc-800 object-contain mx-auto"
                        />
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              downloadValidatedDataUrl(receiptData, receiptFilename ?? 'receipt.png')
                            }
                            className="text-xs text-emerald-400 hover:underline cursor-pointer"
                          >
                            Download Image
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-300">
                        <span>PDF Document attached</span>
                        <button
                          type="button"
                          onClick={() =>
                            downloadValidatedDataUrl(receiptData, receiptFilename ?? 'receipt.pdf')
                          }
                          className="text-emerald-400 hover:underline cursor-pointer"
                        >
                          Download PDF
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <label className="flex flex-col items-center justify-center gap-1.5 border border-dashed border-zinc-700 hover:border-emerald-500/50 rounded-xl p-4 bg-zinc-950/60 cursor-pointer transition">
                    <Upload className="w-5 h-5 text-zinc-400" />
                    <span className="text-xs text-zinc-300 font-medium">
                      Click to upload receipt image or PDF
                    </span>
                    <span className="text-[11px] text-zinc-500">PNG, JPG, WebP, or PDF up to 2 MB</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,application/pdf"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              {fileError && (
                <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
                  {fileError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || receiptLoading}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
                >
                  {saving ? 'Saving…' : 'Save Charge & Receipt'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function ChargeTagBadge({ tag }: { tag: DriveTag }) {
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

function ChargeCurveChart({ curve, peakKw }: { curve: ChargeCurvePoint[]; peakKw: number }) {
  const valid = curve.filter(
    (p): p is ChargeCurvePoint & { soc: number; powerKw: number } =>
      p.soc != null && p.powerKw != null && Number.isFinite(p.soc) && Number.isFinite(p.powerKw),
  );

  if (valid.length < 2) {
    return (
      <div className="py-5 rounded-xl bg-zinc-950/70 border border-zinc-800/80 flex flex-col items-center justify-center gap-1 text-center px-4">
        <div className="text-xs font-medium text-zinc-300">No live power curve available</div>
        <div className="text-[11px] text-zinc-500">
          {peakKw > 0
            ? `Fewer than 2 telemetry snapshots were captured during this session (Peak: ${formatNumber(peakKw, 1)} kW).`
            : 'Imported from Tesla Supercharger billing history (live telemetry snapshots are only recorded for polled sessions).'}
        </div>
      </div>
    );
  }

  const sorted = [...valid].sort((a, b) => a.soc - b.soc || a.timestamp - b.timestamp);
  const W = 560;
  const H = 190;
  const padL = 44;
  const padR = 18;
  const padT = 18;
  const padB = 30;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;

  const minSoc = Math.max(0, Math.floor(Math.min(...sorted.map((p) => p.soc)) - 2));
  const maxSoc = Math.min(100, Math.ceil(Math.max(...sorted.map((p) => p.soc)) + 2));
  const socSpan = Math.max(5, maxSoc - minSoc);
  const maxPower = Math.max(10, Math.ceil(Math.max(peakKw, ...sorted.map((p) => p.powerKw)) * 1.1));

  const coords = sorted.map((p) => ({
    x: padL + ((p.soc - minSoc) / socSpan) * chartW,
    y: padT + chartH - (p.powerKw / maxPower) * chartH,
    p,
  }));

  const linePath = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${padT + chartH} L ${coords[0].x} ${padT + chartH} Z`;

  return (
    <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-3 space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-zinc-400">
        <span className="font-medium text-zinc-300">Power (kW) vs. State of Charge (%)</span>
        <span className="font-mono text-emerald-400">Peak {formatNumber(peakKw, 1)} kW • {sorted.length} samples</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-44">
        <defs>
          <linearGradient id="chargeCurveGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.38" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((t) => {
          const y = padT + chartH * (1 - t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#27272a" strokeDasharray="3 3" />
              <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9" fill="#71717a">
                {Math.round(maxPower * t)} kW
              </text>
            </g>
          );
        })}
        <path d={areaPath} fill="url(#chargeCurveGrad)" />
        <path d={linePath} fill="none" stroke="#10b981" strokeWidth="2.5" strokeLinejoin="round" />
        {coords.map((c, idx) => (
          <circle key={idx} cx={c.x} cy={c.y} r="3" fill="#22d3ee" stroke="#09090b" strokeWidth="1.2">
            <title>{`${Math.round(c.p.soc)}% SoC: ${c.p.powerKw.toFixed(1)} kW${c.p.voltageV ? ` (${Math.round(c.p.voltageV)}V)` : ''}`}</title>
          </circle>
        ))}
        {[0, 0.5, 1].map((t) => {
          const x = padL + chartW * t;
          return (
            <text key={t} x={x} y={H - 8} textAnchor="middle" fontSize="9" fill="#71717a">
              {Math.round(minSoc + socSpan * t)}% SoC
            </text>
          );
        })}
      </svg>
    </div>
  );
}
