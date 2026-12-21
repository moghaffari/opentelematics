import { useEffect, useState } from 'react';
import {
  Briefcase,
  Calculator,
  Download,
  FileSpreadsheet,
  Paperclip,
  Printer,
  Zap,
} from 'lucide-react';
import { api, ApiError, downloadCsv } from '../api/client';
import type { TaxReport, TripCostBasis, Vehicle } from '../types';
import { formatCurrency, formatDateTime, formatNumber, formatTimeWindow } from '../utils/format';

interface TaxReportViewProps {
  vehicle: Vehicle | null;
}

export function TaxReportView({ vehicle }: TaxReportViewProps) {
  const [report, setReport] = useState<TaxReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!vehicle) {
      setReport(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getTaxReport(vehicle.id)
      .then((res) => {
        if (!cancelled) setReport(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Failed to load tax report');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [vehicle?.id]);

  async function handleDownloadCsv() {
    if (!vehicle) return;
    try {
      await downloadCsv(
        `/api/vehicles/${encodeURIComponent(vehicle.id)}/tax-report.csv`,
        `tax-report-${vehicle.id}.csv`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Tax CSV export failed');
    }
  }

  if (!vehicle) {
    return (
      <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-sm text-zinc-400">
        Select a vehicle to generate its tax reimbursement report.
      </div>
    );
  }

  const totalDist = report
    ? report.summary.businessDistanceKm +
      report.summary.privateDistanceKm +
      report.summary.untaggedDistanceKm
    : 0;
  const businessPct = totalDist > 0 && report ? (report.summary.businessDistanceKm / totalDist) * 100 : 0;
  const privatePct = totalDist > 0 && report ? (report.summary.privateDistanceKm / totalDist) * 100 : 0;
  const currencyTotals = report?.chargingCostByCurrency ?? [];
  const mixedCurrencies = currencyTotals.length > 1;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-100">
            Tax &amp; Reimbursement Report
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Matches business trips to preceding priced charging sessions or weighted average electricity rates.
          </p>
          <p className="hidden print:block text-xs mt-1">
            Vehicle: {vehicle.displayName} ({vehicle.make} {vehicle.model ?? ''})
            {vehicle.vin ? ` • VIN: ${vehicle.vin}` : ''}
            {vehicle.odometerKm != null ? ` • Odometer: ${formatNumber(vehicle.odometerKm, 1)} km` : ''}
            {' • '}Generated: {new Date().toLocaleDateString()}
          </p>
        </div>
        <div className="flex items-center gap-2 no-print shrink-0">
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!report}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-zinc-100 font-semibold text-xs transition cursor-pointer"
          >
            <Printer className="w-4 h-4 text-emerald-400" />
            Print / Save PDF
          </button>
          <button
            type="button"
            onClick={handleDownloadCsv}
            disabled={!report}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Download Tax Report CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      {loading || !report ? (
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-8 text-center text-xs text-zinc-400">
          {loading ? 'Calculating tax report…' : 'No report data available.'}
        </div>
      ) : (
        <>
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3.5">
            <KpiCard
              icon={Briefcase}
              label="Business Distance"
              value={`${formatNumber(report.summary.businessDistanceKm, 1)} km`}
              sub={`${report.summary.businessDriveCount} business trips`}
            />
            <KpiCard
              icon={Zap}
              label="Business Energy"
              value={`${formatNumber(report.summary.businessEnergyKwh, 2)} kWh`}
              sub={`of ${formatNumber(report.totalChargedKwh, 1)} kWh charged`}
            />
            <KpiCard
              icon={Calculator}
              label="Weighted Avg Cost"
              value={
                mixedCurrencies
                  ? 'Mixed currencies'
                  : report.weightedCostPerKwh != null
                    ? `${formatCurrency(report.weightedCostPerKwh, report.currency, 3)}/kWh`
                    : 'Unpriced'
              }
              sub={`Total charged: ${
                mixedCurrencies
                  ? currencyTotals.map((t) => formatCurrency(t.cost, t.currency)).join(' · ')
                  : formatCurrency(report.totalChargingCost, report.currency)
              }`}
            />
            <div className="bg-gradient-to-br from-emerald-500/15 to-zinc-900 border border-emerald-500/35 rounded-2xl p-4 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                <FileSpreadsheet className="w-4 h-4" />
                <span>Actual Tax-Relevant Cost</span>
              </div>
              <div className="text-2xl font-bold text-emerald-400 tracking-tight">
                {mixedCurrencies
                  ? (report.summary.businessActualCostByCurrency?.length ?? 0) > 0
                    ? report.summary.businessActualCostByCurrency!
                        .map((t) => formatCurrency(t.cost, t.currency))
                        .join(' · ')
                    : '—'
                  : formatCurrency(report.summary.businessActualCost, report.currency)}
              </div>
              <div className="text-[11px] text-zinc-400">Deductible / reimbursable energy</div>
            </div>
            <KpiCard
              icon={Paperclip}
              label="Receipts Attached"
              value={String(report.receiptCount)}
              sub="Supporting charge proofs"
            />
          </div>

          {/* Mileage Split Bar */}
          {totalDist > 0 && (
            <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-zinc-200">Mileage Classification Split</span>
                <div className="flex flex-wrap items-center gap-4 text-[11px]">
                  <span className="text-emerald-300">
                    Business: {formatNumber(report.summary.businessDistanceKm, 1)} km ({formatNumber(businessPct, 0)}%)
                  </span>
                  <span className="text-sky-300">
                    Private: {formatNumber(report.summary.privateDistanceKm, 1)} km ({formatNumber(privatePct, 0)}%)
                  </span>
                  <span className="text-zinc-400">
                    Untagged: {formatNumber(report.summary.untaggedDistanceKm, 1)} km
                  </span>
                </div>
              </div>
              <div className="w-full h-2.5 rounded-full bg-zinc-800 overflow-hidden flex">
                <div
                  className="bg-emerald-500 h-full"
                  style={{ width: `${businessPct}%` }}
                />
                <div
                  className="bg-sky-500 h-full"
                  style={{ width: `${privatePct}%` }}
                />
              </div>
            </div>
          )}

          {/* Business Trips Table */}
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl overflow-hidden print-surface">
            <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-100">
                Business Trips Cost Breakdown ({report.businessTrips.length})
              </h2>
              <span className="text-xs text-zinc-500">
                Currency: {mixedCurrencies ? currencyTotals.map((t) => t.currency).join(', ') : report.currency}
              </span>
            </div>

            {report.businessTrips.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-400">
                No drives are tagged as <strong className="text-zinc-200">Business</strong> yet.
                Classify drives in the Drives &amp; Logbook tab to populate this report.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-800 text-[11px] uppercase tracking-wider text-zinc-500 bg-zinc-950/50">
                      <th className="py-3 px-4 font-medium">Trip Date</th>
                      <th className="py-3 px-4 font-medium text-right">Distance</th>
                      <th className="py-3 px-4 font-medium text-right">Energy</th>
                      <th className="py-3 px-4 font-medium text-right">Matched Rate</th>
                      <th className="py-3 px-4 font-medium">Cost Basis</th>
                      <th className="py-3 px-4 font-medium text-right">Actual Cost</th>
                      <th className="py-3 px-4 font-medium">Invoice #</th>
                      <th className="py-3 px-4 font-medium">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/80">
                    {report.businessTrips.map((trip) => (
                      <tr key={trip.driveId} className="hover:bg-zinc-800/30 transition">
                        <td className="py-3 px-4 text-zinc-200 whitespace-nowrap font-medium">
                          {trip.timesApproximate ? (
                            <span title="Rebuilt from odometer readings: the trip happened some time in this window.">
                              Between {formatTimeWindow(trip.startedAt, trip.endedAt)}
                            </span>
                          ) : (
                            formatDateTime(trip.startedAt)
                          )}
                        </td>
                        <td className="py-3 px-4 text-right text-zinc-200 whitespace-nowrap">
                          {formatNumber(trip.distanceKm, 1)} km
                        </td>
                        <td className="py-3 px-4 text-right text-zinc-300 whitespace-nowrap">
                          {formatNumber(trip.energyUsedKwh, 2)} kWh
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-zinc-300 whitespace-nowrap">
                          {trip.matchedCostPerKwh != null
                            ? `${formatCurrency(trip.matchedCostPerKwh, trip.currency ?? report.currency, 3)}/kWh`
                            : '—'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <CostBasisBadge basis={trip.costBasis} />
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-emerald-400 whitespace-nowrap">
                          {trip.actualEnergyCost != null
                            ? formatCurrency(trip.actualEnergyCost, trip.currency ?? report.currency)
                            : '—'}
                        </td>
                        <td className="py-3 px-4 font-mono text-zinc-400 whitespace-nowrap">
                          {trip.linkedInvoiceNumber ?? '—'}
                        </td>
                        <td className="py-3 px-4 text-zinc-400 max-w-xs truncate">
                          {trip.notes ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          {/* Printable Invoice / Receipt Appendix */}
          {report.businessTrips.some((t) => Boolean(t.linkedInvoiceNumber)) && (
            <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-4 space-y-2 print-surface">
              <div className="text-xs font-semibold text-zinc-200">
                Linked Charging Invoices &amp; Receipts Appendix
              </div>
              <div className="flex flex-wrap gap-2">
                {Array.from(
                  new Set(
                    report.businessTrips
                      .map((t) => t.linkedInvoiceNumber)
                      .filter((v): v is string => Boolean(v)),
                  ),
                ).map((inv) => (
                  <span
                    key={inv}
                    className="text-xs font-mono px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-300"
                  >
                    #{inv}
                  </span>
                ))}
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
  label,
  value,
  sub,
}: {
  icon: typeof Briefcase;
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-4 space-y-1.5">
      <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
        <Icon className="w-4 h-4 text-zinc-400" />
        <span>{label}</span>
      </div>
      <div className="text-xl font-bold text-zinc-100 tracking-tight">{value}</div>
      <div className="text-[11px] text-zinc-500">{sub}</div>
    </div>
  );
}

function CostBasisBadge({ basis }: { basis: TripCostBasis }) {
  if (basis === 'preceding_charge') {
    return (
      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
        Preceding Charge
      </span>
    );
  }
  if (basis === 'weighted_average') {
    return (
      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
        Weighted Avg
      </span>
    );
  }
  return (
    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
      Unpriced
    </span>
  );
}
