import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  EyeOff,
  FileCode2,
  KeyRound,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import type {
  AuditLogEntry,
  PersonalAccessTokenMeta,
  PrivacyConfig,
  PruneResult,
  Vehicle,
} from '../types';
import { formatDateShort, formatDateTime } from '../utils/format';
import { IS_STATIC_DEMO } from '../utils/env';
import { AiAssistantsCard } from './AiAssistantsCard';
import { PasskeysCard } from './PasskeysCard';
import { TimeZoneCard } from './TimeZoneCard';

interface SettingsViewProps {
  /** Undefined in the demo, which has no accounts. */
  passkeysUsable?: boolean;
  vehicles: Vehicle[];
  selectedVehicleId: string | null;
  /** Opens the AI assistant setup page. */
  onOpenAiSetup?: () => void;
}

export function SettingsView({
  vehicles,
  selectedVehicleId,
  passkeysUsable,
  onOpenAiSetup,
}: SettingsViewProps) {
  const [backupBusy, setBackupBusy] = useState(false);

  // CSV Importer state
  const [importVehicleId, setImportVehicleId] = useState(
    selectedVehicleId ?? vehicles[0]?.id ?? '',
  );
  const [importType, setImportType] = useState<'drives' | 'charges'>('drives');
  const [csvText, setCsvText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    importedCount: number;
    skippedCount: number;
  } | null>(null);

  // Security Audit Logs
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Location Privacy & Data Retention
  const [privacy, setPrivacy] = useState<PrivacyConfig>({
    pauseLocationLogging: false,
    retentionDays: null,
  });
  const [retentionInput, setRetentionInput] = useState('90');
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [privacyMsg, setPrivacyMsg] = useState<string | null>(null);
  const [pruneResult, setPruneResult] = useState<PruneResult | null>(null);

  // Personal Access Tokens & OpenAPI
  const [tokens, setTokens] = useState<PersonalAccessTokenMeta[]>([]);
  const [tokenName, setTokenName] = useState('');
  const [tokenExpiryDays, setTokenExpiryDays] = useState('');
  const [tokenBusy, setTokenBusy] = useState(false);
  const [newRawToken, setNewRawToken] = useState<string | null>(null);
  const [copiedPat, setCopiedPat] = useState(false);

  useEffect(() => {
    if (!importVehicleId && (selectedVehicleId || vehicles[0]?.id)) {
      setImportVehicleId(selectedVehicleId ?? vehicles[0]?.id ?? '');
    }
  }, [selectedVehicleId, vehicles, importVehicleId]);

  async function loadAuditLogs() {
    setLogsLoading(true);
    setError(null);
    try {
      const res = await api.listAuditLogs(100);
      setLogs(res.logs);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load audit logs');
    } finally {
      setLogsLoading(false);
    }
  }

  useEffect(() => {
    loadAuditLogs();
    api
      .getPrivacyConfig()
      .then((res) => {
        setPrivacy(res.config);
        setRetentionInput(res.config.retentionDays ? String(res.config.retentionDays) : '90');
      })
      .catch(() => {});
    api
      .listApiTokens()
      .then((res) => setTokens(res.tokens))
      .catch(() => {});
  }, []);

  async function handleToggleLocationPause(nextPaused: boolean) {
    setPrivacyBusy(true);
    setPrivacyMsg(null);
    setError(null);
    try {
      const res = await api.updatePrivacyConfig({ pauseLocationLogging: nextPaused });
      setPrivacy(res.config);
      setPrivacyMsg(
        nextPaused
          ? 'Location logging paused — GPS coordinates will be omitted from new snapshots.'
          : 'Location logging resumed.',
      );
      await loadAuditLogs();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update location privacy');
    } finally {
      setPrivacyBusy(false);
    }
  }

  async function handleSaveRetention(e: React.FormEvent) {
    e.preventDefault();
    setPrivacyBusy(true);
    setPrivacyMsg(null);
    setError(null);
    const trimmed = retentionInput.trim();
    const parsed = trimmed === '' ? null : Number(trimmed);
    if (parsed !== null && (!Number.isFinite(parsed) || parsed <= 0)) {
      setError('Retention days must be a positive number or blank for unlimited.');
      setPrivacyBusy(false);
      return;
    }
    try {
      const res = await api.updatePrivacyConfig({ retentionDays: parsed });
      setPrivacy(res.config);
      setPrivacyMsg(
        parsed
          ? `Retention policy saved (${Math.floor(parsed)} days for raw snapshots & GPS positions).`
          : 'Retention policy set to unlimited.',
      );
      await loadAuditLogs();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save retention policy');
    } finally {
      setPrivacyBusy(false);
    }
  }

  async function handlePruneNow() {
    const days = Number(retentionInput.trim());
    if (!Number.isFinite(days) || days <= 0) {
      setError('Enter a positive number of retention days before pruning.');
      return;
    }
    setPrivacyBusy(true);
    setPruneResult(null);
    setError(null);
    try {
      const res = await api.pruneTelemetry(days);
      setPruneResult(res);
      await loadAuditLogs();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Telemetry prune failed');
    } finally {
      setPrivacyBusy(false);
    }
  }

  async function handleCreateToken(e: React.FormEvent) {
    e.preventDefault();
    if (!tokenName.trim()) return;
    setTokenBusy(true);
    setError(null);
    setNewRawToken(null);
    try {
      const expiresInDays = tokenExpiryDays.trim() ? Number(tokenExpiryDays) : null;
      const res = await api.createApiToken({
        name: tokenName.trim(),
        expiresInDays:
          expiresInDays && Number.isFinite(expiresInDays) && expiresInDays > 0
            ? expiresInDays
            : null,
      });
      setTokens((prev) => [res.token, ...prev]);
      setNewRawToken(res.rawToken);
      setTokenName('');
      setTokenExpiryDays('');
      await loadAuditLogs();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create Personal Access Token');
    } finally {
      setTokenBusy(false);
    }
  }

  async function handleRevokeToken(id: string) {
    setError(null);
    try {
      await api.revokeApiToken(id);
      setTokens((prev) =>
        prev.map((t) => (t.id === id ? { ...t, revokedAt: Date.now() } : t)),
      );
      await loadAuditLogs();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to revoke token');
    }
  }

  async function copyPat() {
    if (!newRawToken) return;
    try {
      await navigator.clipboard.writeText(newRawToken);
      setCopiedPat(true);
      setTimeout(() => setCopiedPat(false), 2000);
    } catch {
      // ignore
    }
  }

  async function handleDownloadBackup() {
    setBackupBusy(true);
    setError(null);
    try {
      await api.downloadJsonBackup();
      await loadAuditLogs();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'JSON backup download failed');
    } finally {
      setBackupBusy(false);
    }
  }

  function handleCsvFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file);
  }

  async function handleImportCsv(e: React.FormEvent) {
    e.preventDefault();
    if (!importVehicleId || !csvText.trim()) return;
    setImporting(true);
    setImportResult(null);
    setError(null);
    try {
      const res = await api.importCsv({
        vehicleId: importVehicleId,
        type: importType,
        csv: csvText,
      });
      setImportResult(res);
      await loadAuditLogs();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'CSV import failed');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-zinc-100">
          Data Portability &amp; Security
        </h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Export full JSON backups, import historical TeslaMate/CSV logs, and review the persistent security audit trail.
        </p>
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      {/* Backup & Import Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Full JSON Backup */}
        <div className="xl:col-span-5 bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Database className="w-4 h-4 text-emerald-400" />
              <span>Full JSON Backup</span>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Download a complete portable snapshot of all vehicles, drives, charging sessions,
              parking sessions, geofences, and electricity tariffs in open JSON format. Zero vendor
              lock-in.
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownloadBackup}
            disabled={backupBusy}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
          >
            <Download className="w-4 h-4" />
            {backupBusy ? 'Preparing Backup…' : 'Download Full JSON Backup'}
          </button>
        </div>

        {/* TeslaMate / CSV Importer */}
        <div className="xl:col-span-7 bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Upload className="w-4 h-4 text-cyan-400" />
            <span>TeslaMate / CSV Importer</span>
          </div>

          <form onSubmit={handleImportCsv} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Target Vehicle
                </label>
                <select
                  value={importVehicleId}
                  onChange={(e) => setImportVehicleId(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
                >
                  {vehicles.length === 0 ? (
                    <option value="">No vehicles available</option>
                  ) : (
                    vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.displayName} ({v.make})
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">Data Type</label>
                <div className="grid grid-cols-2 gap-2">
                  {(['drives', 'charges'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setImportType(t)}
                      className={`py-2 px-3 rounded-xl text-xs font-medium capitalize border transition cursor-pointer ${
                        importType === t
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                          : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-zinc-300">
                CSV Content (Upload .csv or paste below)
              </label>
              <label className="text-xs text-cyan-400 hover:text-cyan-300 cursor-pointer font-medium">
                Choose .csv file
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleCsvFile}
                  className="hidden"
                />
              </label>
            </div>

            <textarea
              rows={4}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder={
                importType === 'drives'
                  ? 'start_date,end_date,distance,duration_min,start_battery_level,end_battery_level,tag,notes'
                  : 'start_date,end_date,charge_energy_added,cost,currency,charger_type,tag,invoice_number'
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200 focus:outline-none focus:border-emerald-500"
            />

            {importResult && (
              <div className="text-xs text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  Import complete: <strong>{importResult.importedCount}</strong> imported,{' '}
                  <strong>{importResult.skippedCount}</strong> skipped.
                </span>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={importing || !importVehicleId || !csvText.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                {importing ? 'Importing…' : `Import ${importType === 'drives' ? 'Drives' : 'Charges'} CSV`}
              </button>
            </div>
          </form>
        </div>
      </div>

      {passkeysUsable !== undefined && <PasskeysCard usable={passkeysUsable} />}

      {!IS_STATIC_DEMO && <TimeZoneCard />}

      {/* Location Privacy & Data Retention */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <EyeOff className="w-4 h-4 text-emerald-400" />
            <span>Location Privacy &amp; Data Retention</span>
          </div>
          {privacy.pauseLocationLogging && (
            <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
              Location Logging Paused
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Pause Location Logging Toggle */}
          <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-4 flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-zinc-100">Pause Location Logging</div>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                When enabled, GPS latitude/longitude coordinates are stripped from incoming
                snapshots and never persisted to disk. Battery, charging, and odometer telemetry
                continue normally.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={privacy.pauseLocationLogging}
              disabled={privacyBusy}
              onClick={() => handleToggleLocationPause(!privacy.pauseLocationLogging)}
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                privacy.pauseLocationLogging ? 'bg-amber-500' : 'bg-zinc-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  privacy.pauseLocationLogging ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Retention Policy & Prune */}
          <form
            onSubmit={handleSaveRetention}
            className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-4 space-y-3"
          >
            <div>
              <div className="text-xs font-semibold text-zinc-100">
                Raw Telemetry Retention Policy (Days)
              </div>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Prunes high-frequency raw snapshots &amp; GPS breadcrumbs older than N days.
                Completed drives, charging sessions, receipts, and tax reports are always preserved.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="number"
                min={1}
                step={1}
                value={retentionInput}
                onChange={(e) => setRetentionInput(e.target.value)}
                placeholder="90"
                className="w-28 px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={privacyBusy}
                className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer"
              >
                Save Policy
              </button>
              <button
                type="button"
                disabled={privacyBusy}
                onClick={handlePruneNow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-50 border border-rose-500/35 text-xs font-semibold text-rose-300 transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Prune Raw Telemetry Now
              </button>
            </div>
          </form>
        </div>

        {privacyMsg && (
          <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-3.5 py-2 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {privacyMsg}
          </div>
        )}

        {pruneResult && (
          <div className="text-xs text-cyan-200 bg-cyan-500/10 border border-cyan-500/30 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" />
            <span>
              Pruned <strong>{pruneResult.deletedSnapshots}</strong> raw snapshots and{' '}
              <strong>{pruneResult.deletedPositions}</strong> GPS positions before{' '}
              <code>{formatDateShort(Date.parse(pruneResult.cutoffIso))}</code>. All drives,
              charging sessions, and tax records remain intact.
            </span>
          </div>
        )}
      </div>

      {/* Personal Access Tokens & OpenAPI 3.1 */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-emerald-400" />
              Personal Access Tokens (Read-Only REST API)
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Generate scoped bearer tokens for Home Assistant, Grafana, or custom scripts. Strictly read-only (GET endpoints only).
              {!IS_STATIC_DEMO && ' AI assistants get their own tokens in the AI Assistants card below.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              api.downloadOpenApiSpec().catch((err) => {
                setError(err instanceof ApiError ? err.message : 'OpenAPI download failed');
              })
            }
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-zinc-100 transition cursor-pointer shrink-0"
          >
            <FileCode2 className="w-4 h-4 text-cyan-400" />
            Download OpenAPI 3.1 Spec
          </button>
        </div>

        {/* Create PAT Form */}
        <form
          onSubmit={handleCreateToken}
          className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 bg-zinc-950/60 border border-zinc-800/80 rounded-xl p-3.5"
        >
          <input
            type="text"
            required
            value={tokenName}
            onChange={(e) => setTokenName(e.target.value)}
            placeholder="Token label (e.g., Home Assistant)"
            maxLength={80}
            className="flex-1 px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
          />
          <input
            type="number"
            min={1}
            value={tokenExpiryDays}
            onChange={(e) => setTokenExpiryDays(e.target.value)}
            placeholder="Expires in days (optional)"
            className="sm:w-48 px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
          />
          <button
            type="submit"
            disabled={tokenBusy || !tokenName.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            {tokenBusy ? 'Creating…' : 'Create Token'}
          </button>
        </form>

        {/* One-time Raw Token Banner */}
        {newRawToken && (
          <div className="bg-emerald-500/10 border border-emerald-500/35 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-emerald-300">
                Personal Access Token Created — Copy Now (Shown Once)
              </span>
              <button
                type="button"
                onClick={copyPat}
                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-300 hover:text-emerald-200 cursor-pointer"
              >
                {copiedPat ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedPat ? 'Copied' : 'Copy Token'}
              </button>
            </div>
            <code className="block text-xs font-mono bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-emerald-200 break-all select-all">
              {newRawToken}
            </code>
            <pre className="text-[11px] font-mono text-zinc-400 bg-zinc-950/70 border border-zinc-800/80 rounded-lg px-3 py-2 overflow-x-auto">
              {`curl -H "Authorization: Bearer ${newRawToken}" ${window.location.origin}/api/vehicles`}
            </pre>
          </div>
        )}

        {/* Existing Tokens Table */}
        {tokens.length === 0 ? (
          <div className="text-xs text-zinc-500 text-center py-4">
            No Personal Access Tokens created yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-800 text-[11px] uppercase tracking-wider text-zinc-500">
                  <th className="py-2.5 px-3 font-medium">Name</th>
                  <th className="py-2.5 px-3 font-medium">Type</th>
                  <th className="py-2.5 px-3 font-medium">Prefix</th>
                  <th className="py-2.5 px-3 font-medium">Created</th>
                  <th className="py-2.5 px-3 font-medium">Last Used</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80">
                {tokens.map((t) => {
                  const isRevoked = Boolean(t.revokedAt);
                  const isExpired = Boolean(t.expiresAt && t.expiresAt < Date.now());
                  return (
                    <tr key={t.id} className="hover:bg-zinc-800/30 transition">
                      <td className="py-2.5 px-3 font-medium text-zinc-200 whitespace-nowrap">
                        {t.name}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {t.kind === 'ai' ? (
                          <span
                            className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/30"
                            title={t.scopes.join(', ')}
                          >
                            AI assistant
                          </span>
                        ) : (
                          <span
                            className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 border border-zinc-700"
                            title={t.scopes.join(', ')}
                          >
                            API
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-zinc-400 whitespace-nowrap">
                        {t.tokenPrefix}…
                      </td>
                      <td className="py-2.5 px-3 text-zinc-400 whitespace-nowrap">
                        {formatDateShort(t.createdAt)}
                      </td>
                      <td className="py-2.5 px-3 text-zinc-400 whitespace-nowrap">
                        {t.lastUsedAt ? formatDateTime(t.lastUsedAt) : 'Never'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {isRevoked ? (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
                            Revoked
                          </span>
                        ) : isExpired ? (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            Expired
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {!isRevoked && (
                          <button
                            type="button"
                            onClick={() => handleRevokeToken(t.id)}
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

      {!IS_STATIC_DEMO && (
        <AiAssistantsCard
          onTokenCreated={(token) => setTokens((prev) => [token, ...prev])}
          onOpenSetup={onOpenAiSetup}
        />
      )}

      {/* Persistent Security Audit Log */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Shield className="w-4 h-4 text-emerald-400" />
            <span>Security Audit Log ({logs.length})</span>
          </div>
          <button
            type="button"
            onClick={loadAuditLogs}
            disabled={logsLoading}
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${logsLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {logsLoading && logs.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-400">Loading audit logs…</div>
        ) : logs.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            No audit events recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-800 text-[11px] uppercase tracking-wider text-zinc-500 bg-zinc-950/50">
                  <th className="py-3 px-4 font-medium">Timestamp</th>
                  <th className="py-3 px-4 font-medium">User</th>
                  <th className="py-3 px-4 font-medium">Action</th>
                  <th className="py-3 px-4 font-medium">Resource</th>
                  <th className="py-3 px-4 font-medium">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80">
                {logs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-zinc-800/30 transition">
                    <td className="py-2.5 px-4 text-zinc-300 whitespace-nowrap">
                      {formatDateTime(entry.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 text-zinc-300 whitespace-nowrap">
                      {entry.userEmail ?? entry.userId ?? 'system'}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-zinc-800 text-emerald-300 border border-zinc-700/70">
                        {entry.action}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-zinc-400 whitespace-nowrap">
                      {entry.resource}
                    </td>
                    <td className="py-2.5 px-4 text-zinc-400 max-w-md truncate">
                      {entry.detail ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
