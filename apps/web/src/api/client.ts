import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/browser';
import type {
  AdvancedAnalyticsResponse,
  AlertConfig,
  AlertRecord,
  AuditLogEntry,
  AuthLoginResponse,
  AuthMeResponse,
  AuthProvidersResponse,
  AutoTagRule,
  BudgetConfig,
  BudgetResponse,
  ChargeDetailResponse,
  ChargeSession,
  DemoAction,
  DigestConfig,
  Drive,
  DriveTag,
  EvaluatedMaintenanceReminder,
  Geofence,
  MaintenanceCategory,
  MaintenanceRecord,
  MfaEnrollResponse,
  MfaVerifyResponse,
  McpConfig,
  PasskeyMeta,
  PersonalAccessTokenMeta,
  PollVehicleResult,
  PollingChoice,
  PollingDetails,
  PollingOverview,
  Position,
  PrivacyConfig,
  PruneResult,
  PublicShareResponse,
  ShareLinkMeta,
  Tariff,
  TaxReport,
  TcoReport,
  TelemetryDigest,
  TeslaOAuthCompleteResponse,
  TeslaOnboardingStatus,
  TeslaReceiptSyncResponse,
  TeslaRegion,
  TeslaSyncResponse,
  TouSlot,
  Vehicle,
  VehicleHealthReport,
  BmwOnboardingStatus,
  BmwSignIn,
  BmwSignInProgress,
  HyundaiBrand,
  HyundaiOnboardingStatus,
  HyundaiSyncResponse,
  VolvoOAuthCompleteResponse,
  TelegramChat,
  VolvoOnboardingStatus,
  VolvoSyncResponse,
  YearReviewResponse,
} from '../types';
import { IS_STATIC_DEMO } from '../utils/env';
import { getTransport } from './transport';

const TOKEN_STORAGE_KEY = 'opentelematics_session_token';

/** Each demo tab has its own server, so a token from another tab would be rejected. */
function tokenStorage(): Storage {
  return IS_STATIC_DEMO ? sessionStorage : localStorage;
}

export function getStoredToken(): string | null {
  try {
    return tokenStorage().getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      tokenStorage().setItem(TOKEN_STORAGE_KEY, token);
    } else {
      tokenStorage().removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string | null;
    skipAuth?: boolean;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const activeToken = options.skipAuth ? null : (options.token ?? getStoredToken());
  if (activeToken) {
    headers['Authorization'] = `Bearer ${activeToken}`;
  }

  const res = await getTransport().fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    let errCode = `HTTP_${res.status}`;
    let errMsg = `Request failed (${res.status})`;
    try {
      const parsed = (await res.json()) as { error?: string; message?: string };
      if (parsed.error) errCode = parsed.error;
      if (parsed.message) errMsg = parsed.message;
    } catch {
      // non-JSON error
    }
    throw new ApiError(res.status, errCode, errMsg);
  }

  return (await res.json()) as T;
}

export async function downloadFile(path: string, filename: string): Promise<void> {
  const token = getStoredToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const res = await getTransport().fetch(path, { headers });
  if (!res.ok) {
    throw new ApiError(res.status, `HTTP_${res.status}`, `Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadCsv(path: string, filename: string): Promise<void> {
  return downloadFile(path, filename);
}

export const api = {
  // Auth & MFA
  getAuthProviders: () => request<AuthProvidersResponse>('/api/auth/providers', { skipAuth: true }),

  setupOwner: (payload: {
    email: string;
    password: string;
    displayName?: string;
    setupToken?: string;
  }) =>
    request<AuthLoginResponse>('/api/auth/setup', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    }),

  login: (payload: { email: string; password: string }) =>
    request<AuthLoginResponse>('/api/auth/login', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    }),

  demoLogin: () =>
    request<AuthLoginResponse>('/api/auth/demo-login', {
      method: 'POST',
      skipAuth: true,
    }),

  getMe: (token?: string) => request<AuthMeResponse>('/api/auth/me', { token }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  enrollMfa: () => request<MfaEnrollResponse>('/api/auth/mfa/enroll', { method: 'POST' }),

  verifyMfa: (code: string) =>
    request<MfaVerifyResponse>('/api/auth/mfa/verify', {
      method: 'POST',
      body: { code },
    }),

  // Passkeys
  passkeyLoginOptions: () =>
    request<PublicKeyCredentialRequestOptionsJSON>('/api/auth/passkeys/login/options', {
      method: 'POST',
      skipAuth: true,
    }),

  passkeyLoginVerify: (response: AuthenticationResponseJSON) =>
    request<MfaVerifyResponse>('/api/auth/passkeys/login/verify', {
      method: 'POST',
      body: { response },
      skipAuth: true,
    }),

  listPasskeys: () => request<{ passkeys: PasskeyMeta[] }>('/api/auth/passkeys'),

  passkeyRegisterOptions: (code: string) =>
    request<PublicKeyCredentialCreationOptionsJSON>('/api/auth/passkeys/register/options', {
      method: 'POST',
      body: { code },
    }),

  passkeyRegisterVerify: (name: string, response: RegistrationResponseJSON) =>
    request<{ passkey: PasskeyMeta }>('/api/auth/passkeys/register/verify', {
      method: 'POST',
      body: { name, response },
    }),

  renamePasskey: (id: string, name: string) =>
    request<{ ok: boolean; name: string }>(`/api/auth/passkeys/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { name },
    }),

  removePasskey: (id: string, code: string) =>
    request<{ ok: boolean; token: string }>(
      `/api/auth/passkeys/${encodeURIComponent(id)}/remove`,
      { method: 'POST', body: { code } },
    ),

  // Vehicles (Read-Only Telemetry + Cosmetic Customization)
  listVehicles: () => request<{ vehicles: Vehicle[] }>('/api/vehicles'),

  updateVehicle: (
    vehicleId: string,
    payload: {
      displayName?: string;
      model?: string | null;
      color?: string | null;
      nominalBatteryCapacityKwh?: number | null;
    },
  ) =>
    request<{ vehicle: Vehicle }>(`/api/vehicles/${encodeURIComponent(vehicleId)}`, {
      method: 'PATCH',
      body: payload,
    }),

  pollVehicle: (vehicleId: string) =>
    request<PollVehicleResult>(`/api/vehicles/${encodeURIComponent(vehicleId)}/poll`, {
      method: 'POST',
    }),

  // Drives
  listDrives: (vehicleId: string, params?: { tag?: DriveTag; from?: number; to?: number }) => {
    const qs = new URLSearchParams();
    if (params?.tag) qs.set('tag', params.tag);
    if (params?.from) qs.set('from', String(params.from));
    if (params?.to) qs.set('to', String(params.to));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ drives: Drive[] }>(`/api/vehicles/${encodeURIComponent(vehicleId)}/drives${suffix}`);
  },

  getDriveDetail: (driveId: string) =>
    request<{ drive: Drive; positions: Position[] }>(
      `/api/drives/${encodeURIComponent(driveId)}`,
    ),

  updateDrive: (driveId: string, patch: { tag?: DriveTag; notes?: string | null }) =>
    request<{ drive: Drive }>(`/api/drives/${encodeURIComponent(driveId)}`, {
      method: 'PATCH',
      body: patch,
    }),

  // Charges
  listCharges: (vehicleId: string, params?: { tag?: DriveTag; from?: number; to?: number }) => {
    const qs = new URLSearchParams();
    if (params?.tag) qs.set('tag', params.tag);
    if (params?.from) qs.set('from', String(params.from));
    if (params?.to) qs.set('to', String(params.to));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ charges: ChargeSession[] }>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/charges${suffix}`,
    );
  },

  updateCharge: (
    chargeId: string,
    patch: {
      cost?: number | null;
      currency?: string | null;
      tariffName?: string | null;
      tag?: DriveTag;
      notes?: string | null;
      invoiceNumber?: string | null;
      receiptFilename?: string | null;
      receiptMimeType?: string | null;
      receiptData?: string | null;
      solarSharePct?: number | null;
    },
  ) =>
    request<{ charge: ChargeSession }>(`/api/charges/${encodeURIComponent(chargeId)}`, {
      method: 'PATCH',
      body: patch,
    }),

  // Tax Report
  getTaxReport: (vehicleId: string, params?: { from?: number; to?: number }) => {
    const qs = new URLSearchParams();
    if (params?.from) qs.set('from', String(params.from));
    if (params?.to) qs.set('to', String(params.to));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<TaxReport>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/tax-report${suffix}`,
    );
  },

  // Budget
  getBudget: (providerId = 'tesla-fleet') =>
    request<BudgetResponse>(`/api/budget?providerId=${encodeURIComponent(providerId)}`),

  updateBudget: (
    patch: Partial<BudgetConfig>,
  ) =>
    request<{ config: BudgetConfig; status: BudgetResponse['status'] }>('/api/budget', {
      method: 'PATCH',
      body: patch,
    }),

  // Polling intervals (default + per vehicle)
  getPolling: () => request<PollingOverview>('/api/polling'),

  estimatePolling: (choice: PollingChoice) =>
    request<PollingDetails>('/api/polling/estimate', { method: 'POST', body: choice }),

  setDefaultPolling: (choice: PollingChoice) =>
    request<PollingOverview>('/api/polling/default', { method: 'PUT', body: choice }),

  setVehiclePolling: (vehicleId: string, choice: PollingChoice) =>
    request<PollingOverview>(`/api/polling/vehicles/${encodeURIComponent(vehicleId)}`, {
      method: 'PUT',
      body: choice,
    }),

  resetVehiclePolling: (vehicleId: string) =>
    request<PollingOverview>(`/api/polling/vehicles/${encodeURIComponent(vehicleId)}`, {
      method: 'DELETE',
    }),

  // Read-Only Tesla Onboarding
  getTeslaOnboardingStatus: () =>
    request<TeslaOnboardingStatus>('/api/onboarding/tesla/status'),

  generateTeslaKeys: () =>
    request<{ publicKeyPem: string; publicKeyRawHex: string; wellKnownPath: string }>(
      '/api/onboarding/tesla/generate-keys',
      { method: 'POST' },
    ),

  startTeslaOAuth: (payload: {
    clientId: string;
    clientSecret?: string;
    redirectUri: string;
    region: TeslaRegion;
    domain?: string;
    includeChargingBilling?: boolean;
  }) =>
    request<{
      authorizeUrl: string;
      state: string;
      region: TeslaRegion;
      scopes: string[];
      includeChargingBilling?: boolean;
    }>('/api/onboarding/tesla/oauth/start', { method: 'POST', body: payload }),

  completeTeslaOAuth: (payload: { code: string; state: string }) =>
    request<TeslaOAuthCompleteResponse>('/api/onboarding/tesla/oauth/callback', {
      method: 'POST',
      body: payload,
    }),

  syncTeslaVehicles: () =>
    request<TeslaSyncResponse>('/api/onboarding/tesla/sync', {
      method: 'POST',
    }),

  syncTeslaReceipts: (payload?: { vehicleId?: string; days?: number }) =>
    request<TeslaReceiptSyncResponse>('/api/onboarding/tesla/sync-receipts', {
      method: 'POST',
      body: payload ?? {},
    }),

  // Read-Only Volvo Cars Onboarding (EU Data Act)
  getVolvoOnboardingStatus: () =>
    request<VolvoOnboardingStatus>('/api/onboarding/volvo/status'),

  startVolvoOAuth: (payload: {
    clientId: string;
    clientSecret?: string;
    vccApiKey: string;
    redirectUri: string;
  }) =>
    request<{ authorizeUrl: string; state: string; scopes: string[] }>(
      '/api/onboarding/volvo/oauth/start',
      { method: 'POST', body: payload },
    ),

  completeVolvoOAuth: (payload: { code: string; state: string }) =>
    request<VolvoOAuthCompleteResponse>('/api/onboarding/volvo/oauth/callback', {
      method: 'POST',
      body: payload,
    }),

  syncVolvoVehicles: () =>
    request<VolvoSyncResponse>('/api/onboarding/volvo/sync', {
      method: 'POST',
    }),

  // Read-only BMW CarData setup
  getBmwOnboardingStatus: () => request<BmwOnboardingStatus>('/api/onboarding/bmw/status'),

  startBmwSignIn: (clientId: string) =>
    request<BmwSignIn>('/api/onboarding/bmw/device/start', { method: 'POST', body: { clientId } }),

  pollBmwSignIn: () =>
    request<BmwSignInProgress>('/api/onboarding/bmw/device/poll', { method: 'POST' }),

  syncBmwVehicles: () =>
    request<{ ok: boolean; vehiclesSynced: number }>('/api/onboarding/bmw/sync', {
      method: 'POST',
    }),

  importBmwCharges: () =>
    request<{ ok: boolean; found: number; stored: number; warning: string | null }>(
      '/api/onboarding/bmw/import-charges',
      { method: 'POST' },
    ),

  // Read-only Hyundai, Kia and Genesis setup
  getHyundaiOnboardingStatus: () =>
    request<HyundaiOnboardingStatus>('/api/onboarding/hyundai/status'),

  connectHyundai: (brand: HyundaiBrand, clientId: string, clientSecret: string) =>
    request<HyundaiSyncResponse>('/api/onboarding/hyundai/connect', {
      method: 'POST',
      body: { brand, clientId, clientSecret },
    }),

  syncHyundaiVehicles: (brand: HyundaiBrand) =>
    request<HyundaiSyncResponse>('/api/onboarding/hyundai/sync', {
      method: 'POST',
      body: { brand },
    }),

  // Demo Mode Simulation Controls
  triggerDemoAction: (vehicleId: string, action: DemoAction, seconds?: number) =>
    request<{
      action: DemoAction;
      mode: string;
      vehicle: Vehicle;
      snapshot: Vehicle['latestSnapshot'];
    }>(`/api/demo/vehicles/${encodeURIComponent(vehicleId)}/action`, {
      method: 'POST',
      body: seconds ? { action, seconds } : { action },
    }),

  // Vehicle Health & Analytics
  getVehicleHealth: (vehicleId: string) =>
    request<VehicleHealthReport>(`/api/vehicles/${encodeURIComponent(vehicleId)}/health`),

  // Geofences & Per-Location Tariffs
  listGeofences: () => request<{ geofences: Geofence[] }>('/api/geofences'),

  createGeofence: (payload: {
    id?: string;
    name: string;
    latitude: number;
    longitude: number;
    radiusM: number;
    tariffId?: string | null;
    aiName?: string | null;
    hiddenFromAi?: boolean;
  }) =>
    request<{ geofence: Geofence }>('/api/geofences', {
      method: 'POST',
      body: payload,
    }),

  deleteGeofence: (id: string) =>
    request<{ ok: boolean }>(`/api/geofences/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listTariffs: () => request<{ tariffs: Tariff[] }>('/api/tariffs'),

  createTariff: (payload: {
    id?: string;
    name: string;
    geofenceId?: string | null;
    costPerKwh: number;
    currency: string;
    idleFeePerMin?: number | null;
    isDefault?: boolean;
    touSchedule?: TouSlot[];
  }) =>
    request<{ tariff: Tariff }>('/api/tariffs', {
      method: 'POST',
      body: payload,
    }),

  deleteTariff: (id: string) =>
    request<{ ok: boolean }>(`/api/tariffs/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Alerts & Notifiers
  listAlerts: (vehicleId?: string, unacknowledgedOnly?: boolean) => {
    const qs = new URLSearchParams();
    if (vehicleId) qs.set('vehicleId', vehicleId);
    if (unacknowledgedOnly) qs.set('unacknowledgedOnly', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ alerts: AlertRecord[] }>(`/api/alerts${suffix}`);
  },

  acknowledgeAlert: (id: string) =>
    request<{ ok: boolean }>(`/api/alerts/${encodeURIComponent(id)}/ack`, {
      method: 'POST',
    }),

  getAlertConfig: () => request<{ config: AlertConfig }>('/api/alerts/config'),

  updateAlertConfig: (patch: Partial<AlertConfig> & { telegramBotToken?: string | null }) =>
    request<{ config: AlertConfig }>('/api/alerts/config', {
      method: 'PATCH',
      body: patch,
    }),

  findTelegramChats: (botToken?: string) =>
    request<{ chats: TelegramChat[] }>('/api/alerts/telegram/chats', {
      method: 'POST',
      body: { botToken },
    }),

  sendTestAlert: () =>
    request<{ ok: boolean; alert: AlertRecord; delivered: string[]; failed: string[] }>(
      '/api/alerts/test',
      { method: 'POST' },
    ),

  // Data Portability & Audit Logs
  downloadDriveGpx: (driveId: string) =>
    downloadFile(
      `/api/drives/${encodeURIComponent(driveId)}/export.gpx`,
      `drive-${driveId}.gpx`,
    ),

  downloadJsonBackup: () =>
    downloadFile('/api/export/json', 'opentelematics-backup.json'),

  importCsv: (payload: { vehicleId: string; type: 'drives' | 'charges'; csv: string }) =>
    request<{ importedCount: number; skippedCount: number }>('/api/import/csv', {
      method: 'POST',
      body: payload,
    }),

  listAuditLogs: (limit = 100) =>
    request<{ logs: AuditLogEntry[] }>(`/api/audit-logs?limit=${encodeURIComponent(String(limit))}`),

  // Charge Detail & Curve
  getChargeDetail: (chargeId: string) =>
    request<ChargeDetailResponse>(`/api/charges/${encodeURIComponent(chargeId)}`),

  // Personal Access Tokens (Read-Only REST API)
  listApiTokens: () => request<{ tokens: PersonalAccessTokenMeta[] }>('/api/tokens'),

  createApiToken: (payload: {
    name: string;
    kind?: 'api' | 'ai';
    scopes?: string[];
    expiresInDays?: number | null;
  }) =>
    request<{ token: PersonalAccessTokenMeta; rawToken: string }>('/api/tokens', {
      method: 'POST',
      body: payload,
    }),

  revokeApiToken: (id: string) =>
    request<{ ok: boolean }>(`/api/tokens/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // OpenAPI 3.1 Spec
  downloadOpenApiSpec: () =>
    downloadFile('/api/openapi.json', 'opentelematics-openapi.json'),

  // Time zone (owner only)
  getMcpConfig: () => request<{ config: McpConfig }>('/api/mcp/config'),

  setMcpConfig: (patch: Partial<McpConfig>) =>
    request<{ config: McpConfig }>('/api/mcp/config', { method: 'PATCH', body: patch }),

  getTimeZone: () => request<{ timeZone: string }>('/api/settings/time-zone'),

  setTimeZone: (timeZone: string) =>
    request<{ timeZone: string }>('/api/settings/time-zone', {
      method: 'PATCH',
      body: { timeZone },
    }),

  // Location Privacy & Retention
  getPrivacyConfig: () => request<{ config: PrivacyConfig }>('/api/privacy'),

  updatePrivacyConfig: (payload: Partial<PrivacyConfig>) =>
    request<{ config: PrivacyConfig }>('/api/privacy', {
      method: 'PATCH',
      body: payload,
    }),

  pruneTelemetry: (retentionDays?: number) =>
    request<PruneResult>('/api/privacy/prune', {
      method: 'POST',
      body: retentionDays !== undefined ? { retentionDays } : {},
    }),

  // Real-Time SSE (30s Single-Use Ticket)
  createRealtimeTicket: () =>
    request<{ ticket: string; expiresInSec: number; webSocketPath?: string }>('/api/realtime/ticket', {
      method: 'POST',
    }),

  /** `webSocketPath` comes with the ticket when the server sends events over a WebSocket. */
  getEventsUrl: (ticket: string, webSocketPath?: string): string =>
    `${webSocketPath ?? '/api/events/stream'}?ticket=${encodeURIComponent(ticket)}`,

  // WP-20: Auto-Tagging Rules & Retagging
  listAutoTagRules: () => request<{ rules: AutoTagRule[] }>('/api/auto-tag-rules'),

  createAutoTagRule: (payload: {
    name: string;
    tag: 'business' | 'private';
    startGeofenceId?: string | null;
    endGeofenceId?: string | null;
    daysOfWeek?: number[] | null;
    startHour?: number | null;
    endHour?: number | null;
    priority?: number;
    enabled?: boolean;
  }) =>
    request<{ rule: AutoTagRule }>('/api/auto-tag-rules', {
      method: 'POST',
      body: payload,
    }),

  deleteAutoTagRule: (id: string) =>
    request<{ ok: boolean }>(`/api/auto-tag-rules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  retagDrives: (vehicleId: string) =>
    request<{ updatedCount: number }>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/drives/retag`,
      { method: 'POST' },
    ),

  // WP-21: Advanced Analytics (Road Trips, Efficiency Matrix, Sentry Cost)
  getAdvancedAnalytics: (vehicleId: string) =>
    request<AdvancedAnalyticsResponse>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/analytics/advanced`,
    ),

  // WP-22: Maintenance & TCO
  getMaintenance: (vehicleId: string) =>
    request<{ records: MaintenanceRecord[]; reminders: EvaluatedMaintenanceReminder[] }>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/maintenance`,
    ),

  createMaintenanceRecord: (
    vehicleId: string,
    payload: {
      category: MaintenanceCategory;
      title: string;
      performedAt?: number | string;
      odometerKm?: number | null;
      cost: number;
      currency?: string;
      notes?: string | null;
      invoiceNumber?: string | null;
    },
  ) =>
    request<{ record: MaintenanceRecord }>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/maintenance/records`,
      { method: 'POST', body: payload },
    ),

  deleteMaintenanceRecord: (vehicleId: string, recordId: string) =>
    request<{ ok: boolean }>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/maintenance/records/${encodeURIComponent(recordId)}`,
      { method: 'DELETE' },
    ),

  createMaintenanceReminder: (
    vehicleId: string,
    payload: {
      category: MaintenanceCategory;
      title: string;
      intervalKm?: number | null;
      intervalDays?: number | null;
      lastDoneOdometerKm?: number | null;
      lastDoneAt?: number | null;
      enabled?: boolean;
    },
  ) =>
    request<{ reminder: EvaluatedMaintenanceReminder }>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/maintenance/reminders`,
      { method: 'POST', body: payload },
    ),

  deleteMaintenanceReminder: (vehicleId: string, reminderId: string) =>
    request<{ ok: boolean }>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/maintenance/reminders/${encodeURIComponent(reminderId)}`,
      { method: 'DELETE' },
    ),

  getTcoReport: (
    vehicleId: string,
    params?: { iceLitersPer100Km?: number; fuelPricePerLiter?: number; currency?: string },
  ) => {
    const qs = new URLSearchParams();
    if (params?.iceLitersPer100Km != null) qs.set('iceLitersPer100Km', String(params.iceLitersPer100Km));
    if (params?.fuelPricePerLiter != null) qs.set('fuelPricePerLiter', String(params.fuelPricePerLiter));
    if (params?.currency) qs.set('currency', params.currency);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<TcoReport>(`/api/vehicles/${encodeURIComponent(vehicleId)}/tco${suffix}`);
  },

  // WP-23: Share Links & Year in Review
  listShareLinks: (vehicleId: string) =>
    request<{ links: ShareLinkMeta[] }>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/share-links`,
    ),

  createShareLink: (
    vehicleId: string,
    payload: { label?: string; expiresInHours?: number; fuzzHomeRadiusM?: number },
  ) =>
    request<{ link: ShareLinkMeta; rawToken: string; sharePath: string }>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/share-links`,
      { method: 'POST', body: payload },
    ),

  revokeShareLink: (vehicleId: string, linkId: string) =>
    request<{ ok: boolean }>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/share-links/${encodeURIComponent(linkId)}`,
      { method: 'DELETE' },
    ),

  getPublicShare: (token: string) =>
    request<PublicShareResponse>(`/api/share/${encodeURIComponent(token)}`, { skipAuth: true }),

  getYearReview: (vehicleId: string, year?: number) => {
    const qs = year ? `?year=${encodeURIComponent(String(year))}` : '';
    return request<YearReviewResponse>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/year-review${qs}`,
    );
  },

  // WP-24: Weekly / Monthly Telemetry Digests
  getDigestConfig: () => request<{ config: DigestConfig }>('/api/digests/config'),

  updateDigestConfig: (payload: Partial<DigestConfig>) =>
    request<{ config: DigestConfig }>('/api/digests/config', {
      method: 'PATCH',
      body: payload,
    }),

  sendDigestNow: () =>
    request<{ ok: boolean; digests: TelemetryDigest[]; delivered: string[] }>('/api/digests/send', {
      method: 'POST',
    }),
};
