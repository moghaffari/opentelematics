import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import {
  errorForLog,
  CostGovernor,
  DEFAULT_ALERT_CONFIG,
  DEFAULT_TESLA_PRICING,
  IdentityProviderRegistry,
  VehicleStateMachine,
  buildTotpUri,
  computeEfficiencyMatrix,
  computeSentryCostReport,
  computeTcoReport,
  computeVehicleHealthReport,
  computeYearInReview,
  decryptAesGcm,
  encryptAesGcm,
  evaluateAutoTagRules,
  evaluateMaintenanceReminders,
  fuzzCoordinatesNearGeofences,
  generatePersonalAccessToken,
  generateRecoveryCodes,
  generateTotpSecret,
  groupRoadTrips,
  hashPassword,
  canonicalTimeZone,
  MAX_VEHICLE_NAME_LENGTH,
  normalizeVehicleName,
  hashRecoveryCode,
  hashToken,
  signSessionToken,
  validateOutboundUrl,
  verifyPassword,
  verifyRecoveryCode,
  verifySessionToken,
  verifyTotpCodeWithStep,
  type AlertConfig,
  type AlertRecord,
  type AutoTagRule,
  type BudgetConfig,
  type DigestConfig,
  type DriveTag,
  type Geofence,
  type MaintenanceCategory,
  type MaintenanceRecord,
  type MaintenanceReminder,
  type PersonalAccessToken,
  type PollingProfileId,
  type Vehicle,
  type PrivacyConfig,
  type SessionPayload,
  type ShareLink,
  type Tariff,
  type TouSlot,
  type User,
  type UserRole,
  TelegramSetupError,
  isTelegramBotToken,
  isTelegramChatId,
  listTelegramChats,
} from '@opentelematics/core';
import { SimulatorProvider } from '@opentelematics/provider-simulator';
import {
  DEFAULT_TESLA_SCOPES,
  TESLA_CHARGING_BILLING_SCOPE,
  TESLA_FLEET_PRICING,
  TeslaFleetProvider,
  WELL_KNOWN_PUBLIC_KEY_PATH,
  buildAuthorizeUrl,
  exchangeCodeForTokens,
  generatePkcePair,
  generateTeslaKeyPair,
  registerPartnerAccount,
  requestPartnerToken,
  type TeslaRegion,
  type TeslaScope,
} from '@opentelematics/provider-tesla';
import {
  DEFAULT_VOLVO_SCOPES,
  VolvoConnectedProvider,
  buildVolvoAuthorizeUrl,
  exchangeVolvoCode,
} from '@opentelematics/provider-volvo';
import { HyundaiApiError, HyundaiNoDataError } from '@opentelematics/provider-hyundai';
import { formatChargesCsv, formatDrivesCsv, formatTaxReportCsv } from './csv.js';
import { seedDemoData } from './demo-seed.js';
import { EventHub } from './events.js';
import { OPENAPI_SPEC } from './openapi.js';
import { applyMcpConfigPatch, loadMcpConfig, MCP_CONFIG_SETTING_KEY } from './mcp-config.js';
import { loadTimeZone, TIME_ZONE_SETTING_KEY } from './time-zone.js';
import { DEMO_USER_ID, hasRealOwner, isDisabledDemoUser, releaseDemoOwnerSlot } from './demo-user.js';
import {
  DIGEST_CONFIG_SETTING_KEY,
  loadDigestConfig,
  markDigestSent,
  sendDigest,
} from './digests.js';
import { NTFY_TOPIC_RE, configuredChannels, deliverNotification } from './notifications.js';
import { loadPollSchedule, savePollSchedule } from './poll-schedule.js';
import {
  POLLING_PRESET_IDS,
  buildPollingConfig,
  getVehicleChoice,
  intervalLimits,
  loadPollingSettings,
  parsePollingChoice,
  resolvePollingConfig,
  savePollingSettings,
  setVehicleChoice,
  type PollingChoice,
} from './polling-config.js';
import {
  ALERT_CONFIG_SETTING_KEY,
  BUDGET_CONFIG_SETTING_KEY,
  PRIVACY_CONFIG_SETTING_KEY,
  getOrCreateStateMachine,
  loadAlertConfig,
  loadBudgetConfig,
  loadPrivacyConfig,
  persistTransition,
  pollVehicleOnce,
} from './poller.js';
import {
  CsvLimitError,
  MAX_CSV_BYTES,
  formatDriveGpx,
  parseImportedCharges,
  parseImportedDrives,
} from './portability.js';
import { computeTaxReport } from './tax-report.js';
import {
  MAX_MESSAGE_BYTES,
  SUPPORTED_PROTOCOL_VERSIONS,
  cleanText,
  handleMcpMessage,
  errorBody,
  isToolCall,
  requestId,
  type McpReadPort,
} from '@opentelematics/mcp';
import {
  loadTeslaCredentialPayload,
  loadTeslaProviderFromStorage,
  syncTeslaSuperchargerReceipts,
  syncTeslaVehicles,
  type StoredTeslaCredentialPayload,
} from './tesla-loader.js';
import {
  loadVolvoCredentialPayload,
  loadVolvoProviderFromStorage,
  syncVolvoVehicles,
  type StoredVolvoCredentialPayload,
} from './volvo-loader.js';
import { BmwLimitError, BmwSignInExpiredError } from './bmw-loader.js';
import { registerBmwRoutes, type BmwRouteTools } from './bmw-routes.js';
import { HyundaiKeyRejectedError } from './hyundai-loader.js';
import { registerHyundaiRoutes } from './hyundai-routes.js';
import { passkeySite, registerPasskeyRoutes } from './passkey-routes.js';
import type { AppEnv, AuthUserView, ServerDeps } from './types.js';

const TESLA_PUBLIC_KEY_SETTING = 'tesla.public_key_pem';
const TESLA_PRIVATE_KEY_SETTING = 'tesla.private_key_encrypted';
const TESLA_CONFIG_SETTING = 'tesla.onboarding_config';
const TESLA_OAUTH_STATE_PREFIX = 'tesla.oauth_state.';
const VOLVO_CONFIG_SETTING = 'volvo.onboarding_config';
const VOLVO_OAUTH_STATE_PREFIX = 'volvo.oauth_state.';

const VALID_TAGS: ReadonlySet<string> = new Set(['untagged', 'business', 'private']);
const VALID_ROLES: readonly UserRole[] = ['owner', 'driver', 'viewer'];
const VALID_MAINTENANCE_CATEGORIES: ReadonlySet<string> = new Set([
  'tires',
  'brakes',
  'filter',
  'inspection',
  'insurance',
  'other',
]);

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}
const ALLOWED_RECEIPT_MIMES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);
const MAX_RECEIPT_DATA_BYTES = 2_800_000;
/** Request body caps: small by default, larger only where a receipt or a CSV file travels. */
const MAX_BODY_BYTES = 64 * 1024;
const MAX_CHARGE_PATCH_BODY_BYTES = 4 * 1024 * 1024;
// CSV travels as a JSON string, where escaped quotes can nearly double its size.
const MAX_CSV_IMPORT_BODY_BYTES = 2 * MAX_CSV_BYTES + MAX_BODY_BYTES;
/** Longest valid email address (RFC 5321 path limit). */
const MAX_EMAIL_LENGTH = 254;
const DATA_URI_RECEIPT_RE =
  /^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/;
const TESLA_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PAT_TTL_DAYS = 365;
const PAT_TOUCH_THROTTLE_MS = 60_000;
/** Scopes an `api` token may hold; also what it gets when created without a scope list. */
export const DEFAULT_PAT_SCOPES: readonly string[] = [
  'read:vehicles',
  'read:drives',
  'read:charges',
  'read:health',
  'read:tax',
  'read:alerts',
  'read:stream',
];
const VALID_PAT_SCOPE_SET = new Set(DEFAULT_PAT_SCOPES);
/** Basic scopes an `ai` (MCP-only) token may hold. */
export const AI_BASE_SCOPES: readonly string[] = [
  'read:vehicles',
  'read:drives',
  'read:charges',
  'read:health',
  'read:tax',
];
/** Sharing switches for `ai` tokens. Never granted by default. */
export const AI_SHARING_SCOPES: readonly string[] = [
  'read:location',
  'read:notes',
  'read:receipts',
  'share:times',
];
const AI_SCOPE_SET = new Set([...AI_BASE_SCOPES, ...AI_SHARING_SCOPES]);
const AI_TOKEN_DEFAULT_TTL_DAYS = 90;
const MCP_PATH = '/api/mcp';
/** Longest an event stream stays open before the client must prove its access again. */
const MAX_STREAM_AGE_MS = 3_600_000;
/** MCP calls other than tool calls (listing tools, pings) allowed per AI token per minute. */
const MCP_OTHER_CALLS_PER_MINUTE = 60;
const MAX_NOTES_LENGTH = 4000;
const MAX_SHORT_TEXT_LENGTH = 200;
const MCP_SERVER_VERSION = '0.1.0';
// Valid 100k-iteration PBKDF2-SHA256 dummy hash to equalize login timing for unknown emails ([MED-08])
const DUMMY_PBKDF2_HASH =
  'pbkdf2_sha256$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** Reads a request body as text, or null once it passes `maxBytes` (without reading on). */
async function readBodyWithin(req: Request, maxBytes: number): Promise<string | null> {
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function isPatBlockedPath(path: string): boolean {
  return (
    path.startsWith('/api/auth/') ||
    path === '/api/alerts/config' ||
    path === '/api/budget' ||
    path === '/api/privacy' ||
    path.startsWith('/api/privacy/') ||
    path === '/api/audit-logs' ||
    path === '/api/tokens' ||
    path === '/api/mcp/config' ||
    path === '/api/settings/time-zone' ||
    path.startsWith('/api/tokens/') ||
    path.startsWith('/api/onboarding/') ||
    path === '/api/export/json' ||
    path === '/api/auto-tag-rules' ||
    path.startsWith('/api/auto-tag-rules/') ||
    path.startsWith('/api/digests/') ||
    path.includes('/share-links')
  );
}

function sanitizeDispositionSegment(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'export';
}

function sanitizeReceiptFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? 'receipt';
  return base
    .replace(/[\x00-\x1F\x7F"';\\]/g, '')
    .trim()
    .slice(0, 128) || 'receipt';
}

function verifyReceiptMagicBytes(mime: string, base64Body: string): boolean {
  try {
    // Decode only the first 24 base64 chars (~18 bytes) to inspect magic signature
    const prefix = base64Body.slice(0, 24);
    const padded = prefix + '='.repeat((4 - (prefix.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }

    if (mime === 'image/png') {
      return (
        bytes.length >= 4 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47
      );
    }
    if (mime === 'image/jpeg') {
      return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    }
    if (mime === 'image/webp') {
      return (
        bytes.length >= 12 &&
        bytes[0] === 0x52 && // R
        bytes[1] === 0x49 && // I
        bytes[2] === 0x46 && // F
        bytes[3] === 0x46 && // F
        bytes[8] === 0x57 && // W
        bytes[9] === 0x45 && // E
        bytes[10] === 0x42 && // B
        bytes[11] === 0x50 // P
      );
    }
    if (mime === 'application/pdf') {
      return (
        bytes.length >= 5 &&
        bytes[0] === 0x25 && // %
        bytes[1] === 0x50 && // P
        bytes[2] === 0x44 && // D
        bytes[3] === 0x46 && // F
        bytes[4] === 0x2d // -
      );
    }
    return false;
  } catch {
    return false;
  }
}

const tooLong = (text: string | null, max: number): boolean => text !== null && text.length > max;

function hostOf(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

function textTooLong(c: Context<AppEnv>, field: string, max: number): Response {
  return c.json({ error: 'TEXT_TOO_LONG', message: `${field} must be at most ${max} characters` }, 400);
}

function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const k = part.slice(0, eqIdx).trim();
    if (k === name) {
      try {
        return decodeURIComponent(part.slice(eqIdx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}


function toUserView(user: User): AuthUserView {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    authProvider: user.authProvider,
    mfaEnabled: user.mfaEnabled,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function createDemoUserView(now: number): AuthUserView {
  return {
    id: DEMO_USER_ID,
    email: 'demo@opentelematics.local',
    displayName: 'Demo Owner',
    role: 'owner',
    authProvider: 'demo',
    mfaEnabled: true,
    createdAt: now,
    updatedAt: now,
  };
}

function extractBearerToken(c: Context<AppEnv>): string | null {
  const authHeader = c.req.header('Authorization') ?? c.req.header('authorization');
  return /^bearer\s+(\S+)\s*$/i.exec(authHeader ?? '')?.[1] ?? null;
}

function getClientIp(
  c: Context<AppEnv>,
  runtime: string,
  trustProxy: boolean,
): string {
  // [HIGH-06] Trust CF-Connecting-IP ONLY on Cloudflare Workers; trust XFF on Node only when opted in.
  // X-Real-IP is ignored: proxies often pass a client's own value through
  if (runtime === 'cloudflare') {
    const cfIp = c.req.header('CF-Connecting-IP') ?? c.req.header('cf-connecting-ip');
    if (cfIp) return cfIp.trim();
  }
  if (trustProxy) {
    const xff = c.req.header('X-Forwarded-For') ?? c.req.header('x-forwarded-for');
    if (xff) {
      // Only the right-most hop is written by our own proxy; earlier hops are client-controlled
      const nearest = xff.split(',').at(-1)?.trim();
      if (nearest) return nearest;
    }
  }
  // @hono/node-server exposes the raw request, so direct clients are limited individually
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress ?? 'local';
}

function parseTimestampParam(raw: string | undefined): number | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : undefined;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parsePositiveInt(
  raw: string | undefined,
  fallback?: number,
  max = 500,
): number | undefined {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) return fallback;
  return Math.min(n, max);
}

function isPublicApiRoute(method: string, path: string): boolean {
  if (method === 'GET' && path === '/api/health') return true;
  if (method === 'GET' && path === '/api/auth/providers') return true;
  if (method === 'POST' && path === '/api/auth/setup') return true;
  if (method === 'POST' && path === '/api/auth/login') return true;
  if (method === 'POST' && path === '/api/auth/demo-login') return true;
  if (method === 'POST' && /^\/api\/auth\/passkeys\/login\/(options|verify)$/.test(path)) return true;
  if (method === 'GET' && /^\/api\/auth\/oauth\/[^/]+\/(start|callback)$/.test(path)) return true;
  if (method === 'GET' && /^\/api\/share\/[^/]+$/.test(path)) return true;
  return false;
}

function isPreMfaAuthRoute(method: string, path: string): boolean {
  if (method === 'GET' && path === '/api/auth/me') return true;
  if (method === 'POST' && path === '/api/auth/logout') return true;
  if (method === 'POST' && path === '/api/auth/mfa/enroll') return true;
  if (method === 'POST' && path === '/api/auth/mfa/verify') return true;
  return false;
}

/**
 * Authorization middleware factory — clean hook where full v2 RBAC policies
 * can be plugged in later without changing route signatures.
 */
export function requireAuthorized(
  allowedRoles: readonly UserRole[] = VALID_ROLES,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const role = c.get('userRole');
    if (!role || !allowedRoles.includes(role)) {
      return c.json(
        {
          error: 'FORBIDDEN',
          message: `Insufficient role permissions. Required one of: ${allowedRoles.join(', ')}`,
        },
        403,
      );
    }
    await next();
  };
}

/**
 * [HIGH-09] Enforces fine-grained read scopes on Personal Access Tokens.
 * Passes through for full MFA-verified session tokens and realtime tickets.
 */
export function requirePatScope(scope: string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (c.get('authType') !== 'pat') {
      await next();
      return;
    }
    const scopes = c.get('patScopes') ?? [];
    if (!scopes.includes(scope)) {
      return c.json(
        {
          error: 'INSUFFICIENT_SCOPE',
          message: `Personal access token is missing required scope "${scope}"`,
        },
        403,
      );
    }
    await next();
  };
}

/** The origin of PUBLIC_BASE_URL. A missing scheme means https, the only one that works in public. */
export function normalizePublicOrigin(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  try {
    return new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`).origin;
  } catch {
    console.warn('[opentelematics] PUBLIC_BASE_URL is not a valid address and is ignored');
    return undefined;
  }
}

export function createApp(deps: ServerDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const demoMode = Boolean(deps.demoMode);
  const runtime = deps.runtime ?? 'node';
  const trustProxy = Boolean(deps.trustProxy);
  const allowedOAuthEmails = new Set(
    (deps.allowedOAuthEmails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean),
  );
  const publicOrigin = normalizePublicOrigin(deps.publicOrigin);
  const nowFn = deps.now ?? (() => Date.now());
  const fetchImpl: typeof fetch = deps.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const costGovernor = deps.costGovernor ?? new CostGovernor();
  const identityProviders = deps.identityProviders ?? new IdentityProviderRegistry();
  const stateMachines = deps.stateMachines ?? new Map<string, VehicleStateMachine>();
  const eventHub = deps.eventHub ?? new EventHub();
  const mfaIssuer = deps.mfaIssuer ?? 'OpenTelematics';

  const resolvedDeps: ServerDeps = {
    ...deps,
    costGovernor,
    identityProviders,
    stateMachines,
    eventHub,
    fetchImpl,
    now: nowFn,
  };

  // The framework's own handler would log provider errors with the VIN in them
  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    console.error('[opentelematics] Request failed:', errorForLog(err));
    return c.json({ error: 'INTERNAL_ERROR', message: 'Internal server error' }, 500);
  });

  // Security headers on all responses ([MED-01])
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.tile.openstreetmap.org; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (c.req.path.startsWith('/api/') && c.req.path !== '/api/events/stream') {
      c.header('Cache-Control', 'no-store');
    }
  });

  // [CRIT-03] Persistent D1/SQLite rate limiter for auth login, setup & MFA verify
  const rateLimitMax = Math.max(1, deps.authRateLimit?.maxAttempts ?? 10);
  const rateLimitWindowMs = Math.max(1000, deps.authRateLimit?.windowMs ?? 5 * 60 * 1000);

  const authRateLimiter: MiddlewareHandler<AppEnv> = async (c, next) => {
    const now = nowFn();
    const key = `${c.req.path}:${getClientIp(c, runtime, trustProxy)}`;
    const result = await deps.storage.consumeRateLimit(key, rateLimitMax, rateLimitWindowMs, now);

    if (!result.allowed) {
      c.header('Retry-After', String(result.retryAfterSec));
      return c.json(
        {
          error: 'RATE_LIMITED',
          message: 'Too many authentication attempts. Please try again later.',
          retryAfterSec: result.retryAfterSec,
        },
        429,
      );
    }

    await next();
  };

  // Cap every API body before a handler buffers it, signed in or not.
  const tooLarge = (c: Context<AppEnv>) =>
    c.json({ error: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' }, 413);
  const limitFor = (method: string, path: string): number => {
    if (method === 'PATCH' && /^\/api\/charges\/[^/]+$/.test(path)) return MAX_CHARGE_PATCH_BODY_BYTES;
    if (method === 'POST' && path === '/api/import/csv') return MAX_CSV_IMPORT_BODY_BYTES;
    return MAX_BODY_BYTES;
  };
  const limiters = new Map<number, MiddlewareHandler<AppEnv>>();
  app.use('/api/*', (c, next) => {
    // MCP reads its own body within MAX_MESSAGE_BYTES and answers in JSON-RPC.
    if (c.req.path === MCP_PATH) return next();
    const maxSize = limitFor(c.req.method, c.req.path);
    let limiter = limiters.get(maxSize);
    if (!limiter) {
      limiter = bodyLimit({ maxSize, onError: tooLarge }) as MiddlewareHandler<AppEnv>;
      limiters.set(maxSize, limiter);
    }
    return limiter(c, next);
  });

  app.use('/api/auth/login', authRateLimiter);
  app.use('/api/auth/setup', authRateLimiter);
  app.use('/api/auth/mfa/verify', authRateLimiter);
  app.use('/api/auth/passkeys/login/*', authRateLimiter);

  async function recordAudit(
    c: Context<AppEnv>,
    action: string,
    resource: string,
    detail?: string | null,
    overrideUser?: { id?: string | null; email?: string | null },
  ): Promise<void> {
    await deps.storage.insertAuditLog({
      id: crypto.randomUUID(),
      userId: overrideUser?.id ?? c.get('userId') ?? null,
      userEmail: overrideUser?.email ?? c.get('userEmail') ?? null,
      action,
      resource,
      detail: detail ?? null,
      ip: getClientIp(c, runtime, trustProxy),
      createdAt: nowFn(),
    });
  }

  function getSimulator(): SimulatorProvider | null {
    if (deps.simulator) return deps.simulator;
    const provider = deps.providers.get('simulator');
    return provider instanceof SimulatorProvider ? provider : null;
  }

  let demoSeedPromise: Promise<void> | null = null;
  async function ensureDemoSeeded(): Promise<void> {
    if (!demoMode) return;
    const sim = getSimulator();
    if (!sim) return;
    if (!demoSeedPromise) {
      demoSeedPromise = seedDemoData(deps.storage, sim, nowFn()).catch((err) => {
        demoSeedPromise = null;
        throw err;
      });
    }
    await demoSeedPromise;
  }

  // ---------------------------------------------------------------------------
  // Public Well-Known Tesla Virtual Key Endpoint
  // ---------------------------------------------------------------------------

  app.get(WELL_KNOWN_PUBLIC_KEY_PATH, async (c) => {
    const setting = await deps.storage.getSetting(TESLA_PUBLIC_KEY_SETTING);
    if (!setting) {
      return c.text('Tesla public key not configured', 404);
    }
    let pem = setting.valueJson;
    try {
      const parsed = JSON.parse(setting.valueJson) as unknown;
      if (typeof parsed === 'string') {
        pem = parsed;
      }
    } catch {
      // raw PEM stored directly
    }
    return new Response(pem, {
      status: 200,
      headers: {
        'Content-Type': 'application/x-pem-file',
        'Cache-Control': 'public, max-age=300',
      },
    });
  });

  // ---------------------------------------------------------------------------
  // Default-Deny Authentication + Mandatory MFA + Authorization Gate on /api/*
  // ---------------------------------------------------------------------------

  // Tells MCP clients to ask for a token instead of trying an OAuth sign-in
  app.use(MCP_PATH, async (c, next) => {
    await next();
    if (c.res.status === 401) c.header('WWW-Authenticate', 'Bearer');
  });

  app.use('/api/*', async (c, next) => {
    const method = c.req.method;
    const path = c.req.path;

    if (isPublicApiRoute(method, path)) {
      await next();
      return;
    }

    const token = extractBearerToken(c);

    // [MED-02] Support single-use 30-second realtime ticket on GET /api/events/stream?ticket=...
    if (!token && method === 'GET' && path === '/api/events/stream') {
      const ticket = c.req.query('ticket')?.trim();
      if (!ticket) {
        return c.json(
          { error: 'UNAUTHORIZED', message: 'Authentication required' },
          401,
        );
      }
      const now = nowFn();
      const ticketClaims = await verifySessionToken<SessionPayload & { purpose?: string }>(
        ticket,
        deps.sessionSecret,
        now,
      );
      if (
        !ticketClaims ||
        typeof ticketClaims.sub !== 'string' ||
        ticketClaims.purpose !== 'realtime_ticket' ||
        !ticketClaims.mfaVerified ||
        isDisabledDemoUser(demoMode, ticketClaims.sub)
      ) {
        return c.json(
          { error: 'UNAUTHORIZED', message: 'Invalid or expired realtime ticket' },
          401,
        );
      }
      if (ticketClaims.jti && (await deps.storage.isSessionJtiRevoked(ticketClaims.jti, now))) {
        return c.json(
          { error: 'TOKEN_REVOKED', message: 'Realtime ticket has already been used' },
          401,
        );
      }
      // Consume ticket immediately so it is strictly single-use
      if (ticketClaims.jti && ticketClaims.exp) {
        await deps.storage.revokeSessionJti(ticketClaims.jti, ticketClaims.exp * 1000, now);
      }
      const ticketRole = (
        ticketClaims.role === 'owner' ||
        ticketClaims.role === 'driver' ||
        ticketClaims.role === 'viewer'
          ? ticketClaims.role
          : 'viewer'
      ) as UserRole;
      c.set('userId', ticketClaims.sub);
      c.set('userEmail', undefined);
      c.set('userRole', ticketRole);
      c.set('mfaVerified', true);
      c.set('authType', 'ticket');
      await next();
      return;
    }

    if (!token) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }

    // Personal Access Token (ot_pat_*) authentication — strictly READ-ONLY ([HIGH-09])
    if (token.startsWith('ot_pat_')) {
      const now = nowFn();
      const tokenHash = await hashToken(token);
      const pat = await deps.storage.getApiTokenByHash(tokenHash);
      if (
        !pat ||
        pat.revokedAt !== null ||
        (pat.expiresAt !== null && pat.expiresAt <= now) ||
        isDisabledDemoUser(demoMode, pat.userId)
      ) {
        return c.json(
          { error: 'UNAUTHORIZED', message: 'Invalid, revoked, or expired personal access token' },
          401,
        );
      }

      // AI tokens work only on the MCP endpoint; API tokens never do. This keeps an AI
      // token's sharing switches from being bypassed through the REST API.
      const patKind = pat.kind === 'ai' ? 'ai' : 'api';
      const isMcpPath = path === MCP_PATH;
      if (patKind === 'ai' ? !isMcpPath : isMcpPath) {
        return c.json(
          {
            error: 'PAT_WRONG_KIND',
            message:
              patKind === 'ai'
                ? 'AI assistant tokens can only be used on the MCP endpoint'
                : 'API tokens cannot be used on the MCP endpoint; create an AI assistant token',
          },
          403,
        );
      }

      const isRealtimeTicketMint = method === 'POST' && path === '/api/realtime/ticket';
      // The MCP route answers every method itself (405 for anything but POST).
      const isMcpCall = patKind === 'ai' && isMcpPath;
      if (
        method !== 'GET' &&
        method !== 'HEAD' &&
        method !== 'OPTIONS' &&
        !isRealtimeTicketMint &&
        !isMcpCall
      ) {
        return c.json(
          {
            error: 'PAT_READ_ONLY',
            message: 'Personal access tokens are strictly read-only (GET requests only)',
          },
          403,
        );
      }

      if (isPatBlockedPath(path)) {
        return c.json(
          {
            error: 'FORBIDDEN',
            message: 'Personal access tokens cannot access this sensitive endpoint',
          },
          403,
        );
      }

      // Throttle touchApiToken writes to at most once per 60s ([MED-04])
      if (pat.lastUsedAt == null || now - pat.lastUsedAt >= PAT_TOUCH_THROTTLE_MS) {
        await deps.storage.touchApiToken(pat.id, now);
      }

      c.set('userId', pat.userId);
      c.set('userEmail', undefined);
      c.set('userRole', 'viewer');
      c.set('mfaVerified', true);
      c.set('isPat', true);
      c.set('authType', 'pat');
      c.set('patScopes', pat.scopes);
      c.set('patId', pat.id);
      c.set('patName', pat.name);
      c.set('patKind', patKind);

      await next();
      return;
    }

    const now = nowFn();
    const claims = await verifySessionToken<SessionPayload & { purpose?: string }>(
      token,
      deps.sessionSecret,
      now,
    );
    if (
      !claims ||
      typeof claims.sub !== 'string' ||
      claims.purpose === 'realtime_ticket' ||
      isDisabledDemoUser(demoMode, claims.sub)
    ) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Invalid or expired session token' },
        401,
      );
    }

    // [HIGH-10] Check server-side JWT revocation list
    if (
      claims.jti &&
      (await deps.storage.isSessionJtiRevoked(claims.jti, now, {
        userId: claims.sub,
        issuedAtSec: claims.iat,
      }))
    ) {
      return c.json(
        { error: 'TOKEN_REVOKED', message: 'Session token has been revoked' },
        401,
      );
    }

    const role = (
      claims.role === 'owner' || claims.role === 'driver' || claims.role === 'viewer'
        ? claims.role
        : 'viewer'
    ) as UserRole;

    c.set('userId', claims.sub);
    c.set('userEmail', typeof claims.email === 'string' ? claims.email : undefined);
    c.set('userRole', role);
    c.set('mfaVerified', Boolean(claims.mfaVerified));
    c.set('tokenJti', claims.jti);
    c.set('tokenExp', claims.exp);
    c.set('authType', 'session');

    if (isPreMfaAuthRoute(method, path)) {
      await next();
      return;
    }

    // Mandatory MFA check for ALL non-auth API routes
    if (!claims.mfaVerified) {
      return c.json(
        {
          error: 'MFA_REQUIRED',
          message: 'Multi-factor authentication verification is required to access this endpoint',
        },
        403,
      );
    }

    // Default authorization check (owner required for mutations & onboarding, except realtime ticket mint)
    const isMutation =
      method !== 'GET' &&
      method !== 'HEAD' &&
      method !== 'OPTIONS' &&
      !(method === 'POST' && path === '/api/realtime/ticket');
    const isOnboarding = path.startsWith('/api/onboarding/');
    // Everyone manages their own passkeys; the routes only ever touch the signed-in user's
    const isOwnPasskeys = path.startsWith('/api/auth/passkeys');
    if ((isMutation || isOnboarding) && !isOwnPasskeys && role !== 'owner') {
      return c.json(
        { error: 'FORBIDDEN', message: 'Owner authorization required' },
        403,
      );
    }

    await next();
  });

  // ---------------------------------------------------------------------------
  // Health Check
  // ---------------------------------------------------------------------------

  app.get('/api/health', (c) => {
    return c.json({
      ok: true,
      runtime,
      demoMode,
      readOnly: true,
    });
  });

  // ---------------------------------------------------------------------------
  // Auth & Mandatory MFA Endpoints
  // ---------------------------------------------------------------------------

  app.get('/api/auth/providers', async (c) => {
    const hasOwner = await hasRealOwner(deps);
    return c.json({
      localEnabled: true,
      oauthProviders: identityProviders.listPublicMetadata(),
      demoMode,
      hasOwner,
      setupTokenRequired: !hasOwner && Boolean(deps.setupToken),
      passkeyHost: passkeySite(c, publicOrigin, demoMode)?.rpId ?? null,
    });
  });

  app.post('/api/auth/demo-login', async (c) => {
    if (!demoMode) {
      return c.json({ error: 'DEMO_MODE_DISABLED', message: 'Demo mode is not enabled' }, 403);
    }

    await ensureDemoSeeded();
    const now = nowFn();
    const demoUser = createDemoUserView(now);

    // Ensure demo-owner exists in users table so FK-backed features (e.g. PATs) work in Demo Mode
    const existingDemoUser = await deps.storage.getUserById(demoUser.id);
    if (!existingDemoUser) {
      await deps.storage.upsertUser({
        id: demoUser.id,
        email: demoUser.email,
        displayName: demoUser.displayName,
        role: 'owner',
        passwordHash: null,
        authProvider: 'demo',
        authSubject: DEMO_USER_ID,
        mfaEnabled: true,
        mfaSecretEncrypted: null,
        mfaRecoveryHashesJson: null,
        createdAt: now,
        updatedAt: now,
      });
    }

    const token = await signSessionToken<SessionPayload>(
      {
        sub: demoUser.id,
        email: demoUser.email,
        role: 'owner',
        authProvider: 'demo',
        mfaVerified: true,
      },
      deps.sessionSecret,
      86_400,
      now,
    );

    await recordAudit(c, 'auth.demo_login', 'session', 'Demo mode login', {
      id: demoUser.id,
      email: demoUser.email,
    });

    return c.json({
      token,
      user: demoUser,
      mfaVerified: true,
      demoMode: true,
    });
  });

  app.post('/api/auth/setup', async (c) => {
    if (await hasRealOwner(deps)) {
      return c.json(
        { error: 'OWNER_EXISTS', message: 'An owner account has already been configured' },
        409,
      );
    }

    const body = (await c.req.json().catch(() => null)) as {
      email?: string;
      password?: string;
      displayName?: string;
      setupToken?: string;
    } | null;

    if (deps.setupToken) {
      const supplied = typeof body?.setupToken === 'string' ? body.setupToken.trim() : '';
      // Comparing hashes keeps the check independent of how many characters match
      if ((await hashToken(supplied)) !== (await hashToken(deps.setupToken))) {
        return c.json(
          { error: 'INVALID_SETUP_TOKEN', message: 'A valid setup token is required' },
          403,
        );
      }
    }

    const email = body?.email?.trim().toLowerCase();
    const password = body?.password;
    const displayName = body?.displayName?.trim() || email?.split('@')[0] || 'Owner';

    if (!email || !email.includes('@')) {
      return c.json({ error: 'INVALID_EMAIL', message: 'Valid email is required' }, 400);
    }
    if (!password || password.length < 8 || password.length > 128) {
      return c.json(
        { error: 'WEAK_PASSWORD', message: 'Password must be between 8 and 128 characters' },
        400,
      );
    }

    const now = nowFn();
    const passwordHash = await hashPassword(password);
    const user: User = {
      id: crypto.randomUUID(),
      email,
      displayName,
      role: 'owner',
      passwordHash,
      authProvider: 'local',
      authSubject: null,
      mfaEnabled: false,
      mfaSecretEncrypted: null,
      mfaRecoveryHashesJson: null,
      createdAt: now,
      updatedAt: now,
    };

    await releaseDemoOwnerSlot(deps, now);
    try {
      await deps.storage.createUser(user);
    } catch (err) {
      // A concurrent setup won the single-owner unique index
      if (await hasRealOwner(deps)) {
        return c.json(
          { error: 'OWNER_EXISTS', message: 'An owner account has already been configured' },
          409,
        );
      }
      throw err;
    }
    await recordAudit(c, 'auth.setup', `user:${user.id}`, `Owner created (${user.email})`, {
      id: user.id,
      email: user.email,
    });

    const token = await signSessionToken<SessionPayload>(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        authProvider: user.authProvider,
        mfaVerified: false,
      },
      deps.sessionSecret,
      900, // 15-min pre-MFA window
      now,
    );

    return c.json(
      {
        token,
        user: toUserView(user),
        requiresMfaSetup: true,
        requiresMfaVerify: false,
      },
      201,
    );
  });

  app.post('/api/auth/login', async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      email?: string;
      password?: string;
    } | null;

    const email = body?.email?.trim().toLowerCase();
    const password = body?.password;
    if (!email || email.length > MAX_EMAIL_LENGTH || !password || password.length > 256) {
      return c.json({ error: 'INVALID_CREDENTIALS', message: 'Email and password are required' }, 400);
    }

    // Dual-key rate limit on normalized email in addition to IP ([CRIT-03])
    const emailRl = await deps.storage.consumeRateLimit(
      `login-email:${email}`,
      rateLimitMax,
      rateLimitWindowMs,
      nowFn(),
    );
    if (!emailRl.allowed) {
      c.header('Retry-After', String(emailRl.retryAfterSec));
      return c.json(
        {
          error: 'RATE_LIMITED',
          message: 'Too many authentication attempts. Please try again later.',
          retryAfterSec: emailRl.retryAfterSec,
        },
        429,
      );
    }

    const user = await deps.storage.getUserByEmail(email);
    if (!user || !user.passwordHash) {
      // [MED-08] Equalize timing with a dummy PBKDF2 verification to prevent email enumeration
      await verifyPassword(password, DUMMY_PBKDF2_HASH);
      return c.json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password' }, 401);
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      return c.json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password' }, 401);
    }

    const now = nowFn();
    await recordAudit(c, 'auth.login', `user:${user.id}`, 'Password verified (pre-MFA)', {
      id: user.id,
      email: user.email,
    });
    const token = await signSessionToken<SessionPayload>(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        authProvider: user.authProvider,
        mfaVerified: false,
      },
      deps.sessionSecret,
      900,
      now,
    );

    return c.json({
      token,
      user: toUserView(user),
      requiresMfaSetup: !user.mfaEnabled,
      requiresMfaVerify: user.mfaEnabled,
    });
  });

  app.get('/api/auth/oauth/:providerId/start', async (c) => {
    const providerId = c.req.param('providerId');
    const provider = identityProviders.get(providerId);
    if (!provider) {
      return c.json({ error: 'UNKNOWN_PROVIDER', message: `OAuth provider "${providerId}" is not configured` }, 404);
    }

    const reqUrl = new URL(c.req.url);
    const origin = publicOrigin ?? reqUrl.origin;
    const redirectUri = `${origin}/api/auth/oauth/${encodeURIComponent(providerId)}/callback`;
    const now = nowFn();
    const nonce = crypto.randomUUID();
    const { codeVerifier, codeChallenge } = await generatePkcePair();

    // Sign a short-lived CSRF state token bound to an HttpOnly cookie ([HIGH-07])
    const state = await signSessionToken(
      {
        purpose: 'oauth_state',
        providerId,
        nonce,
      },
      deps.sessionSecret,
      600,
      now,
    );

    const isHttps = origin.startsWith('https://');
    c.header(
      'Set-Cookie',
      `ot_oauth_state=${encodeURIComponent(`${nonce}.${codeVerifier}`)}; HttpOnly; SameSite=Lax; Path=/api/auth/oauth; Max-Age=600${isHttps ? '; Secure' : ''}`,
    );

    const authorizeUrl = provider.buildAuthorizeUrl(state, redirectUri, { codeChallenge });
    return c.redirect(authorizeUrl, 302);
  });

  app.get('/api/auth/oauth/:providerId/callback', async (c) => {
    const providerId = c.req.param('providerId');
    const provider = identityProviders.get(providerId);
    if (!provider) {
      return c.json({ error: 'UNKNOWN_PROVIDER', message: `OAuth provider "${providerId}" is not configured` }, 404);
    }

    const code = c.req.query('code');
    const state = c.req.query('state');
    if (!code || !state) {
      return c.json({ error: 'INVALID_OAUTH_CALLBACK', message: 'Missing code or state' }, 400);
    }

    const reqUrl = new URL(c.req.url);
    const origin = publicOrigin ?? reqUrl.origin;
    const isHttps = origin.startsWith('https://');
    const clearCookie = `ot_oauth_state=; HttpOnly; SameSite=Lax; Path=/api/auth/oauth; Max-Age=0${isHttps ? '; Secure' : ''}`;
    c.header('Set-Cookie', clearCookie);

    const now = nowFn();
    const stateClaims = await verifySessionToken<{
      purpose?: string;
      providerId?: string;
      nonce?: string;
    }>(state, deps.sessionSecret, now);
    const [cookieNonce, codeVerifier] = (
      parseCookieValue(c.req.header('Cookie') ?? c.req.header('cookie'), 'ot_oauth_state') ?? ''
    ).split('.');

    if (
      !stateClaims ||
      stateClaims.purpose !== 'oauth_state' ||
      stateClaims.providerId !== providerId ||
      !stateClaims.nonce ||
      !cookieNonce ||
      !codeVerifier ||
      cookieNonce !== stateClaims.nonce
    ) {
      return c.json({ error: 'INVALID_STATE', message: 'Invalid or expired OAuth state' }, 400);
    }

    const redirectUri = `${origin}/api/auth/oauth/${encodeURIComponent(providerId)}/callback`;
    const identity = await provider.exchangeCode(code, redirectUri, { codeVerifier });
    // Fail closed: the email decides who may register, so only a provider-verified one counts.
    if (identity.emailVerified !== true) {
      return c.json({ error: 'EMAIL_NOT_VERIFIED', message: 'The sign-in provider has not verified this email' }, 403);
    }

    // [HIGH-08] Disable silent cross-provider email linking: match strictly on (providerId, subject)
    let user = await deps.storage.getUserByProviderSubject(identity.providerId, identity.subject);

    if (!user) {
      // [CRIT-02] Disable open public OAuth self-registration unless email is explicitly allowlisted
      const normalizedEmail = identity.email.toLowerCase();
      if (!allowedOAuthEmails.has(normalizedEmail)) {
        return c.json(
          {
            error: 'REGISTRATION_DISABLED',
            message: 'OAuth self-registration is disabled for this account',
          },
          403,
        );
      }

      const hasOwner = await hasRealOwner(deps);
      user = {
        id: crypto.randomUUID(),
        email: normalizedEmail,
        displayName: identity.name ?? normalizedEmail.split('@')[0] ?? 'User',
        role: hasOwner ? 'viewer' : 'owner',
        passwordHash: null,
        authProvider: identity.providerId,
        authSubject: identity.subject,
        mfaEnabled: false,
        mfaSecretEncrypted: null,
        mfaRecoveryHashesJson: null,
        createdAt: now,
        updatedAt: now,
      };
      if (!hasOwner) await releaseDemoOwnerSlot(deps, now);
      await deps.storage.createUser(user);
    }

    const token = await signSessionToken<SessionPayload>(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        authProvider: user.authProvider,
        mfaVerified: false,
      },
      deps.sessionSecret,
      900,
      now,
    );

    await recordAudit(c, 'auth.oauth_login', `user:${user.id}`, `OAuth login via ${providerId}`, {
      id: user.id,
      email: user.email,
    });

    const hashParams = new URLSearchParams({
      token,
      requiresMfaSetup: String(!user.mfaEnabled),
      requiresMfaVerify: String(user.mfaEnabled),
    });
    return c.redirect(`/#auth-callback?${hashParams.toString()}`, 302);
  });

  /** Limits code guesses per user, in addition to per IP ([CRIT-03]). Returns the 429, if any. */
  async function limitMfaAttempts(c: Context<AppEnv>, userId: string): Promise<Response | null> {
    const limit = await deps.storage.consumeRateLimit(
      `mfa-user:${userId}`,
      rateLimitMax,
      rateLimitWindowMs,
      nowFn(),
    );
    if (limit.allowed) return null;
    c.header('Retry-After', String(limit.retryAfterSec));
    return c.json(
      {
        error: 'RATE_LIMITED',
        message: 'Too many verification attempts. Please try again later.',
        retryAfterSec: limit.retryAfterSec,
      },
      429,
    );
  }

  /** Checks a code from the user's current device or a recovery code, and uses it up. */
  async function checkCurrentMfaCode(
    user: User,
    code: string,
    now: number,
  ): Promise<'ok' | 'invalid' | 'replayed'> {
    if (!code || !user.mfaSecretEncrypted) return 'invalid';
    const secret = await decryptAesGcm(user.mfaSecretEncrypted, deps.encryptionKey);
    const totp = await verifyTotpCodeWithStep(secret, code, { timestampMs: now });
    if (totp.valid && totp.matchedStep !== null) {
      // [HIGH-10] Reject replayed TOTP codes within the same 30-second step
      return (await deps.storage.recordTotpStepIfNewer(user.id, totp.matchedStep, now))
        ? 'ok'
        : 'replayed';
    }
    if (!user.mfaRecoveryHashesJson) return 'invalid';
    let hashes: string[];
    try {
      hashes = JSON.parse(user.mfaRecoveryHashesJson) as string[];
    } catch {
      return 'invalid';
    }
    const recovery = await verifyRecoveryCode(code, hashes);
    if (!recovery.valid) return 'invalid';
    await deps.storage.updateUserMfa(user.id, {
      mfaEnabled: true,
      mfaSecretEncrypted: user.mfaSecretEncrypted,
      mfaRecoveryHashesJson: JSON.stringify(hashes.filter((_, idx) => idx !== recovery.matchedIndex)),
      updatedAt: now,
    });
    return 'ok';
  }

  app.post('/api/auth/mfa/enroll', async (c) => {
    const userId = c.get('userId')!;
    const user = await deps.storage.getUserById(userId);
    if (!user) {
      return c.json({ error: 'USER_NOT_FOUND', message: 'User not found' }, 404);
    }

    // CRIT-01: Prevent pre-MFA tokens from overwriting an already-enrolled TOTP secret
    if (user.mfaEnabled && !c.get('mfaVerified')) {
      return c.json(
        { error: 'MFA_ALREADY_ENROLLED', message: 'Verify existing MFA before re-enrolling' },
        403,
      );
    }

    const now = nowFn();
    if (user.mfaEnabled) {
      const limited = await limitMfaAttempts(c, userId);
      if (limited) return limited;
      const body = (await c.req.json().catch(() => null)) as { code?: unknown } | null;
      const code = typeof body?.code === 'string' ? body.code.trim() : '';
      const check = await checkCurrentMfaCode(user, code, now);
      if (check !== 'ok') {
        return c.json(
          {
            error: check === 'replayed' ? 'TOTP_REPLAYED' : 'INVALID_MFA_CODE',
            message: 'Replacing the MFA device needs a new code from the current one, or a recovery code',
          },
          401,
        );
      }
    }

    const secret = generateTotpSecret();
    const encryptedSecret = await encryptAesGcm(secret, deps.encryptionKey);
    const recoveryCodes = generateRecoveryCodes(8);
    const recoveryHashes = await Promise.all(recoveryCodes.map((code) => hashRecoveryCode(code)));

    // The current device keeps working until a code from the new one confirms it
    await deps.storage.setPendingMfa(
      user.id,
      { secretEncrypted: encryptedSecret, recoveryHashesJson: JSON.stringify(recoveryHashes) },
      now,
    );
    await recordAudit(c, 'auth.mfa_enroll', `user:${user.id}`, 'TOTP MFA enrollment initiated');

    const otpauthUri = buildTotpUri({
      secret,
      accountName: user.email,
      issuer: mfaIssuer,
    });

    return c.json({
      secret,
      otpauthUri,
      recoveryCodes,
    });
  });

  app.post('/api/auth/mfa/verify', async (c) => {
    const userId = c.get('userId')!;
    const limited = await limitMfaAttempts(c, userId);
    if (limited) return limited;

    const user = await deps.storage.getUserById(userId);
    if (!user) {
      return c.json({ error: 'USER_NOT_FOUND', message: 'User not found' }, 404);
    }

    // Before MFA is on, any session may confirm the new device; later only a verified one may
    const pending =
      !user.mfaEnabled || c.get('mfaVerified') ? (user.mfaPendingSecretEncrypted ?? null) : null;
    if (!user.mfaSecretEncrypted && !pending) {
      return c.json(
        { error: 'MFA_NOT_ENROLLED', message: 'Enroll MFA first via /api/auth/mfa/enroll' },
        400,
      );
    }

    const body = (await c.req.json().catch(() => null)) as { code?: unknown } | null;
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    if (!code) {
      return c.json({ error: 'INVALID_CODE', message: 'Verification code is required' }, 400);
    }

    const now = nowFn();
    let confirmed = false;
    if (pending) {
      const secret = await decryptAesGcm(pending, deps.encryptionKey);
      const totp = await verifyTotpCodeWithStep(secret, code, { timestampMs: now });
      if (totp.valid && totp.matchedStep !== null) {
        confirmed = await deps.storage.confirmPendingMfa(user.id, pending, {
          signOutOthers: user.mfaEnabled,
          now,
        });
        // Uses up this code, so it cannot also sign someone in
        if (confirmed) await deps.storage.recordTotpStepIfNewer(user.id, totp.matchedStep, now);
      }
    }
    if (!confirmed) {
      const check = await checkCurrentMfaCode(user, code, now);
      if (check === 'replayed') {
        return c.json(
          {
            error: 'TOTP_REPLAYED',
            message: 'TOTP code already used; please wait for the next 30-second code',
          },
          401,
        );
      }
      if (check === 'invalid') {
        return c.json({ error: 'INVALID_MFA_CODE', message: 'Invalid TOTP or recovery code' }, 401);
      }
    }

    // Revoke the consumed pre-MFA token jti so it cannot be replayed ([HIGH-10])
    const preJti = c.get('tokenJti');
    const preExp = c.get('tokenExp');
    if (preJti && preExp) {
      await deps.storage.revokeSessionJti(preJti, preExp * 1000, now);
    }

    const updatedUser: User = { ...user, mfaEnabled: true, updatedAt: now };

    const upgradedToken = await signSessionToken<SessionPayload>(
      {
        sub: updatedUser.id,
        email: updatedUser.email,
        role: updatedUser.role,
        authProvider: updatedUser.authProvider,
        mfaVerified: true,
      },
      deps.sessionSecret,
      86_400,
      now,
    );

    await recordAudit(c, 'auth.mfa_verify', `user:${updatedUser.id}`, 'TOTP MFA verified');

    return c.json({
      token: upgradedToken,
      user: toUserView(updatedUser),
      mfaVerified: true,
    });
  });

  registerPasskeyRoutes(app, deps, {
    siteFor: (c) => passkeySite(c, publicOrigin, demoMode),
    limitMfaAttempts,
    checkCurrentMfaCode,
    recordAudit,
    toUserView,
    nowFn,
  });

  app.get('/api/auth/me', async (c) => {
    const userId = c.get('userId')!;
    const mfaVerified = Boolean(c.get('mfaVerified'));

    if (demoMode && userId === DEMO_USER_ID) {
      return c.json({
        user: createDemoUserView(nowFn()),
        mfaVerified,
        demoMode: true,
      });
    }

    const user = await deps.storage.getUserById(userId);
    if (!user) {
      return c.json({ error: 'USER_NOT_FOUND', message: 'User not found' }, 404);
    }

    return c.json({
      user: toUserView(user),
      mfaVerified,
      requiresMfaSetup: !user.mfaEnabled,
      requiresMfaVerify: user.mfaEnabled && !mfaVerified,
      demoMode,
    });
  });

  app.post('/api/auth/logout', async (c) => {
    const jti = c.get('tokenJti');
    const exp = c.get('tokenExp');
    if (jti && exp) {
      await deps.storage.revokeSessionJti(jti, exp * 1000, nowFn());
    }
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Read-Only Tesla Fleet API Onboarding
  // ---------------------------------------------------------------------------

  app.get('/api/onboarding/tesla/status', requireAuthorized(['owner']), async (c) => {
    const [pubKeySetting, configSetting, creds] = await Promise.all([
      deps.storage.getSetting(TESLA_PUBLIC_KEY_SETTING),
      deps.storage.getSetting(TESLA_CONFIG_SETTING),
      deps.storage.listProviderCredentials('tesla-fleet'),
    ]);

    let publicKeyPem: string | null = null;
    if (pubKeySetting) {
      try {
        const parsed = JSON.parse(pubKeySetting.valueJson) as unknown;
        publicKeyPem = typeof parsed === 'string' ? parsed : pubKeySetting.valueJson;
      } catch {
        publicKeyPem = pubKeySetting.valueJson;
      }
    }

    let config: {
      region?: TeslaRegion;
      domain?: string;
      clientId?: string;
      includeChargingBilling?: boolean;
    } = {};
    if (configSetting) {
      try {
        config = JSON.parse(configSetting.valueJson) as typeof config;
      } catch {
        // ignore
      }
    }

    const latestCred = creds[0] ?? null;
    let grantedScopes: string[] = [...DEFAULT_TESLA_SCOPES];
    if (latestCred) {
      try {
        const loaded = await loadTeslaCredentialPayload(deps.storage, deps.encryptionKey);
        if (loaded?.payload.scope) {
          const parsedScopes = loaded.payload.scope
            .split(/\s+/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (parsedScopes.length > 0) grantedScopes = parsedScopes;
        }
      } catch {
        // ignore
      }
    }
    const chargingBillingEnabled = grantedScopes.includes(TESLA_CHARGING_BILLING_SCOPE);

    return c.json({
      readOnly: true,
      hasKeyPair: Boolean(publicKeyPem),
      publicKeyPem,
      wellKnownPath: WELL_KNOWN_PUBLIC_KEY_PATH,
      hasCredentials: Boolean(latestCred),
      connected: Boolean(latestCred),
      region: latestCred?.region ?? config.region ?? 'na',
      domain: config.domain ?? null,
      clientIdConfigured: Boolean(config.clientId),
      expiresAt: latestCred?.expiresAt ?? null,
      scopes: grantedScopes,
      chargingBillingEnabled,
    });
  });

const OAUTH_STATE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateOnboardingRedirectUri(
  raw: string,
  expectedPath: string,
  reqUrl: string,
  publicOrigin?: string,
): string | null {
  if (raw.length > 512) return 'redirectUri is too long';
  let parsed: URL;
  try {
    parsed = new URL(raw);
    validateOutboundUrl(raw, { allowQuery: false });
  } catch {
    return 'redirectUri must be a valid public HTTPS URL without query parameters';
  }
  if (parsed.protocol !== 'https:') {
    return 'redirectUri must use https:';
  }
  if (parsed.hash || parsed.username || parsed.password) {
    return 'redirectUri must not contain fragments or embedded credentials';
  }
  if (parsed.pathname !== expectedPath) {
    return `redirectUri path must be ${expectedPath}`;
  }
  const expectedOrigin = publicOrigin
    ? new URL(publicOrigin).origin
    : (() => {
        try {
          const u = new URL(reqUrl);
          return u.protocol === 'https:' ? u.origin : null;
        } catch {
          return null;
        }
      })();
  if (expectedOrigin && parsed.origin !== expectedOrigin) {
    return `redirectUri origin must match ${expectedOrigin}`;
  }
  return null;
}

  app.post('/api/onboarding/tesla/generate-keys', requireAuthorized(['owner']), async (c) => {
    if (demoMode) {
      return c.json({ error: 'DEMO_MODE', message: 'OEM onboarding is disabled in Demo Mode' }, 403);
    }
    const now = nowFn();
    const rl = await deps.storage.consumeRateLimit('onboarding:tesla:keys', 10, 60_000, now);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'RATE_LIMITED', message: 'Too many requests' }, 429);
    }
    const keyPair = await generateTeslaKeyPair();
    const encryptedPrivate = await encryptAesGcm(
      JSON.stringify({
        privateKeyPem: keyPair.privateKeyPem,
        privateKeyJwk: keyPair.privateKeyJwk,
      }),
      deps.encryptionKey,
    );

    await Promise.all([
      deps.storage.setSetting(TESLA_PUBLIC_KEY_SETTING, JSON.stringify(keyPair.publicKeyPem), now),
      deps.storage.setSetting(TESLA_PRIVATE_KEY_SETTING, JSON.stringify(encryptedPrivate), now),
    ]);
    await recordAudit(c, 'tesla.generate_keys', 'tesla-fleet', 'Generated ECDSA P-256 keypair');

    return c.json({
      publicKeyPem: keyPair.publicKeyPem,
      publicKeyRawHex: keyPair.publicKeyRawHex,
      wellKnownPath: WELL_KNOWN_PUBLIC_KEY_PATH,
    });
  });

  app.post('/api/onboarding/tesla/oauth/start', requireAuthorized(['owner']), async (c) => {
    if (demoMode) {
      return c.json({ error: 'DEMO_MODE', message: 'OEM onboarding is disabled in Demo Mode' }, 403);
    }
    const now = nowFn();
    const rl = await deps.storage.consumeRateLimit('onboarding:tesla:start', 10, 60_000, now);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'RATE_LIMITED', message: 'Too many requests' }, 429);
    }

    const body = (await c.req.json().catch(() => null)) as {
      clientId?: string;
      clientSecret?: string;
      redirectUri?: string;
      region?: TeslaRegion;
      domain?: string;
      includeChargingBilling?: boolean;
    } | null;

    const clientId = body?.clientId?.trim();
    const clientSecret = body?.clientSecret?.trim() || undefined;
    const domain = body?.domain?.trim() || undefined;
    const redirectUri = body?.redirectUri?.trim();
    const region: TeslaRegion = body?.region === 'eu' || body?.region === 'cn' ? body.region : 'na';
    const includeChargingBilling = body?.includeChargingBilling === true;
    const requestedScopes: TeslaScope[] = includeChargingBilling
      ? [...DEFAULT_TESLA_SCOPES, TESLA_CHARGING_BILLING_SCOPE]
      : [...DEFAULT_TESLA_SCOPES];

    if (
      !clientId ||
      clientId.length > 256 ||
      (clientSecret && clientSecret.length > 512) ||
      (domain && domain.length > 255) ||
      !redirectUri
    ) {
      return c.json(
        { error: 'INVALID_REQUEST', message: 'Valid clientId and redirectUri are required' },
        400,
      );
    }

    const redirectErr = validateOnboardingRedirectUri(
      redirectUri,
      '/oauth/tesla/callback',
      c.req.url,
      deps.publicOrigin,
    );
    if (redirectErr) {
      return c.json({ error: 'INVALID_REDIRECT_URI', message: redirectErr }, 400);
    }

    const pkce = await generatePkcePair();
    const state = crypto.randomUUID();

    const encryptedState = await encryptAesGcm(
      JSON.stringify({
        userId: c.get('userId'),
        clientId,
        clientSecret,
        redirectUri,
        region,
        domain,
        includeChargingBilling,
        codeVerifier: pkce.codeVerifier,
        createdAt: now,
      }),
      deps.encryptionKey,
    );

    await Promise.all([
      deps.storage.setSetting(`${TESLA_OAUTH_STATE_PREFIX}${state}`, encryptedState, now),
      deps.storage.setSetting(
        TESLA_CONFIG_SETTING,
        JSON.stringify({
          clientId,
          region,
          domain: domain ?? null,
          includeChargingBilling,
        }),
        now,
      ),
    ]);

    const authorizeUrl = buildAuthorizeUrl({
      clientId,
      redirectUri,
      state,
      codeChallenge: pkce.codeChallenge,
      scopes: DEFAULT_TESLA_SCOPES,
      includeChargingBilling,
      promptMissingScopes: includeChargingBilling,
      region,
    });

    await recordAudit(
      c,
      'tesla.oauth_start',
      'tesla-fleet',
      `Region=${region}, includeChargingBilling=${includeChargingBilling}`,
    );

    return c.json({
      authorizeUrl,
      state,
      region,
      scopes: requestedScopes,
      includeChargingBilling,
    });
  });

  async function attemptPartnerRegistration(params: {
    clientId?: string;
    clientSecret?: string;
    domain?: string;
    region: TeslaRegion;
  }): Promise<{ partnerRegistered: boolean; partnerWarning?: string }> {
    if (!params.clientId || !params.clientSecret || !params.domain) {
      return { partnerRegistered: false };
    }
    try {
      const partnerToken = await requestPartnerToken(
        {
          clientId: params.clientId,
          clientSecret: params.clientSecret,
          region: params.region,
        },
        fetchImpl,
      );
      await registerPartnerAccount(
        {
          partnerAccessToken: partnerToken.access_token,
          domain: params.domain,
          region: params.region,
        },
        fetchImpl,
      );
      return { partnerRegistered: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('(409)') || /already registered/i.test(message)) {
        return { partnerRegistered: true };
      }
      return { partnerRegistered: false, partnerWarning: message };
    }
  }

  app.post('/api/onboarding/tesla/oauth/callback', requireAuthorized(['owner']), async (c) => {
    if (demoMode) {
      return c.json({ error: 'DEMO_MODE', message: 'OEM onboarding is disabled in Demo Mode' }, 403);
    }
    const now = nowFn();
    const rl = await deps.storage.consumeRateLimit('onboarding:tesla:callback', 10, 60_000, now);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'RATE_LIMITED', message: 'Too many requests' }, 429);
    }

    const body = (await c.req.json().catch(() => null)) as {
      code?: string;
      state?: string;
    } | null;

    const code = body?.code?.trim();
    const state = body?.state?.trim();
    if (!code || code.length > 2048 || !state || !OAUTH_STATE_UUID_RE.test(state)) {
      return c.json({ error: 'INVALID_REQUEST', message: 'Valid code and state are required' }, 400);
    }

    const stateKey = `${TESLA_OAUTH_STATE_PREFIX}${state}`;
    const stored = await deps.storage.getSetting(stateKey);
    if (!stored) {
      return c.json({ error: 'INVALID_STATE', message: 'OAuth state not found or expired' }, 400);
    }

    // Delete state before token exchange to prevent replay ([MED-05])
    await deps.storage.deleteSetting(stateKey);

    let decrypted: {
      userId?: string;
      clientId: string;
      clientSecret?: string;
      redirectUri: string;
      region: TeslaRegion;
      domain?: string;
      includeChargingBilling?: boolean;
      codeVerifier: string;
      createdAt?: number;
    };
    try {
      decrypted = JSON.parse(
        await decryptAesGcm(stored.valueJson, deps.encryptionKey),
      ) as typeof decrypted;
    } catch {
      return c.json({ error: 'INVALID_STATE', message: 'Failed to decrypt OAuth state' }, 400);
    }

    // [M-4] Fail-closed userId binding check
    if (!decrypted.userId || decrypted.userId !== c.get('userId')) {
      return c.json({ error: 'INVALID_STATE', message: 'OAuth state does not belong to current user' }, 403);
    }

    if (
      typeof decrypted.createdAt !== 'number' ||
      now - decrypted.createdAt > TESLA_OAUTH_STATE_TTL_MS
    ) {
      return c.json({ error: 'INVALID_STATE', message: 'OAuth state has expired' }, 400);
    }

    let tokens;
    try {
      tokens = await exchangeCodeForTokens(
        {
          clientId: decrypted.clientId,
          clientSecret: decrypted.clientSecret,
          code,
          redirectUri: decrypted.redirectUri,
          codeVerifier: decrypted.codeVerifier,
          region: decrypted.region,
        },
        fetchImpl,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Tesla token exchange failed';
      return c.json(
        { error: 'TESLA_TOKEN_EXCHANGE_FAILED', message },
        400,
      );
    }

    const expiresAt = now + (tokens.expires_in ?? 28_800) * 1000;
    const fallbackScopes: TeslaScope[] = (decrypted as { includeChargingBilling?: boolean }).includeChargingBilling
      ? [...DEFAULT_TESLA_SCOPES, TESLA_CHARGING_BILLING_SCOPE]
      : [...DEFAULT_TESLA_SCOPES];
    const scopeStr = tokens.scope ?? fallbackScopes.join(' ');

    const credentialPayload: StoredTeslaCredentialPayload = {
      clientId: decrypted.clientId,
      clientSecret: decrypted.clientSecret,
      domain: decrypted.domain,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? null,
      scope: scopeStr,
      region: decrypted.region,
    };

    const encryptedPayload = await encryptAesGcm(
      JSON.stringify(credentialPayload),
      deps.encryptionKey,
    );

    await deps.storage.upsertProviderCredential({
      id: 'tesla-fleet-primary',
      providerId: 'tesla-fleet',
      label: `Tesla Fleet (${decrypted.region.toUpperCase()})`,
      encryptedData: encryptedPayload,
      region: decrypted.region,
      expiresAt,
      createdAt: now,
      updatedAt: now,
    });

    await deps.storage.deleteSetting(stateKey);

    // Attempt partner account registration if clientSecret & domain were provided
    const partnerResult = await attemptPartnerRegistration({
      clientId: decrypted.clientId,
      clientSecret: decrypted.clientSecret,
      domain: decrypted.domain,
      region: decrypted.region,
    });

    // [M-5] Register lazy auto-refreshing TeslaFleetProvider from storage (never static token string)
    const grantedScopes = scopeStr
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const provider =
      (await loadTeslaProviderFromStorage(deps.storage, deps.encryptionKey, fetchImpl, nowFn)) ??
      new TeslaFleetProvider({
        region: decrypted.region,
        accessToken: tokens.access_token,
        scopes: grantedScopes.length > 0 ? grantedScopes : DEFAULT_TESLA_SCOPES,
        fetch: fetchImpl,
        now: nowFn,
      });
    deps.providers.unregister(provider.id);
    deps.providers.register(provider);

    let vehiclesSynced = 0;
    let syncWarning: string | undefined;
    try {
      const vehicles = await syncTeslaVehicles(deps.storage, provider, nowFn);
      vehiclesSynced = vehicles.length;
    } catch (err) {
      syncWarning = err instanceof Error ? err.message : String(err);
    }

    await recordAudit(
      c,
      'tesla.oauth_connected',
      'tesla-fleet',
      `Region=${decrypted.region}, vehiclesSynced=${vehiclesSynced}, partnerRegistered=${partnerResult.partnerRegistered}`,
    );

    return c.json({
      connected: true,
      region: decrypted.region,
      expiresAt,
      scopes: grantedScopes.length > 0 ? grantedScopes : [...DEFAULT_TESLA_SCOPES],
      chargingBillingEnabled: grantedScopes.includes(TESLA_CHARGING_BILLING_SCOPE),
      partnerRegistered: partnerResult.partnerRegistered,
      partnerWarning: partnerResult.partnerWarning,
      vehiclesSynced,
      syncWarning,
    });
  });

  app.post('/api/onboarding/tesla/sync', requireAuthorized(['owner']), async (c) => {
    if (demoMode) {
      return c.json({ error: 'DEMO_MODE', message: 'OEM onboarding is disabled in Demo Mode' }, 403);
    }
    const rl = await deps.storage.consumeRateLimit('onboarding:tesla:sync', 10, 60_000, nowFn());
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'RATE_LIMITED', message: 'Too many requests' }, 429);
    }
    const loadedCred = await loadTeslaCredentialPayload(deps.storage, deps.encryptionKey);
    const provider = await loadTeslaProviderFromStorage(
      deps.storage,
      deps.encryptionKey,
      fetchImpl,
      nowFn,
    );

    if (!provider || !loadedCred) {
      return c.json(
        { error: 'TESLA_NOT_CONNECTED', message: 'Connect Tesla Fleet API via OAuth first' },
        400,
      );
    }

    deps.providers.unregister(provider.id);
    deps.providers.register(provider);

    const partnerResult = await attemptPartnerRegistration({
      clientId: loadedCred.payload.clientId,
      clientSecret: loadedCred.payload.clientSecret,
      domain: loadedCred.payload.domain,
      region: loadedCred.payload.region,
    });

    try {
      const vehicles = await syncTeslaVehicles(deps.storage, provider, nowFn);
      await recordAudit(
        c,
        'tesla.sync',
        'tesla-fleet',
        `Synced ${vehicles.length} Tesla vehicle(s)`,
      );
      return c.json({
        ok: true,
        vehiclesSynced: vehicles.length,
        vehicles,
        partnerRegistered: partnerResult.partnerRegistered,
        partnerWarning: partnerResult.partnerWarning,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Tesla vehicle sync failed';
      return c.json(
        {
          error: 'TESLA_SYNC_FAILED',
          message,
          partnerRegistered: partnerResult.partnerRegistered,
          partnerWarning: partnerResult.partnerWarning,
        },
        400,
      );
    }
  });

  app.post('/api/onboarding/tesla/sync-receipts', requireAuthorized(['owner']), async (c) => {
    const now = nowFn();
    const rl = await deps.storage.consumeRateLimit('tesla:sync-receipts', 5, 60_000, now);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'RATE_LIMITED', message: 'Too many receipt sync requests' }, 429);
    }

    if (demoMode) {
      return c.json(
        {
          error: 'DEMO_MODE',
          message: 'Tesla Supercharger receipt sync is disabled in Demo Mode',
        },
        400,
      );
    }

    const provider = await loadTeslaProviderFromStorage(
      deps.storage,
      deps.encryptionKey,
      fetchImpl,
      nowFn,
    );
    if (!provider) {
      return c.json(
        { error: 'TESLA_NOT_CONNECTED', message: 'Connect Tesla Fleet API via OAuth first' },
        400,
      );
    }

    if (!provider.hasChargingBillingScope()) {
      return c.json(
        {
          error: 'SCOPE_REQUIRED',
          message:
            'Supercharger receipt sync requires the opt-in "vehicle_charging_cmds" scope. Re-connect Tesla on the Tesla Setup page with "Include Supercharger billing history & PDF receipts" enabled.',
        },
        403,
      );
    }

    const body = (await c.req.json().catch(() => null)) as {
      vehicleId?: string;
      days?: number;
    } | null;

    const requestedVehicleId = body?.vehicleId?.trim() || undefined;
    if (requestedVehicleId) {
      if (requestedVehicleId.length > 128) {
        return c.json({ error: 'INVALID_REQUEST', message: 'Invalid vehicleId' }, 400);
      }
      const existingVeh = await deps.storage.getVehicle(requestedVehicleId);
      if (!existingVeh || existingVeh.providerId !== provider.id) {
        return c.json({ error: 'NOT_FOUND', message: 'Tesla vehicle not found' }, 404);
      }
    }

    try {
      const result = await syncTeslaSuperchargerReceipts(deps.storage, provider, {
        vehicleId: requestedVehicleId,
        days: typeof body?.days === 'number' && Number.isFinite(body.days) ? body.days : 90,
        nowFn,
      });

      await recordAudit(
        c,
        'tesla.sync_receipts',
        requestedVehicleId ? `vehicle:${requestedVehicleId}` : 'tesla-fleet',
        `History=${result.totalHistoryItems}, matched=${result.matchedSessions}, created=${result.createdSessions}, receipts=${result.receiptsAttached}`,
      );

      return c.json({ ok: true, ...result });
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : 'Supercharger receipt sync failed';
      const message = rawMessage.includes('missing scope: vehicle_charging_cmds')
        ? 'Tesla rejected the token with "missing scope: vehicle_charging_cmds". Enable "Vehicle Charging Management" (vehicle_charging_cmds) in your app at developer.tesla.com, then re-authorize on Tesla Setup with the Supercharger receipts checkbox checked.'
        : rawMessage;
      return c.json({ error: 'TESLA_RECEIPT_SYNC_FAILED', message }, 400);
    }
  });

  // ---------------------------------------------------------------------------
  // Volvo Cars Connected Vehicle API Onboarding (Strictly Read-Only EU Data Act)
  // ---------------------------------------------------------------------------

  app.get('/api/onboarding/volvo/status', requireAuthorized(['owner']), async (c) => {
    const [configSetting, creds] = await Promise.all([
      deps.storage.getSetting(VOLVO_CONFIG_SETTING),
      deps.storage.listProviderCredentials('volvo-connected'),
    ]);

    let config: { clientId?: string; hasVccApiKey?: boolean } = {};
    if (configSetting) {
      try {
        config = JSON.parse(configSetting.valueJson) as typeof config;
      } catch {
        // ignore
      }
    }

    const latestCred = creds[0] ?? null;
    let grantedScopes: string[] = [...DEFAULT_VOLVO_SCOPES];
    if (latestCred) {
      try {
        const loaded = await loadVolvoCredentialPayload(deps.storage, deps.encryptionKey);
        if (loaded?.payload.scope) {
          const parsed = loaded.payload.scope
            .split(/\s+/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (parsed.length > 0) grantedScopes = parsed;
        }
      } catch {
        // ignore
      }
    }

    return c.json({
      readOnly: true,
      connected: Boolean(latestCred),
      hasCredentials: Boolean(latestCred),
      clientIdConfigured: Boolean(config.clientId),
      vccApiKeyConfigured: Boolean(config.hasVccApiKey || latestCred),
      expiresAt: latestCred?.expiresAt ?? null,
      scopes: grantedScopes,
    });
  });

  app.post('/api/onboarding/volvo/oauth/start', requireAuthorized(['owner']), async (c) => {
    if (demoMode) {
      return c.json({ error: 'DEMO_MODE', message: 'OEM onboarding is disabled in Demo Mode' }, 403);
    }
    const now = nowFn();
    const rl = await deps.storage.consumeRateLimit('onboarding:volvo:start', 10, 60_000, now);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'RATE_LIMITED', message: 'Too many requests' }, 429);
    }

    const body = (await c.req.json().catch(() => null)) as {
      clientId?: string;
      clientSecret?: string;
      vccApiKey?: string;
      redirectUri?: string;
    } | null;

    const clientId = body?.clientId?.trim();
    const clientSecret = body?.clientSecret?.trim() || undefined;
    const vccApiKey = body?.vccApiKey?.trim();
    const redirectUri = body?.redirectUri?.trim();

    if (
      !clientId ||
      clientId.length > 256 ||
      (clientSecret && clientSecret.length > 512) ||
      !vccApiKey ||
      vccApiKey.length > 256 ||
      !redirectUri
    ) {
      return c.json(
        { error: 'INVALID_REQUEST', message: 'Valid clientId, vccApiKey, and redirectUri are required' },
        400,
      );
    }

    const redirectErr = validateOnboardingRedirectUri(
      redirectUri,
      '/oauth/volvo/callback',
      c.req.url,
      deps.publicOrigin,
    );
    if (redirectErr) {
      return c.json({ error: 'INVALID_REDIRECT_URI', message: redirectErr }, 400);
    }

    const pkce = await generatePkcePair();
    const state = crypto.randomUUID();

    const encryptedState = await encryptAesGcm(
      JSON.stringify({
        userId: c.get('userId'),
        clientId,
        clientSecret,
        vccApiKey,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
        createdAt: now,
      }),
      deps.encryptionKey,
    );

    await Promise.all([
      deps.storage.setSetting(`${VOLVO_OAUTH_STATE_PREFIX}${state}`, encryptedState, now),
      deps.storage.setSetting(
        VOLVO_CONFIG_SETTING,
        JSON.stringify({ clientId, hasVccApiKey: true }),
        now,
      ),
    ]);

    const authorizeUrl = buildVolvoAuthorizeUrl({
      clientId,
      redirectUri,
      state,
      codeChallenge: pkce.codeChallenge,
      scopes: DEFAULT_VOLVO_SCOPES,
    });

    await recordAudit(c, 'volvo.oauth_start', 'volvo-connected', 'Initiated Volvo ID OAuth PKCE');

    return c.json({
      authorizeUrl,
      state,
      scopes: [...DEFAULT_VOLVO_SCOPES],
    });
  });

  app.post('/api/onboarding/volvo/oauth/callback', requireAuthorized(['owner']), async (c) => {
    if (demoMode) {
      return c.json({ error: 'DEMO_MODE', message: 'OEM onboarding is disabled in Demo Mode' }, 403);
    }
    const now = nowFn();
    const rl = await deps.storage.consumeRateLimit('onboarding:volvo:callback', 10, 60_000, now);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'RATE_LIMITED', message: 'Too many requests' }, 429);
    }

    const body = (await c.req.json().catch(() => null)) as {
      code?: string;
      state?: string;
    } | null;

    const code = body?.code?.trim();
    const state = body?.state?.trim();
    if (!code || code.length > 2048 || !state || !OAUTH_STATE_UUID_RE.test(state)) {
      return c.json({ error: 'INVALID_REQUEST', message: 'Valid code and state are required' }, 400);
    }

    const stateKey = `${VOLVO_OAUTH_STATE_PREFIX}${state}`;
    const storedState = await deps.storage.getSetting(stateKey);
    if (!storedState) {
      return c.json({ error: 'INVALID_STATE', message: 'Unknown or expired Volvo OAuth state' }, 400);
    }

    // Delete state immediately before decrypt/exchange to prevent concurrent replay
    await deps.storage.deleteSetting(stateKey);

    let decrypted: {
      userId?: string;
      clientId: string;
      clientSecret?: string;
      vccApiKey: string;
      redirectUri: string;
      codeVerifier: string;
      createdAt: number;
    };
    try {
      const raw = await decryptAesGcm(storedState.valueJson, deps.encryptionKey);
      decrypted = JSON.parse(raw) as typeof decrypted;
    } catch {
      return c.json({ error: 'INVALID_STATE', message: 'Failed to decrypt Volvo OAuth state' }, 400);
    }

    if (typeof decrypted.createdAt !== 'number' || now - decrypted.createdAt > 15 * 60 * 1000) {
      return c.json({ error: 'STATE_EXPIRED', message: 'Volvo OAuth state expired; please retry' }, 400);
    }

    // [M-4] Fail-closed userId binding check
    if (!decrypted.userId || decrypted.userId !== c.get('userId')) {
      return c.json({ error: 'INVALID_STATE', message: 'Volvo OAuth state does not match current user' }, 403);
    }

    let tokens;
    try {
      tokens = await exchangeVolvoCode(
        {
          clientId: decrypted.clientId,
          clientSecret: decrypted.clientSecret,
          code,
          redirectUri: decrypted.redirectUri,
          codeVerifier: decrypted.codeVerifier,
        },
        fetchImpl,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Volvo token exchange failed';
      return c.json({ error: 'VOLVO_OAUTH_FAILED', message }, 400);
    }

    const expiresAt = now + (tokens.expires_in ?? 3_600) * 1000;
    const scopeStr = tokens.scope ?? DEFAULT_VOLVO_SCOPES.join(' ');
    const grantedScopes = scopeStr
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const credentialPayload: StoredVolvoCredentialPayload = {
      clientId: decrypted.clientId,
      clientSecret: decrypted.clientSecret,
      vccApiKey: decrypted.vccApiKey,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? null,
      scope: scopeStr,
    };

    const encryptedPayload = await encryptAesGcm(
      JSON.stringify(credentialPayload),
      deps.encryptionKey,
    );

    await deps.storage.upsertProviderCredential({
      id: 'volvo-connected-primary',
      providerId: 'volvo-connected',
      label: 'Volvo Cars (EU Data Act)',
      encryptedData: encryptedPayload,
      region: 'eu',
      expiresAt,
      createdAt: now,
      updatedAt: now,
    });

    // [M-5] Register lazy auto-refreshing VolvoConnectedProvider from storage
    const provider =
      (await loadVolvoProviderFromStorage(deps.storage, deps.encryptionKey, fetchImpl, nowFn)) ??
      new VolvoConnectedProvider({
        vccApiKey: decrypted.vccApiKey,
        accessToken: tokens.access_token,
        scopes: grantedScopes.length > 0 ? grantedScopes : DEFAULT_VOLVO_SCOPES,
        fetch: fetchImpl,
        now: nowFn,
      });
    deps.providers.unregister(provider.id);
    deps.providers.register(provider);

    let vehiclesSynced = 0;
    let syncWarning: string | undefined;
    try {
      const vehicles = await syncVolvoVehicles(deps.storage, provider, nowFn);
      vehiclesSynced = vehicles.length;
    } catch (err) {
      syncWarning = err instanceof Error ? err.message : String(err);
    }

    await recordAudit(
      c,
      'volvo.oauth_connected',
      'volvo-connected',
      `vehiclesSynced=${vehiclesSynced}`,
    );

    return c.json({
      connected: true,
      expiresAt,
      scopes: grantedScopes.length > 0 ? grantedScopes : [...DEFAULT_VOLVO_SCOPES],
      vehiclesSynced,
      syncWarning,
    });
  });

  app.post('/api/onboarding/volvo/sync', requireAuthorized(['owner']), async (c) => {
    if (demoMode) {
      return c.json({ error: 'DEMO_MODE', message: 'OEM onboarding is disabled in Demo Mode' }, 403);
    }
    const rl = await deps.storage.consumeRateLimit('onboarding:volvo:sync', 10, 60_000, nowFn());
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'RATE_LIMITED', message: 'Too many requests' }, 429);
    }
    const provider = await loadVolvoProviderFromStorage(
      deps.storage,
      deps.encryptionKey,
      fetchImpl,
      nowFn,
    );

    if (!provider) {
      return c.json(
        { error: 'VOLVO_NOT_CONNECTED', message: 'Connect Volvo Cars API via OAuth first' },
        400,
      );
    }

    deps.providers.unregister(provider.id);
    deps.providers.register(provider);

    try {
      const vehicles = await syncVolvoVehicles(deps.storage, provider, nowFn);
      await recordAudit(
        c,
        'volvo.sync',
        'volvo-connected',
        `Synced ${vehicles.length} Volvo vehicle(s)`,
      );
      return c.json({
        ok: true,
        vehiclesSynced: vehicles.length,
        vehicles,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Volvo vehicle sync failed';
      return c.json({ error: 'VOLVO_SYNC_FAILED', message }, 400);
    }
  });

  const setupTools: BmwRouteTools = {
    ownerOnly: requireAuthorized(['owner']),
    recordAudit,
    fetchImpl,
    nowFn,
  };
  registerBmwRoutes(app, deps, setupTools);
  registerHyundaiRoutes(app, deps, setupTools);

  // ---------------------------------------------------------------------------
  // Vehicles (Strictly Read-Only)
  // ---------------------------------------------------------------------------

  app.get('/api/vehicles', requireAuthorized(), requirePatScope('read:vehicles'), async (c) => {
    await ensureDemoSeeded();
    const vehicles = await deps.storage.listVehicles();
    const items = await Promise.all(
      vehicles.map(async (vehicle) => {
        const latestSnapshot = await deps.storage.getLatestSnapshot(vehicle.id);
        return {
          ...vehicle,
          latestSnapshot,
        };
      }),
    );
    return c.json({ vehicles: items });
  });

  app.get('/api/vehicles/:id', requireAuthorized(), requirePatScope('read:vehicles'), async (c) => {
    const id = c.req.param('id');
    const vehicle = await deps.storage.getVehicle(id);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    const [latestSnapshot, activeDrive, activeCharge, activeParking] = await Promise.all([
      deps.storage.getLatestSnapshot(id),
      deps.storage.getActiveDrive(id),
      deps.storage.getActiveChargeSession(id),
      deps.storage.getActiveParkingSession(id),
    ]);

    return c.json({
      vehicle,
      latestSnapshot,
      activeDrive,
      activeCharge,
      activeParking,
    });
  });

  app.patch('/api/vehicles/:id', requireAuthorized(['owner']), async (c) => {
    const id = c.req.param('id');
    const existing = await deps.storage.getVehicle(id);
    if (!existing) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    const body = (await c.req.json().catch(() => null)) as {
      displayName?: unknown;
      model?: unknown;
      color?: unknown;
      nominalBatteryCapacityKwh?: unknown;
    } | null;

    if (!body || typeof body !== 'object') {
      return c.json({ error: 'INVALID_REQUEST', message: 'JSON object body required' }, 400);
    }

    let nextDisplayName = existing.displayName;
    if (body.displayName !== undefined) {
      if (typeof body.displayName !== 'string' || body.displayName.trim().length === 0 || body.displayName.trim().length > MAX_VEHICLE_NAME_LENGTH) {
        return c.json(
          { error: 'INVALID_REQUEST', message: 'displayName must be a non-empty string (max 80 chars)' },
          400,
        );
      }
      nextDisplayName = body.displayName.trim();
    }

    let nextModel = existing.model;
    if (body.model !== undefined) {
      if (body.model === null || body.model === '') {
        nextModel = null;
      } else if (typeof body.model === 'string' && body.model.trim().length <= 64) {
        nextModel = body.model.trim();
      } else {
        return c.json({ error: 'INVALID_REQUEST', message: 'model must be a string (max 64 chars) or null' }, 400);
      }
    }

    let nextColor = existing.color;
    if (body.color !== undefined) {
      if (body.color === null || body.color === '') {
        nextColor = null;
      } else if (typeof body.color === 'string' && body.color.trim().length <= 40) {
        nextColor = body.color.trim();
      } else {
        return c.json({ error: 'INVALID_REQUEST', message: 'color must be a string (max 40 chars) or null' }, 400);
      }
    }

    const currentCapacity = existing.nominalBatteryCapacityKwh ?? null;
    let nextCapacity = currentCapacity;
    if (body.nominalBatteryCapacityKwh !== undefined) {
      const value = body.nominalBatteryCapacityKwh;
      if (value !== null && !(typeof value === 'number' && value >= 1 && value <= 300)) {
        return c.json(
          { error: 'INVALID_REQUEST', message: 'Battery capacity must be between 1 and 300 kWh, or empty' },
          400,
        );
      }
      nextCapacity = value;
    }
    if (nextCapacity !== currentCapacity) {
      const reported =
        existing.extensions?.batteryCapacityKwh ??
        (await deps.storage.getLatestSnapshot(id))?.battery?.capacityKwh;
      if (typeof reported === 'number') {
        // The next update from the car would replace it
        return c.json(
          { error: 'CAPACITY_REPORTED', message: 'This car reports its own battery capacity' },
          409,
        );
      }
    }

    // Names are how people and AI assistants pick a car, so a new one must be unique.
    const wanted = normalizeVehicleName(nextDisplayName);
    if (wanted !== normalizeVehicleName(existing.displayName)) {
      const clash = (await deps.storage.listVehicles()).some(
        (other) => other.id !== id && normalizeVehicleName(other.displayName) === wanted,
      );
      if (clash) {
        return c.json(
          { error: 'DUPLICATE_NAME', message: 'Another vehicle already has this name' },
          409,
        );
      }
    }

    const updated = {
      ...existing,
      displayName: nextDisplayName,
      model: nextModel,
      color: nextColor,
      nominalBatteryCapacityKwh: nextCapacity,
      updatedAt: nowFn(),
    };

    // Before the car is saved, because it needs the previous capacity
    if (nextCapacity !== currentCapacity) {
      await deps.storage.setBatteryCapacity(id, nextCapacity, updated.updatedAt);
    }
    await deps.storage.upsertVehicle(updated);
    if (nextDisplayName !== existing.displayName) {
      await deps.storage.renameVehicle(id, nextDisplayName, updated.updatedAt);
    }
    await recordAudit(
      c,
      'vehicle.update',
      id,
      `displayName=${nextDisplayName}, model=${nextModel ?? ''}, color=${nextColor ?? ''}, batteryKwh=${nextCapacity ?? ''}`,
    );

    return c.json({ vehicle: updated });
  });

  app.get(
    '/api/vehicles/:id/snapshots',
    requireAuthorized(),
    requirePatScope('read:vehicles'),
    async (c) => {
      const id = c.req.param('id');
      const vehicle = await deps.storage.getVehicle(id);
      if (!vehicle) {
        return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
      }

      const snapshots = await deps.storage.listSnapshots(id, {
        from: parseTimestampParam(c.req.query('from')),
        to: parseTimestampParam(c.req.query('to')),
        limit: parsePositiveInt(c.req.query('limit'), 100),
        offset: parsePositiveInt(c.req.query('offset'), 0, 1_000_000),
      });

      return c.json({ snapshots });
    },
  );

  app.post('/api/vehicles/:id/poll', requireAuthorized(['owner']), async (c) => {
    const id = c.req.param('id');
    const vehicle = await deps.storage.getVehicle(id);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    try {
      return c.json(await pollVehicleOnce(resolvedDeps, vehicle, { source: 'manual' }));
    } catch (err) {
      // Such as a used-up limit or an ended sign-in, which only the owner can act on
      const forOwner = [
        BmwSignInExpiredError,
        BmwLimitError,
        HyundaiKeyRejectedError,
        HyundaiNoDataError,
        HyundaiApiError,
      ];
      if (!(err instanceof Error) || !forOwner.some((type) => err instanceof type)) throw err;
      return c.json({ error: 'UPDATE_FAILED', message: err.message }, 409);
    }
  });

  app.get(
    '/api/vehicles/:id/health',
    requireAuthorized(),
    requirePatScope('read:health'),
    async (c) => {
    const id = c.req.param('id');
    const vehicle = await deps.storage.getVehicle(id);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    const [snapshots, drives, charges, parkingSessions] = await Promise.all([
      deps.storage.listSnapshots(id, { limit: 1000 }),
      deps.storage.listDrives(id, { limit: 10_000 }),
      deps.storage.listChargeSessions(id, { limit: 10_000 }),
      deps.storage.listParkingSessions(id, { limit: 1000 }),
    ]);

    const report = computeVehicleHealthReport({
      vehicle,
      snapshots,
      drives,
      charges,
      parkingSessions,
    });
    return c.json(report);
  });

  // ---------------------------------------------------------------------------
  // Drives & Tax Logbook
  // ---------------------------------------------------------------------------

  app.get(
    '/api/vehicles/:id/drives',
    requireAuthorized(),
    requirePatScope('read:drives'),
    async (c) => {
      const id = c.req.param('id');
      const vehicle = await deps.storage.getVehicle(id);
      if (!vehicle) {
        return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
      }

      const tagParam = c.req.query('tag');
      const tag = tagParam && VALID_TAGS.has(tagParam) ? (tagParam as DriveTag) : undefined;

      const drives = await deps.storage.listDrives(id, {
        from: parseTimestampParam(c.req.query('from')),
        to: parseTimestampParam(c.req.query('to')),
        tag,
        limit: parsePositiveInt(c.req.query('limit'), 100),
        offset: parsePositiveInt(c.req.query('offset'), 0, 1_000_000),
      });

      return c.json({ drives });
    },
  );

  app.get(
    '/api/vehicles/:id/drives/export.csv',
    requireAuthorized(),
    requirePatScope('read:drives'),
    async (c) => {
    const id = c.req.param('id');
    const vehicle = await deps.storage.getVehicle(id);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    const tagParam = c.req.query('tag');
    const tag = tagParam && VALID_TAGS.has(tagParam) ? (tagParam as DriveTag) : undefined;

    const drives = await deps.storage.listDrives(id, {
      from: parseTimestampParam(c.req.query('from')),
      to: parseTimestampParam(c.req.query('to')),
      tag,
      limit: 10_000,
    });

    const csv = formatDrivesCsv(drives);
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="drives-${sanitizeDispositionSegment(id)}.csv"`,
      },
    });
  });

  app.get('/api/drives/:driveId', requireAuthorized(), requirePatScope('read:drives'), async (c) => {
    const driveId = c.req.param('driveId');
    const drive = await deps.storage.getDrive(driveId);
    if (!drive) {
      return c.json({ error: 'NOT_FOUND', message: 'Drive not found' }, 404);
    }

    const positions = await deps.storage.listPositions(drive.vehicleId, {
      driveId: drive.id,
      limit: 5000,
    });

    return c.json({ drive, positions });
  });

  app.get(
    '/api/drives/:driveId/export.gpx',
    requireAuthorized(),
    requirePatScope('read:drives'),
    async (c) => {
    const driveId = c.req.param('driveId');
    const drive = await deps.storage.getDrive(driveId);
    if (!drive) {
      return c.json({ error: 'NOT_FOUND', message: 'Drive not found' }, 404);
    }

    const positions = await deps.storage.listPositions(drive.vehicleId, {
      driveId: drive.id,
      limit: 10_000,
    });

    const gpx = formatDriveGpx(drive, positions);
    return new Response(gpx, {
      status: 200,
      headers: {
        'Content-Type': 'application/gpx+xml; charset=utf-8',
        'Content-Disposition': `attachment; filename="drive-${sanitizeDispositionSegment(driveId)}.gpx"`,
      },
    });
  });

  app.patch('/api/drives/:driveId', requireAuthorized(['owner']), async (c) => {
    const driveId = c.req.param('driveId');
    const existing = await deps.storage.getDrive(driveId);
    if (!existing) {
      return c.json({ error: 'NOT_FOUND', message: 'Drive not found' }, 404);
    }

    const body = (await c.req.json().catch(() => null)) as {
      tag?: string;
      notes?: string | null;
    } | null;

    if (!body) {
      return c.json({ error: 'INVALID_BODY', message: 'JSON body required' }, 400);
    }

    const patch: { tag?: DriveTag; notes?: string | null } = {};
    if (body.tag !== undefined) {
      if (!VALID_TAGS.has(body.tag)) {
        return c.json(
          { error: 'INVALID_TAG', message: 'tag must be untagged, business, or private' },
          400,
        );
      }
      patch.tag = body.tag as DriveTag;
    }
    if (body.notes !== undefined) {
      patch.notes = body.notes === null ? null : String(body.notes);
      if (tooLong(patch.notes, MAX_NOTES_LENGTH)) return textTooLong(c, 'notes', MAX_NOTES_LENGTH);
    }

    await deps.storage.updateDriveLogbook(driveId, patch);
    const updated = await deps.storage.getDrive(driveId);
    return c.json({ drive: updated });
  });

  // ---------------------------------------------------------------------------
  // Charging Sessions, Costs & Tax Receipts
  // ---------------------------------------------------------------------------

  app.get(
    '/api/vehicles/:id/charges',
    requireAuthorized(),
    requirePatScope('read:charges'),
    async (c) => {
      const id = c.req.param('id');
      const vehicle = await deps.storage.getVehicle(id);
      if (!vehicle) {
        return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
      }

      const tagParam = c.req.query('tag');
      const tag = tagParam && VALID_TAGS.has(tagParam) ? (tagParam as DriveTag) : undefined;

      const charges = await deps.storage.listChargeSessions(id, {
        from: parseTimestampParam(c.req.query('from')),
        to: parseTimestampParam(c.req.query('to')),
        tag,
        limit: parsePositiveInt(c.req.query('limit'), 100),
        offset: parsePositiveInt(c.req.query('offset'), 0, 1_000_000),
      });

      return c.json({ charges });
    },
  );

  app.get(
    '/api/vehicles/:id/charges/export.csv',
    requireAuthorized(),
    requirePatScope('read:charges'),
    async (c) => {
    const id = c.req.param('id');
    const vehicle = await deps.storage.getVehicle(id);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    const tagParam = c.req.query('tag');
    const tag = tagParam && VALID_TAGS.has(tagParam) ? (tagParam as DriveTag) : undefined;

    const charges = await deps.storage.listChargeSessions(id, {
      from: parseTimestampParam(c.req.query('from')),
      to: parseTimestampParam(c.req.query('to')),
      tag,
      limit: 10_000,
    });

    const csv = formatChargesCsv(charges);
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="charges-${sanitizeDispositionSegment(id)}.csv"`,
      },
    });
  });

  app.get('/api/charges/:chargeId', requireAuthorized(), requirePatScope('read:charges'), async (c) => {
    const chargeId = c.req.param('chargeId');
    const charge = await deps.storage.getChargeSessionById(chargeId);
    if (!charge) {
      return c.json({ error: 'NOT_FOUND', message: 'Charge session not found' }, 404);
    }

    const endTime = charge.endedAt ?? new Date(nowFn()).toISOString();
    const snapshots = await deps.storage.listSnapshotsBetween(
      charge.vehicleId,
      charge.startedAt,
      endTime,
    );

    const curve = snapshots.map((s) => ({
      timestamp: s.timestamp,
      soc: s.battery?.soc ?? null,
      powerKw: s.charging?.powerKw ?? null,
      voltageV: s.charging?.voltage ?? s.battery?.voltage ?? null,
      currentA: s.charging?.currentA ?? s.battery?.currentA ?? null,
    }));

    return c.json({ charge, curve });
  });

  app.patch('/api/charges/:chargeId', requireAuthorized(['owner']), async (c) => {
    const chargeId = c.req.param('chargeId');
    const existing = await deps.storage.getChargeSession(chargeId);
    if (!existing) {
      return c.json({ error: 'NOT_FOUND', message: 'Charge session not found' }, 404);
    }

    const body = (await c.req.json().catch(() => null)) as {
      cost?: number | null;
      currency?: string | null;
      tariffName?: string | null;
      tag?: string;
      notes?: string | null;
      invoiceNumber?: string | null;
      receiptFilename?: string | null;
      receiptMimeType?: string | null;
      receiptData?: string | null;
      solarSharePct?: number | null;
    } | null;

    if (!body) {
      return c.json({ error: 'INVALID_BODY', message: 'JSON body required' }, 400);
    }

    const patch: Parameters<typeof deps.storage.updateChargeSession>[1] = {};

    if (body.cost !== undefined) {
      if (body.cost !== null && (typeof body.cost !== 'number' || !Number.isFinite(body.cost) || body.cost < 0)) {
        return c.json({ error: 'INVALID_COST', message: 'cost must be a non-negative number or null' }, 400);
      }
      patch.cost = body.cost;
    }
    if (body.currency !== undefined) {
      patch.currency = body.currency === null ? null : String(body.currency).toUpperCase().slice(0, 8);
    }
    if (body.tariffName !== undefined) {
      patch.tariffName = body.tariffName === null ? null : String(body.tariffName);
      if (tooLong(patch.tariffName, MAX_SHORT_TEXT_LENGTH)) {
        return textTooLong(c, 'tariffName', MAX_SHORT_TEXT_LENGTH);
      }
    }
    if (body.tag !== undefined) {
      if (!VALID_TAGS.has(body.tag)) {
        return c.json(
          { error: 'INVALID_TAG', message: 'tag must be untagged, business, or private' },
          400,
        );
      }
      patch.tag = body.tag as DriveTag;
    }
    if (body.notes !== undefined) {
      patch.notes = body.notes === null ? null : String(body.notes);
      if (tooLong(patch.notes, MAX_NOTES_LENGTH)) return textTooLong(c, 'notes', MAX_NOTES_LENGTH);
    }
    if (body.invoiceNumber !== undefined) {
      patch.invoiceNumber = body.invoiceNumber === null ? null : String(body.invoiceNumber);
      if (tooLong(patch.invoiceNumber, MAX_SHORT_TEXT_LENGTH)) {
        return textTooLong(c, 'invoiceNumber', MAX_SHORT_TEXT_LENGTH);
      }
    }
    if (body.receiptFilename !== undefined) {
      patch.receiptFilename =
        body.receiptFilename === null ? null : sanitizeReceiptFilename(String(body.receiptFilename));
    }
    let validatedMime: string | null = existing.receiptMimeType ?? null;
    if (body.receiptMimeType !== undefined) {
      if (body.receiptMimeType !== null && body.receiptMimeType !== '') {
        const mime = String(body.receiptMimeType).trim().toLowerCase();
        if (!ALLOWED_RECEIPT_MIMES.has(mime)) {
          return c.json(
            {
              error: 'INVALID_RECEIPT',
              message: `Unsupported receipt MIME type "${mime}". Allowed: ${Array.from(ALLOWED_RECEIPT_MIMES).join(', ')}`,
            },
            400,
          );
        }
        patch.receiptMimeType = mime;
        validatedMime = mime;
      } else {
        patch.receiptMimeType = null;
        validatedMime = null;
      }
    }
    if (body.receiptData !== undefined) {
      if (body.receiptData !== null && body.receiptData !== '') {
        const raw = String(body.receiptData);
        const byteLen = new TextEncoder().encode(raw).byteLength;
        if (byteLen > MAX_RECEIPT_DATA_BYTES) {
          return c.json(
            {
              error: 'INVALID_RECEIPT',
              message: 'Receipt payload exceeds maximum allowed size (2.8 MB)',
            },
            400,
          );
        }
        // [HIGH-03] Strict data: URI scheme, MIME match, and binary magic-byte validation
        const match = DATA_URI_RECEIPT_RE.exec(raw);
        if (!match) {
          return c.json(
            {
              error: 'INVALID_RECEIPT',
              message:
                'Receipt data must be a valid base64 data URI (image/png, image/jpeg, image/webp, or application/pdf)',
            },
            400,
          );
        }
        const uriMime = match[1]!;
        const b64Payload = match[2]!;
        if (validatedMime && validatedMime !== uriMime) {
          return c.json(
            {
              error: 'INVALID_RECEIPT',
              message: 'Receipt data URI MIME type does not match receiptMimeType',
            },
            400,
          );
        }
        if (!verifyReceiptMagicBytes(uriMime, b64Payload)) {
          return c.json(
            {
              error: 'INVALID_RECEIPT',
              message: 'Receipt binary header does not match declared file type',
            },
            400,
          );
        }
        patch.receiptMimeType = uriMime;
        patch.receiptData = raw;
      } else {
        patch.receiptData = null;
      }
    }
    if (body.solarSharePct !== undefined) {
      if (
        body.solarSharePct !== null &&
        (typeof body.solarSharePct !== 'number' ||
          !Number.isFinite(body.solarSharePct) ||
          body.solarSharePct < 0 ||
          body.solarSharePct > 100)
      ) {
        return c.json(
          {
            error: 'INVALID_SOLAR_SHARE',
            message: 'solarSharePct must be a number between 0 and 100, or null',
          },
          400,
        );
      }
      patch.solarSharePct = body.solarSharePct;
    }

    await deps.storage.updateChargeSession(chargeId, patch);
    const updated = await deps.storage.getChargeSession(chargeId);
    return c.json({ charge: updated });
  });

  // ---------------------------------------------------------------------------
  // Tax-Relevant Trip Energy Cost Matching Report
  // ---------------------------------------------------------------------------

  app.get(
    '/api/vehicles/:id/tax-report',
    requireAuthorized(),
    requirePatScope('read:tax'),
    async (c) => {
    const id = c.req.param('id');
    const vehicle = await deps.storage.getVehicle(id);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    const from = parseTimestampParam(c.req.query('from'));
    const to = parseTimestampParam(c.req.query('to'));

    const [drives, charges] = await Promise.all([
      deps.storage.listDrives(id, { from, to, limit: 10_000 }),
      deps.storage.listChargeSessions(id, { from, to, limit: 10_000 }),
    ]);

    const report = computeTaxReport(id, drives, charges);
    return c.json(report);
  });

  app.get(
    '/api/vehicles/:id/tax-report.csv',
    requireAuthorized(),
    requirePatScope('read:tax'),
    async (c) => {
    const id = c.req.param('id');
    const vehicle = await deps.storage.getVehicle(id);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    const from = parseTimestampParam(c.req.query('from'));
    const to = parseTimestampParam(c.req.query('to'));

    const [drives, charges] = await Promise.all([
      deps.storage.listDrives(id, { from, to, limit: 10_000 }),
      deps.storage.listChargeSessions(id, { from, to, limit: 10_000 }),
    ]);

    const report = computeTaxReport(id, drives, charges);
    const csv = formatTaxReportCsv(report);
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="tax-report-${sanitizeDispositionSegment(id)}.csv"`,
      },
    });
  });

  // ---------------------------------------------------------------------------
  // Cost Governor
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Polling intervals: one default, optionally overridden per vehicle
  // ---------------------------------------------------------------------------

  function describePolling(choice: PollingChoice, providerId?: string) {
    const config = buildPollingConfig(choice, runtime);
    const pricing =
      (providerId ? deps.providers.get(providerId)?.pricing : undefined) ?? TESLA_FLEET_PRICING;
    return { choice, config, estimate: costGovernor.estimateMonthlyCost(config, pricing) };
  }

  /** Makes a new interval take effect now instead of after the previously scheduled wait. */
  async function applyPollingChange(vehicles: readonly Vehicle[]): Promise<void> {
    const now = nowFn();
    for (const vehicle of vehicles) {
      // These settings do not apply to it, and an extra check would cost one of its requests
      if (deps.providers.get(vehicle.providerId)?.dailyRequestLimit) continue;
      const schedule = await loadPollSchedule(resolvedDeps, vehicle.id);
      if (!schedule) continue;
      const config = await resolvePollingConfig(resolvedDeps, vehicle);
      await savePollSchedule(
        resolvedDeps,
        vehicle.id,
        {
          ...schedule,
          nextCheckAt: Math.min(schedule.nextCheckAt, now),
          quietUntil:
            schedule.quietUntil === null
              ? null
              : Math.min(schedule.quietUntil, now + config.parkedCheckIntervalSec * 1000),
        },
        now,
      );
    }
  }

  async function pollingOverview() {
    const [settings, vehicles] = await Promise.all([
      loadPollingSettings(resolvedDeps),
      deps.storage.listVehicles(),
    ]);
    return {
      limits: intervalLimits(runtime),
      presets: POLLING_PRESET_IDS.map((profile) => describePolling({ profile })),
      default: describePolling(settings.default),
      vehicles: await Promise.all(vehicles.map(async (vehicle) => {
        const own = getVehicleChoice(settings, vehicle);
        const dailyRequestLimit = deps.providers.get(vehicle.providerId)?.dailyRequestLimit;
        return {
          vehicleId: vehicle.id,
          displayName: vehicle.displayName,
          usesDefault: own === null,
          ...describePolling(own ?? settings.default, vehicle.providerId),
          // The pace is fixed by the limit, whatever the owner chose
          ...(dailyRequestLimit && {
            dailyRequestLimit,
            config: await resolvePollingConfig(resolvedDeps, vehicle),
          }),
        };
      })),
    };
  }

  app.get('/api/polling', requireAuthorized(['owner']), async (c) => c.json(await pollingOverview()));

  app.post('/api/polling/estimate', requireAuthorized(['owner']), async (c) => {
    const choice = parsePollingChoice(await c.req.json().catch(() => null), runtime);
    if (typeof choice === 'string') {
      return c.json({ error: 'INVALID_POLLING', message: choice }, 400);
    }
    return c.json(describePolling(choice, c.req.query('providerId')));
  });

  app.put('/api/polling/default', requireAuthorized(['owner']), async (c) => {
    const choice = parsePollingChoice(await c.req.json().catch(() => null), runtime);
    if (typeof choice === 'string') {
      return c.json({ error: 'INVALID_POLLING', message: choice }, 400);
    }
    const settings = await loadPollingSettings(resolvedDeps);
    await savePollingSettings(resolvedDeps, { ...settings, default: choice }, nowFn());
    const vehicles = await deps.storage.listVehicles();
    await applyPollingChange(vehicles.filter((v) => getVehicleChoice(settings, v) === null));
    await recordAudit(c, 'polling.update', 'default', JSON.stringify(choice));
    return c.json(await pollingOverview());
  });

  app.on(['PUT', 'DELETE'], '/api/polling/vehicles/:id', requireAuthorized(['owner']), async (c) => {
    const vehicle = await deps.storage.getVehicle(c.req.param('id')!);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }
    let choice: PollingChoice | null = null;
    if (c.req.method === 'PUT') {
      const parsed = parsePollingChoice(await c.req.json().catch(() => null), runtime);
      if (typeof parsed === 'string') {
        return c.json({ error: 'INVALID_POLLING', message: parsed }, 400);
      }
      choice = parsed;
    }
    await setVehicleChoice(resolvedDeps, vehicle, choice, nowFn());
    await applyPollingChange([vehicle]);
    await recordAudit(c, 'polling.update', `vehicle:${vehicle.id}`, JSON.stringify(choice ?? 'default'));
    return c.json(await pollingOverview());
  });

  app.get('/api/budget', requireAuthorized(['owner']), async (c) => {
    const providerId = c.req.query('providerId') ?? 'tesla-fleet';
    const provider = deps.providers.get(providerId);
    const pricing = provider?.pricing ?? TESLA_FLEET_PRICING ?? DEFAULT_TESLA_PRICING;
    const config = await loadBudgetConfig(resolvedDeps);
    const usageRecords = await deps.storage.listApiUsage(providerId);
    const status = costGovernor.evaluateBudget({
      providerId,
      usageRecords,
      pricing,
      budget: config,
      nowMs: nowFn(),
    });

    return c.json({
      config,
      status,
      pricing,
      estimates: {
        frugal: costGovernor.estimateMonthlyCost('frugal', pricing),
        balanced: costGovernor.estimateMonthlyCost('balanced', pricing),
        detailed: costGovernor.estimateMonthlyCost('detailed', pricing),
      },
    });
  });

  app.patch('/api/budget', requireAuthorized(['owner']), async (c) => {
    const body = (await c.req.json().catch(() => null)) as
      | (Partial<BudgetConfig> & {
          vehicleId?: string;
          pollingProfile?: PollingProfileId;
          pollingEnabled?: boolean;
        })
      | null;

    if (!body) {
      return c.json({ error: 'INVALID_BODY', message: 'JSON body required' }, 400);
    }

    const current = await loadBudgetConfig(resolvedDeps);
    const updated: BudgetConfig = {
      ...current,
      monthlyCreditUsd:
        typeof body.monthlyCreditUsd === 'number' && body.monthlyCreditUsd >= 0
          ? body.monthlyCreditUsd
          : current.monthlyCreditUsd,
      monthlyHardCapUsd:
        typeof body.monthlyHardCapUsd === 'number' && body.monthlyHardCapUsd >= 0
          ? body.monthlyHardCapUsd
          : current.monthlyHardCapUsd,
      warningThresholdPct:
        typeof body.warningThresholdPct === 'number'
          ? body.warningThresholdPct
          : current.warningThresholdPct,
      degradeThresholdPct:
        typeof body.degradeThresholdPct === 'number'
          ? body.degradeThresholdPct
          : current.degradeThresholdPct,
      pauseThresholdPct:
        typeof body.pauseThresholdPct === 'number'
          ? body.pauseThresholdPct
          : current.pauseThresholdPct,
      billingCycleDay:
        typeof body.billingCycleDay === 'number'
          ? Math.max(1, Math.min(28, Math.floor(body.billingCycleDay)))
          : current.billingCycleDay,
    };

    const now = nowFn();
    await deps.storage.setSetting(BUDGET_CONFIG_SETTING_KEY, JSON.stringify(updated), now);
    await recordAudit(
      c,
      'budget.update',
      'cost_governor',
      `Hard cap $${updated.monthlyHardCapUsd}, credit $${updated.monthlyCreditUsd}`,
    );

    if (body.vehicleId) {
      const vehicle = await deps.storage.getVehicle(body.vehicleId);
      if (vehicle) {
        const nextEnabled =
          typeof body.pollingEnabled === 'boolean' ? body.pollingEnabled : vehicle.pollingEnabled;

        await deps.storage.upsertVehicle({
          ...vehicle,
          pollingEnabled: nextEnabled,
          updatedAt: now,
        });
        // Presets only; custom intervals go through /api/polling
        const choice = parsePollingChoice({ profile: body.pollingProfile }, runtime);
        if (typeof choice !== 'string') {
          const latest = (await deps.storage.getVehicle(vehicle.id)) ?? vehicle;
          await setVehicleChoice(resolvedDeps, latest, choice, now);
          await applyPollingChange([latest]);
        }
      }
    }

    const providerId = 'tesla-fleet';
    const pricing = deps.providers.get(providerId)?.pricing ?? TESLA_FLEET_PRICING;
    const usageRecords = await deps.storage.listApiUsage(providerId);
    const status = costGovernor.evaluateBudget({
      providerId,
      usageRecords,
      pricing,
      budget: updated,
      nowMs: now,
    });

    return c.json({ config: updated, status });
  });

  // ---------------------------------------------------------------------------
  // Simulator Demo Mode Controls (only when demoMode === true)
  // ---------------------------------------------------------------------------

  app.post('/api/demo/vehicles/:id/action', requireAuthorized(['owner']), async (c) => {
    if (!demoMode) {
      return c.json({ error: 'DEMO_MODE_DISABLED', message: 'Demo mode is not enabled' }, 403);
    }

    const simulator = getSimulator();
    if (!simulator) {
      return c.json({ error: 'SIMULATOR_UNAVAILABLE', message: 'Simulator provider not registered' }, 500);
    }

    await ensureDemoSeeded();

    const id = c.req.param('id');
    const vehicle = await deps.storage.getVehicle(id);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    const body = (await c.req.json().catch(() => null)) as {
      action?: 'drive' | 'charge_ac' | 'charge_dc' | 'park' | 'sleep' | 'tick';
      seconds?: number;
    } | null;

    const action = body?.action;
    if (
      action !== 'drive' &&
      action !== 'charge_ac' &&
      action !== 'charge_dc' &&
      action !== 'park' &&
      action !== 'sleep' &&
      action !== 'tick'
    ) {
      return c.json(
        {
          error: 'INVALID_ACTION',
          message: 'action must be one of: drive, charge_ac, charge_dc, park, sleep, tick',
        },
        400,
      );
    }

    const seconds = typeof body?.seconds === 'number' && body.seconds > 0 ? body.seconds : undefined;

    switch (action) {
      case 'drive':
        simulator.triggerDrive(vehicle.externalId);
        if (seconds) {
          await pollVehicleOnce(resolvedDeps, vehicle, { source: 'poll' });
          simulator.tick(vehicle.externalId, seconds);
        }
        break;
      case 'charge_ac':
        simulator.triggerCharge(vehicle.externalId, false, 90);
        if (seconds) {
          await pollVehicleOnce(resolvedDeps, vehicle, { source: 'poll' });
          simulator.tick(vehicle.externalId, seconds);
        }
        break;
      case 'charge_dc':
        simulator.triggerCharge(vehicle.externalId, true, 90);
        if (seconds) {
          await pollVehicleOnce(resolvedDeps, vehicle, { source: 'poll' });
          simulator.tick(vehicle.externalId, seconds);
        }
        break;
      case 'park':
        simulator.triggerPark(vehicle.externalId);
        if (seconds) simulator.tick(vehicle.externalId, seconds);
        break;
      case 'sleep':
        simulator.triggerSleep(vehicle.externalId);
        break;
      case 'tick':
        simulator.tick(vehicle.externalId, seconds ?? 60);
        break;
    }

    const mode = simulator.getSimulatedMode(vehicle.externalId);

    if (mode === 'asleep') {
      const machine = await getOrCreateStateMachine(resolvedDeps, vehicle);
      const pollingConfig = await resolvePollingConfig(resolvedDeps, vehicle);
      const transition = machine.processOnlineState('asleep', simulator.getNowMs(), pollingConfig);
      const updatedVehicle = {
        ...vehicle,
        onlineState: 'asleep' as const,
        state: transition.nextState,
        updatedAt: nowFn(),
      };
      await persistTransition(resolvedDeps, updatedVehicle, null, transition);
      return c.json({
        action,
        mode,
        vehicle: updatedVehicle,
        snapshot: null,
        transition,
      });
    }

    const pollResult = await pollVehicleOnce(resolvedDeps, vehicle, { source: 'poll' });
    return c.json({
      action,
      mode,
      vehicle: pollResult.vehicle,
      snapshot: pollResult.snapshot ?? null,
      transition: pollResult.transition ?? null,
    });
  });

  // ---------------------------------------------------------------------------
  // Geofences & Per-Location Tariffs
  // ---------------------------------------------------------------------------

  app.get('/api/geofences', requireAuthorized(), requirePatScope('read:drives'), async (c) => {
    const geofences = await deps.storage.listGeofences();
    return c.json({ geofences });
  });

  app.post('/api/geofences', requireAuthorized(['owner']), async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      id?: string;
      name?: string;
      latitude?: number;
      longitude?: number;
      radiusM?: number;
      tariffId?: string | null;
      category?: string;
      aiName?: unknown;
      hiddenFromAi?: unknown;
    } | null;

    const name = body?.name?.trim();
    if (
      (body?.aiName !== undefined &&
        body.aiName !== null &&
        (typeof body.aiName !== 'string' || body.aiName.trim().length > 80)) ||
      (body?.hiddenFromAi !== undefined && typeof body.hiddenFromAi !== 'boolean')
    ) {
      return c.json(
        {
          error: 'INVALID_GEOFENCE',
          message: 'aiName must be text of at most 80 characters, and hiddenFromAi true or false',
        },
        400,
      );
    }
    if (
      !name ||
      typeof body?.latitude !== 'number' ||
      !Number.isFinite(body.latitude) ||
      typeof body?.longitude !== 'number' ||
      !Number.isFinite(body.longitude) ||
      typeof body?.radiusM !== 'number' ||
      !Number.isFinite(body.radiusM) ||
      body.radiusM <= 0
    ) {
      return c.json(
        {
          error: 'INVALID_GEOFENCE',
          message: 'name, latitude, longitude, and positive radiusM are required',
        },
        400,
      );
    }

    const now = nowFn();
    const id = body.id?.trim() || crypto.randomUUID();
    // Edits that leave the AI fields out keep them, so an edit never un-hides a place.
    const existing = body.id?.trim()
      ? (await deps.storage.listGeofences()).find((g) => g.id === id)
      : undefined;
    const aiName =
      body.aiName === undefined
        ? (existing?.aiName ?? null)
        : (typeof body.aiName === 'string' && body.aiName.trim()) || null;
    const geofence: Geofence = {
      id,
      name,
      latitude: body.latitude,
      longitude: body.longitude,
      radiusM: body.radiusM,
      tariffId: body.tariffId ?? null,
      aiName,
      hiddenFromAi:
        typeof body.hiddenFromAi === 'boolean' ? body.hiddenFromAi : (existing?.hiddenFromAi ?? false),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await deps.storage.upsertGeofence(geofence);
    await recordAudit(c, 'geofence.upsert', `geofence:${geofence.id}`, geofence.name);
    return c.json({ geofence }, 201);
  });

  app.delete('/api/geofences/:id', requireAuthorized(['owner']), async (c) => {
    const id = c.req.param('id');
    await deps.storage.deleteGeofence(id);
    await recordAudit(c, 'geofence.delete', `geofence:${id}`);
    return c.json({ ok: true });
  });

  app.get('/api/tariffs', requireAuthorized(), requirePatScope('read:charges'), async (c) => {
    const tariffs = await deps.storage.listTariffs();
    return c.json({ tariffs });
  });

  app.post('/api/tariffs', requireAuthorized(['owner']), async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      id?: string;
      name?: string;
      geofenceId?: string | null;
      pricePerKwh?: number;
      costPerKwh?: number;
      currency?: string;
      idleFeePerMin?: number | null;
      isDefault?: boolean;
      touSchedule?: TouSlot[];
    } | null;

    const name = body?.name?.trim();
    const rate = body?.pricePerKwh ?? body?.costPerKwh;
    const currency = body?.currency?.trim().toUpperCase().slice(0, 8);

    if (
      !name ||
      name.length > 120 ||
      typeof rate !== 'number' ||
      !Number.isFinite(rate) ||
      rate < 0 ||
      !currency
    ) {
      return c.json(
        {
          error: 'INVALID_TARIFF',
          message: 'name (<=120 chars), non-negative pricePerKwh (or costPerKwh), and currency are required',
        },
        400,
      );
    }

    if (
      body?.idleFeePerMin !== undefined &&
      body.idleFeePerMin !== null &&
      (typeof body.idleFeePerMin !== 'number' ||
        !Number.isFinite(body.idleFeePerMin) ||
        body.idleFeePerMin < 0)
    ) {
      return c.json(
        { error: 'INVALID_TARIFF', message: 'idleFeePerMin must be a non-negative finite number' },
        400,
      );
    }

    let validatedTou: TouSlot[] | undefined;
    if (body?.touSchedule !== undefined) {
      if (!Array.isArray(body.touSchedule) || body.touSchedule.length > 48) {
        return c.json(
          { error: 'INVALID_TOU', message: 'touSchedule must be an array of at most 48 slots' },
          400,
        );
      }
      validatedTou = [];
      for (const slot of body.touSchedule) {
        if (
          typeof slot?.startHour !== 'number' ||
          !Number.isInteger(slot.startHour) ||
          slot.startHour < 0 ||
          slot.startHour > 23 ||
          typeof slot?.endHour !== 'number' ||
          !Number.isInteger(slot.endHour) ||
          slot.endHour < 0 ||
          slot.endHour > 23 ||
          typeof slot?.costPerKwh !== 'number' ||
          !Number.isFinite(slot.costPerKwh) ||
          slot.costPerKwh < 0
        ) {
          return c.json(
            {
              error: 'INVALID_TOU',
              message: 'Each TOU slot requires integer startHour/endHour (0-23) and non-negative costPerKwh',
            },
            400,
          );
        }
        let dedupedDays: number[] | undefined;
        if (slot.daysOfWeek !== undefined) {
          if (
            !Array.isArray(slot.daysOfWeek) ||
            slot.daysOfWeek.length > 7 ||
            slot.daysOfWeek.some((d) => !Number.isInteger(d) || d < 0 || d > 6)
          ) {
            return c.json(
              { error: 'INVALID_TOU', message: 'TOU slot daysOfWeek must contain at most 7 integers (0-6)' },
              400,
            );
          }
          dedupedDays = Array.from(new Set(slot.daysOfWeek));
        }
        validatedTou.push({
          startHour: slot.startHour,
          endHour: slot.endHour,
          costPerKwh: slot.costPerKwh,
          daysOfWeek: dedupedDays,
        });
      }
    }

    const now = nowFn();
    const tariff: Tariff = {
      id: body?.id?.trim() || crypto.randomUUID(),
      name,
      currency,
      costPerKwh: rate,
      idleFeePerMin: body?.idleFeePerMin ?? null,
      geofenceId: body?.geofenceId ?? null,
      isDefault: Boolean(body?.isDefault),
      touSchedule: validatedTou,
      createdAt: now,
      updatedAt: now,
    };

    await deps.storage.upsertTariff(tariff);
    await recordAudit(c, 'tariff.upsert', `tariff:${tariff.id}`, `${tariff.name} (${rate} ${currency}/kWh)`);
    return c.json({ tariff }, 201);
  });

  app.delete('/api/tariffs/:id', requireAuthorized(['owner']), async (c) => {
    const id = c.req.param('id');
    await deps.storage.deleteTariff(id);
    await recordAudit(c, 'tariff.delete', `tariff:${id}`);
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Alerts & Notifiers
  // ---------------------------------------------------------------------------

  /** The bot token stays on the server; the browser only learns whether one is saved. */
  const publicAlertConfig = ({ telegramBotTokenEncrypted, ...config }: AlertConfig) => ({
    ...config,
    telegramBotTokenSet: Boolean(telegramBotTokenEncrypted),
  });

  app.get('/api/alerts/config', requireAuthorized(['owner']), async (c) => {
    return c.json({ config: publicAlertConfig(await loadAlertConfig(resolvedDeps)) });
  });

  app.patch('/api/alerts/config', requireAuthorized(['owner']), async (c) => {
    const body = (await c.req.json().catch(() => null)) as
      | (Partial<AlertConfig> & { telegramBotToken?: string | null })
      | null;
    if (!body) {
      return c.json({ error: 'INVALID_BODY', message: 'JSON body required' }, 400);
    }

    // [HIGH-01] SSRF validation on outbound webhook & ntfy URLs and topic (null clears field)
    if (body.webhookUrl != null && body.webhookUrl !== '') {
      try {
        validateOutboundUrl(String(body.webhookUrl));
      } catch (err) {
        return c.json(
          { error: 'INVALID_URL', message: err instanceof Error ? err.message : 'Invalid webhookUrl' },
          400,
        );
      }
    }
    if (body.ntfyUrl != null && body.ntfyUrl !== '') {
      try {
        validateOutboundUrl(String(body.ntfyUrl), { allowQuery: false });
      } catch (err) {
        return c.json(
          { error: 'INVALID_URL', message: err instanceof Error ? err.message : 'Invalid ntfyUrl' },
          400,
        );
      }
    }
    if (body.ntfyTopic != null && body.ntfyTopic !== '') {
      if (!NTFY_TOPIC_RE.test(String(body.ntfyTopic))) {
        return c.json(
          {
            error: 'INVALID_URL',
            message: 'ntfyTopic must be 1-64 alphanumeric, underscore, or hyphen characters',
          },
          400,
        );
      }
    }

    if (body.telegramBotToken && !isTelegramBotToken(String(body.telegramBotToken))) {
      return c.json(
        {
          error: 'INVALID_TELEGRAM_TOKEN',
          message: 'This is not a Telegram bot token. Copy the whole token from @BotFather.',
        },
        400,
      );
    }
    if (body.telegramChatId && !isTelegramChatId(String(body.telegramChatId))) {
      return c.json(
        {
          error: 'INVALID_TELEGRAM_CHAT',
          message: 'The Telegram chat ID must be a number, or the @name of a public channel.',
        },
        400,
      );
    }

    const current = await loadAlertConfig(resolvedDeps);
    const updated: AlertConfig = {
      ...DEFAULT_ALERT_CONFIG,
      ...current,
      lowSocThreshold:
        typeof body.lowSocThreshold === 'number' && Number.isFinite(body.lowSocThreshold)
          ? Math.max(0, Math.min(100, body.lowSocThreshold))
          : current.lowSocThreshold,
      tpmsMinBar:
        typeof body.tpmsMinBar === 'number' && Number.isFinite(body.tpmsMinBar)
          ? Math.max(0, body.tpmsMinBar)
          : current.tpmsMinBar,
      notifyUnlockedParked:
        typeof body.notifyUnlockedParked === 'boolean'
          ? body.notifyUnlockedParked
          : current.notifyUnlockedParked,
      notifyClosureOpen:
        typeof body.notifyClosureOpen === 'boolean'
          ? body.notifyClosureOpen
          : current.notifyClosureOpen,
      notifySoftwareUpdate:
        typeof body.notifySoftwareUpdate === 'boolean'
          ? body.notifySoftwareUpdate
          : current.notifySoftwareUpdate,
      notifyChargeComplete:
        typeof body.notifyChargeComplete === 'boolean'
          ? body.notifyChargeComplete
          : current.notifyChargeComplete,
      notifyChargeStopped:
        typeof body.notifyChargeStopped === 'boolean'
          ? body.notifyChargeStopped
          : current.notifyChargeStopped,
      webhookUrl: body.webhookUrl !== undefined ? body.webhookUrl || undefined : current.webhookUrl,
      ntfyUrl: body.ntfyUrl !== undefined ? body.ntfyUrl || undefined : current.ntfyUrl,
      ntfyTopic: body.ntfyTopic !== undefined ? body.ntfyTopic || undefined : current.ntfyTopic,
      telegramBotTokenEncrypted:
        body.telegramBotToken === undefined
          ? current.telegramBotTokenEncrypted
          : body.telegramBotToken
            ? await encryptAesGcm(String(body.telegramBotToken), deps.encryptionKey)
            : undefined,
      telegramChatId:
        body.telegramChatId === undefined
          ? current.telegramChatId
          : body.telegramChatId
            ? String(body.telegramChatId)
            : undefined,
    };

    const now = nowFn();
    await deps.storage.setSetting(ALERT_CONFIG_SETTING_KEY, JSON.stringify(updated), now);
    await recordAudit(c, 'alerts.config_update', 'alerts_config', 'Alert thresholds/notifiers updated');
    return c.json({ config: publicAlertConfig(updated) });
  });

  /** Lists chats that wrote to the bot, so the owner doesn't have to look up a chat number. */
  app.post('/api/alerts/telegram/chats', requireAuthorized(['owner']), async (c) => {
    if (resolvedDeps.demoMode) {
      return c.json({ error: 'DEMO_MODE', message: 'Telegram is not contacted in Demo Mode.' }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as { botToken?: string } | null;
    const saved = (await loadAlertConfig(resolvedDeps)).telegramBotTokenEncrypted;
    const botToken =
      body?.botToken || (saved ? await decryptAesGcm(saved, deps.encryptionKey) : '');
    if (!isTelegramBotToken(String(botToken))) {
      return c.json(
        {
          error: 'INVALID_TELEGRAM_TOKEN',
          message: 'Enter the bot token from @BotFather first.',
        },
        400,
      );
    }
    try {
      return c.json({ chats: await listTelegramChats(String(botToken), resolvedDeps.fetchImpl) });
    } catch (err) {
      // Other errors may contain the address, which holds the token
      const message =
        err instanceof TelegramSetupError ? err.message : 'Telegram could not be reached.';
      return c.json({ error: 'TELEGRAM_FAILED', message }, 400);
    }
  });

  app.post('/api/alerts/test', requireAuthorized(['owner']), async (c) => {
    const now = nowFn();
    const config = await loadAlertConfig(resolvedDeps);
    const alert: AlertRecord = {
      id: crypto.randomUUID(),
      vehicleId: null,
      type: 'software_update',
      severity: 'info',
      title: 'OpenTelematics Test Alert',
      message: 'This is a test notification from OpenTelematics.',
      acknowledged: false,
      acknowledgedAt: null,
      metadataJson: JSON.stringify({ test: true }),
      createdAt: now,
    };

    await deps.storage.insertAlert(alert);
    eventHub.emit({ type: 'alert', alert, timestamp: alert.createdAt });

    const delivered = await deliverNotification(resolvedDeps, config, {
      title: alert.title,
      body: alert.message,
      severity: alert.severity,
      code: 'test_alert',
    });
    await recordAudit(c, 'alerts.test', `alert:${alert.id}`, `Delivered: ${delivered.join(',') || 'in-app'}`);
    const failed = resolvedDeps.demoMode
      ? []
      : configuredChannels(config).filter((channel) => !delivered.includes(channel));
    return c.json({ ok: true, alert, delivered, failed });
  });

  app.get('/api/alerts', requireAuthorized(), requirePatScope('read:alerts'), async (c) => {
    const vehicleId = c.req.query('vehicleId') || undefined;
    const unacknowledgedOnly =
      c.req.query('unacknowledgedOnly') === 'true' || c.req.query('unacknowledgedOnly') === '1';
    const limit = parsePositiveInt(c.req.query('limit'), 100);
    const alerts = await deps.storage.listAlerts(vehicleId, { unacknowledgedOnly, limit });
    return c.json({ alerts });
  });

  app.post('/api/alerts/:id/ack', requireAuthorized(['owner']), async (c) => {
    const id = c.req.param('id');
    await deps.storage.acknowledgeAlert(id, nowFn());
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Data Portability (Full JSON Backup & TeslaMate/CSV Import)
  // ---------------------------------------------------------------------------

  app.get('/api/export/json', requireAuthorized(['owner']), async (c) => {
    const vehicles = await deps.storage.listVehicles();
    const [drivesPerVehicle, chargesPerVehicle, parkingsPerVehicle, geofences, tariffs] =
      await Promise.all([
        Promise.all(vehicles.map((v) => deps.storage.listDrives(v.id, { limit: 100_000 }))),
        Promise.all(vehicles.map((v) => deps.storage.listChargeSessions(v.id, { limit: 100_000 }))),
        Promise.all(vehicles.map((v) => deps.storage.listParkingSessions(v.id, { limit: 100_000 }))),
        deps.storage.listGeofences(),
        deps.storage.listTariffs(),
      ]);

    const backup = {
      exportedAt: new Date(nowFn()).toISOString(),
      version: '1.0',
      vehicles,
      drives: drivesPerVehicle.flat(),
      charges: chargesPerVehicle.flat(),
      parkingSessions: parkingsPerVehicle.flat(),
      geofences,
      tariffs,
    };

    await recordAudit(c, 'export.json', 'backup', `Exported ${vehicles.length} vehicles`);

    return new Response(JSON.stringify(backup, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="opentelematics-backup.json"',
      },
    });
  });

  app.post('/api/import/csv', requireAuthorized(['owner']), async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      vehicleId?: string;
      type?: 'drives' | 'charges';
      csv?: string;
    } | null;

    const vehicleId = body?.vehicleId?.trim();
    const type = body?.type;
    const csv = body?.csv;

    if (!vehicleId || (type !== 'drives' && type !== 'charges') || typeof csv !== 'string') {
      return c.json(
        {
          error: 'INVALID_IMPORT',
          message: 'vehicleId, type ("drives" | "charges"), and csv string are required',
        },
        400,
      );
    }

    const vehicle = await deps.storage.getVehicle(vehicleId);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    const now = nowFn();
    let importedCount = 0;
    let skippedCount = 0;

    try {
      if (type === 'drives') {
        const parsed = parseImportedDrives(vehicleId, csv, now);
        for (const drive of parsed.drives) {
          await deps.storage.upsertDrive(drive);
          importedCount += 1;
        }
        skippedCount = parsed.skippedCount;
      } else {
        const parsed = parseImportedCharges(vehicleId, csv, now);
        for (const charge of parsed.charges) {
          await deps.storage.upsertChargeSession(charge);
          importedCount += 1;
        }
        skippedCount = parsed.skippedCount;
      }
    } catch (err) {
      if (err instanceof CsvLimitError) {
        return c.json({ error: 'CSV_TOO_LARGE', message: err.message }, 400);
      }
      throw err;
    }

    await recordAudit(
      c,
      'import.csv',
      `vehicle:${vehicleId}`,
      `Imported ${importedCount} ${type} (skipped ${skippedCount})`,
    );

    return c.json({ importedCount, skippedCount });
  });

  // ---------------------------------------------------------------------------
  // Persistent Audit Logs
  // ---------------------------------------------------------------------------

  app.get('/api/audit-logs', requireAuthorized(['owner']), async (c) => {
    const limit = parsePositiveInt(c.req.query('limit'), 100);
    const logs = await deps.storage.listAuditLogs({ limit });
    return c.json({ logs });
  });

  // ---------------------------------------------------------------------------
  // Short-Lived Single-Use 30s Realtime Ticket & SSE Stream ([MED-02])
  // ---------------------------------------------------------------------------

  app.post(
    '/api/realtime/ticket',
    requireAuthorized(),
    requirePatScope('read:stream'),
    async (c) => {
      const now = nowFn();
      const ticket = await signSessionToken(
        {
          sub: c.get('userId')!,
          role: c.get('userRole') ?? 'viewer',
          mfaVerified: true,
          purpose: 'realtime_ticket',
        },
        deps.sessionSecret,
        30,
        now,
      );
      return c.json({
        ticket,
        expiresInSec: 30,
        ...(deps.eventsWebSocketPath ? { webSocketPath: deps.eventsWebSocketPath } : {}),
      });
    },
  );

  app.get('/api/events/stream', requireAuthorized(), requirePatScope('read:stream'), (c) => {
    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearTimeout(timer);
      unsubscribe?.();
      unsubscribe = null;
    };
    // Access is only checked on connect, so a stream ends in time; dashboards reconnect by themselves
    const sessionLeftMs = (c.get('tokenExp') ?? Infinity) * 1000 - nowFn();
    const maxAgeMs = Math.max(0, Math.min(MAX_STREAM_AGE_MS, sessionLeftMs));

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const sendEvent = (eventName: string, data: unknown) => {
          try {
            const chunk = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
            controller.enqueue(encoder.encode(chunk));
          } catch {
            // Stream closed
          }
        };

        sendEvent('connected', { ok: true, timestamp: nowFn() });

        unsubscribe = eventHub.subscribe((ev) => {
          sendEvent(ev.type, ev);
        });

        const end = () => {
          stop();
          try {
            controller.close();
          } catch {
            // Already closed
          }
        };
        timer = setTimeout(end, maxAgeMs);
        c.req.raw.signal?.addEventListener('abort', end);
      },
      cancel: stop,
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  });

  // ---------------------------------------------------------------------------
  // OpenAPI 3.1 Specification
  // ---------------------------------------------------------------------------

  app.get('/api/openapi.json', requireAuthorized(), (c) => {
    return c.json(OPENAPI_SPEC);
  });

  // ---------------------------------------------------------------------------
  // Personal Access Tokens (Read-Only API Access)
  // ---------------------------------------------------------------------------

  function sanitizeToken(t: PersonalAccessToken) {
    return {
      id: t.id,
      userId: t.userId,
      name: t.name,
      tokenPrefix: t.tokenPrefix,
      kind: t.kind,
      scopes: t.scopes,
      lastUsedAt: t.lastUsedAt,
      expiresAt: t.expiresAt,
      createdAt: t.createdAt,
      revokedAt: t.revokedAt,
    };
  }

  app.get('/api/tokens', requireAuthorized(['owner']), async (c) => {
    const userId = c.get('userId')!;
    const tokens = await deps.storage.listApiTokens(userId);
    return c.json({ tokens: tokens.map(sanitizeToken) });
  });

  app.post('/api/tokens', requireAuthorized(['owner']), async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      name?: unknown;
      scopes?: unknown;
      expiresInDays?: unknown;
      kind?: unknown;
    } | null;

    // The name is written into every audit row of an AI token's tool calls, so it is short.
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 80) {
      return c.json(
        { error: 'INVALID_TOKEN_NAME', message: 'Token name is required, at most 80 characters' },
        400,
      );
    }

    if (body?.kind !== undefined && body.kind !== 'api' && body.kind !== 'ai') {
      return c.json({ error: 'INVALID_TOKEN_KIND', message: 'kind must be "api" or "ai"' }, 400);
    }
    const kind: 'api' | 'ai' = body?.kind === 'ai' ? 'ai' : 'api';

    const now = nowFn();
    if (kind === 'ai' && body?.expiresInDays === null) {
      return c.json(
        {
          error: 'INVALID_TTL',
          message: `AI assistant tokens must expire (1 to ${MAX_PAT_TTL_DAYS} days)`,
        },
        400,
      );
    }
    let expiresAt: number | null =
      kind === 'ai' ? now + AI_TOKEN_DEFAULT_TTL_DAYS * 86_400_000 : null;
    if (body?.expiresInDays !== undefined && body.expiresInDays !== null) {
      if (
        typeof body.expiresInDays !== 'number' ||
        !Number.isInteger(body.expiresInDays) ||
        body.expiresInDays < 1 ||
        body.expiresInDays > MAX_PAT_TTL_DAYS
      ) {
        return c.json(
          {
            error: 'INVALID_TTL',
            message: `expiresInDays must be between 1 and ${MAX_PAT_TTL_DAYS}`,
          },
          400,
        );
      }
      expiresAt = now + Math.round(body.expiresInDays * 86_400_000);
    }

    const allowedScopes = kind === 'ai' ? AI_SCOPE_SET : VALID_PAT_SCOPE_SET;
    let scopes: string[];
    if (body?.scopes !== undefined) {
      if (
        !Array.isArray(body.scopes) ||
        body.scopes.length === 0 ||
        !body.scopes.every((s): s is string => typeof s === 'string')
      ) {
        return c.json(
          { error: 'INVALID_SCOPE', message: 'scopes must be a non-empty array of strings' },
          400,
        );
      }
      const normalized = [...new Set(body.scopes)];
      const invalid = normalized.filter((s) => !allowedScopes.has(s));
      if (invalid.length > 0) {
        return c.json(
          {
            error: 'INVALID_SCOPE',
            message: `Scope(s) not allowed on ${kind} tokens: ${invalid.join(', ')}. Allowed: ${[...allowedScopes].join(', ')}`,
          },
          400,
        );
      }
      scopes = normalized;
    } else if (kind === 'ai') {
      return c.json(
        { error: 'INVALID_SCOPE', message: 'AI assistant tokens need an explicit list of scopes' },
        400,
      );
    } else {
      scopes = [...DEFAULT_PAT_SCOPES];
    }

    const generated = await generatePersonalAccessToken();

    const userId = c.get('userId')!;
    const tokenRecord: PersonalAccessToken = {
      id: crypto.randomUUID(),
      userId,
      name,
      kind,
      tokenPrefix: generated.tokenPrefix,
      tokenHash: generated.tokenHash,
      scopes,
      lastUsedAt: null,
      expiresAt,
      createdAt: now,
      revokedAt: null,
    };

    await deps.storage.insertApiToken(tokenRecord);
    await recordAudit(c, 'token.create', `token:${tokenRecord.id}`, `Created PAT "${name}"`);

    return c.json(
      {
        token: sanitizeToken(tokenRecord),
        rawToken: generated.rawToken,
      },
      201,
    );
  });

  app.delete('/api/tokens/:id', requireAuthorized(['owner']), async (c) => {
    const id = c.req.param('id');
    const userId = c.get('userId')!;
    const revoked = await deps.storage.revokeApiToken(id, nowFn(), userId);
    if (!revoked) {
      return c.json({ error: 'NOT_FOUND', message: 'Token not found' }, 404);
    }
    await recordAudit(c, 'token.revoke', `token:${id}`, 'Personal access token revoked');
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // MCP (AI assistants)
  // ---------------------------------------------------------------------------

  app.get('/api/mcp/config', requireAuthorized(['owner']), async (c) => {
    return c.json({ config: await loadMcpConfig(deps.storage) });
  });

  app.patch('/api/mcp/config', requireAuthorized(['owner']), async (c) => {
    const body = await c.req.json().catch(() => null);
    const result = applyMcpConfigPatch(await loadMcpConfig(deps.storage), body);
    if ('error' in result) {
      return c.json({ error: 'INVALID_REQUEST', message: result.error }, 400);
    }
    const now = nowFn();
    await deps.storage.setSetting(MCP_CONFIG_SETTING_KEY, JSON.stringify(result.config), now);
    await recordAudit(
      c,
      'mcp.config',
      'mcp_config',
      `MCP ${result.config.enabled ? 'on' : 'off'}, ${result.config.perMinute}/min, ${result.config.perDay}/day`,
    );
    return c.json({ config: result.config });
  });

  // ---------------------------------------------------------------------------
  // Time zone (local days and times, used by AI answers)
  // ---------------------------------------------------------------------------

  app.get('/api/settings/time-zone', requireAuthorized(['owner']), async (c) => {
    return c.json({ timeZone: await loadTimeZone(deps.storage) });
  });

  app.patch('/api/settings/time-zone', requireAuthorized(['owner']), async (c) => {
    const body = (await c.req.json().catch(() => null)) as { timeZone?: unknown } | null;
    const timeZone = canonicalTimeZone(typeof body?.timeZone === 'string' ? body.timeZone.trim() : '');
    if (!timeZone) {
      return c.json(
        { error: 'INVALID_TIME_ZONE', message: 'timeZone must be an IANA time zone name, such as Europe/Berlin' },
        400,
      );
    }
    const now = nowFn();
    await deps.storage.setSetting(TIME_ZONE_SETTING_KEY, JSON.stringify(timeZone), now);
    await recordAudit(c, 'settings.time_zone', 'time_zone', `Time zone ${timeZone}`);
    return c.json({ timeZone });
  });

  app.all(MCP_PATH, requireAuthorized(), async (c) => {
    const config = await loadMcpConfig(deps.storage);
    if (!config.enabled) {
      return c.json({ error: 'NOT_FOUND', message: 'Not found' }, 404);
    }
    if (c.get('authType') !== 'pat' || c.get('patKind') !== 'ai') {
      return c.json(
        { error: 'AI_TOKEN_REQUIRED', message: 'The MCP endpoint needs an AI assistant token' },
        403,
      );
    }
    if (c.req.method !== 'POST') {
      c.header('Allow', 'POST');
      return c.json({ error: 'METHOD_NOT_ALLOWED', message: 'Use POST for MCP requests' }, 405);
    }

    const version = c.req.header('mcp-protocol-version');
    if (version !== undefined && !SUPPORTED_PROTOCOL_VERSIONS.includes(version)) {
      return c.json(
        { error: 'UNSUPPORTED_PROTOCOL_VERSION', message: 'Unsupported MCP-Protocol-Version' },
        400,
      );
    }
    // Browsers send Origin; a page on another site must not reach this endpoint.
    const origin = c.req.header('origin');
    if (origin !== undefined) {
      // Without PUBLIC_BASE_URL only the host counts: a proxy that ends TLS changes the scheme
      const allowed = publicOrigin
        ? origin === publicOrigin
        : hostOf(origin) === new URL(c.req.url).host;
      if (!allowed) {
        return c.json({ error: 'FORBIDDEN_ORIGIN', message: 'Origin not allowed' }, 403);
      }
    }
    const tooLarge = () =>
      c.body(errorBody(null, -32600, 'Request is larger than 64 KB'), 400, {
        'Content-Type': 'application/json',
      });
    if (Number(c.req.header('content-length') ?? 0) > MAX_MESSAGE_BYTES) return tooLarge();
    // Bodies without Content-Length are counted as they arrive, never read past the cap.
    const raw = await readBodyWithin(c.req.raw, MAX_MESSAGE_BYTES);
    if (raw === null) return tooLarge();
    await ensureDemoSeeded();

    const patId = c.get('patId') ?? '';
    const now = nowFn();
    const rateLimited = (retryAfterSec: number) => {
      const retryAfter = Math.max(1, retryAfterSec);
      // A JSON-RPC body, so the AI reads why and when to try again.
      return c.body(
        errorBody(
          requestId(raw),
          -32000,
          `Rate limit reached for this AI token; try again in ${retryAfter} s`,
        ),
        429,
        { 'Content-Type': 'application/json', 'Retry-After': String(retryAfter) },
      );
    };
    if (!isToolCall(raw)) {
      const other = await deps.storage.consumeRateLimit(
        `mcp:other:${patId}`,
        MCP_OTHER_CALLS_PER_MINUTE,
        60_000,
        now,
      );
      if (!other.allowed) return rateLimited(other.retryAfterSec);
    } else {
      const perMinute = await deps.storage.consumeRateLimit(
        `mcp:min:${patId}`,
        config.perMinute,
        60_000,
        now,
      );
      const limited = perMinute.allowed
        ? await deps.storage.consumeRateLimit(`mcp:day:${patId}`, config.perDay, 86_400_000, now)
        : perMinute;
      if (!limited.allowed) return rateLimited(limited.retryAfterSec);
    }

    // Only the read methods the tools need, so a tool cannot write even by mistake.
    const s = deps.storage;
    const storage: McpReadPort = {
      listVehicles: () => s.listVehicles(),
      getLatestSnapshot: (id) => s.getLatestSnapshot(id),
      listDrives: (id, q) => s.listDrives(id, q),
      listChargeSessions: (id, q) => s.listChargeSessions(id, q),
      listParkingSessions: (id, q) => s.listParkingSessions(id, q),
      listGeofences: () => s.listGeofences(),
      listDailyRangeEstimates: (id, q) => s.listDailyRangeEstimates(id, q),
    };
    const result = await handleMcpMessage(
      raw,
      {
        storage,
        scopes: new Set(c.get('patScopes') ?? []),
        timeZone: await loadTimeZone(deps.storage),
        now,
      },
      { serverVersion: MCP_SERVER_VERSION },
    );

    if (result.toolCall) {
      const { tool, car, from, to } = result.toolCall;
      const parts = [result.toolCall.invalid ? `invalid: ${tool}` : tool];
      if (car) parts.push(`car=${car}`);
      if (from || to) parts.push(`${from ?? ''}..${to ?? ''}`);
      await recordAudit(c, 'mcp.tool_call', `ai_token:${cleanText(c.get('patName')) ?? ''}`, parts.join(' '));
    }
    if (result.body === null) return c.body(null, 202);
    return c.body(result.body, result.status, { 'Content-Type': 'application/json' });
  });

  // ---------------------------------------------------------------------------
  // Location Privacy & Data Retention
  // ---------------------------------------------------------------------------

  app.get('/api/privacy', requireAuthorized(['owner']), async (c) => {
    const config = await loadPrivacyConfig(resolvedDeps);
    return c.json({ config });
  });

  app.patch('/api/privacy', requireAuthorized(['owner']), async (c) => {
    const body = (await c.req.json().catch(() => null)) as Partial<PrivacyConfig> | null;
    if (!body) {
      return c.json({ error: 'INVALID_BODY', message: 'JSON body required' }, 400);
    }

    const current = await loadPrivacyConfig(resolvedDeps);
    const updated: PrivacyConfig = {
      pauseLocationLogging:
        typeof body.pauseLocationLogging === 'boolean'
          ? body.pauseLocationLogging
          : current.pauseLocationLogging,
      retentionDays:
        body.retentionDays === null
          ? null
          : typeof body.retentionDays === 'number' &&
              Number.isFinite(body.retentionDays) &&
              body.retentionDays > 0
            ? Math.floor(body.retentionDays)
            : current.retentionDays,
    };

    const now = nowFn();
    await deps.storage.setSetting(PRIVACY_CONFIG_SETTING_KEY, JSON.stringify(updated), now);
    await recordAudit(
      c,
      'privacy.update',
      'privacy_config',
      `pauseLocationLogging=${updated.pauseLocationLogging}, retentionDays=${updated.retentionDays ?? 'unlimited'}`,
    );
    return c.json({ config: updated });
  });

  app.post('/api/privacy/prune', requireAuthorized(['owner']), async (c) => {
    const body = (await c.req.json().catch(() => null)) as { retentionDays?: number } | null;
    const saved = await loadPrivacyConfig(resolvedDeps);
    const days =
      typeof body?.retentionDays === 'number' &&
      Number.isFinite(body.retentionDays) &&
      body.retentionDays > 0
        ? Math.floor(body.retentionDays)
        : saved.retentionDays;

    if (!days || days <= 0) {
      return c.json(
        {
          error: 'INVALID_RETENTION',
          message: 'A positive retentionDays value is required to prune telemetry',
        },
        400,
      );
    }

    const now = nowFn();
    const cutoffIso = new Date(now - days * 86_400_000).toISOString();
    const result = await deps.storage.pruneTelemetryBefore(cutoffIso);

    await recordAudit(
      c,
      'privacy.prune',
      'telemetry',
      `Pruned before ${cutoffIso}: ${result.deletedSnapshots} snapshots, ${result.deletedPositions} positions`,
    );

    return c.json({
      deletedSnapshots: result.deletedSnapshots,
      deletedPositions: result.deletedPositions,
      cutoffIso,
    });
  });

  // ---------------------------------------------------------------------------
  // WP-20: Auto-Tag Rules & Batch Drive Retagging
  // ---------------------------------------------------------------------------

  app.get('/api/auto-tag-rules', requireAuthorized(['owner']), async (c) => {
    const rules = await deps.storage.listAutoTagRules();
    return c.json({ rules });
  });

  app.post('/api/auto-tag-rules', requireAuthorized(['owner']), async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      id?: string;
      name?: string;
      tag?: string;
      startGeofenceId?: string | null;
      endGeofenceId?: string | null;
      daysOfWeek?: number[] | null;
      startHour?: number | null;
      endHour?: number | null;
      priority?: number;
      enabled?: boolean;
    } | null;

    const name = body?.name?.trim();
    const tag = body?.tag;
    if (!name || name.length > 120 || (tag !== 'business' && tag !== 'private')) {
      return c.json(
        { error: 'INVALID_RULE', message: 'name (<=120 chars) and tag ("business" | "private") are required' },
        400,
      );
    }

    if (body?.startHour !== undefined && body.startHour !== null) {
      if (!Number.isInteger(body.startHour) || body.startHour < 0 || body.startHour > 23) {
        return c.json({ error: 'INVALID_RULE', message: 'startHour must be an integer 0-23' }, 400);
      }
    }
    if (body?.endHour !== undefined && body.endHour !== null) {
      if (!Number.isInteger(body.endHour) || body.endHour < 0 || body.endHour > 23) {
        return c.json({ error: 'INVALID_RULE', message: 'endHour must be an integer 0-23' }, 400);
      }
    }
    let dedupedRuleDays: number[] | null = null;
    if (body?.daysOfWeek !== undefined && body.daysOfWeek !== null) {
      if (
        !Array.isArray(body.daysOfWeek) ||
        body.daysOfWeek.length > 7 ||
        body.daysOfWeek.some((d) => !Number.isInteger(d) || d < 0 || d > 6)
      ) {
        return c.json(
          { error: 'INVALID_RULE', message: 'daysOfWeek must be an array of at most 7 integers (0-6)' },
          400,
        );
      }
      dedupedRuleDays = Array.from(new Set(body.daysOfWeek));
    }

    const now = nowFn();
    const rule: AutoTagRule = {
      id: body?.id?.trim() || crypto.randomUUID(),
      name,
      tag,
      startGeofenceId: body?.startGeofenceId ?? null,
      endGeofenceId: body?.endGeofenceId ?? null,
      daysOfWeek: dedupedRuleDays,
      startHour: body?.startHour ?? null,
      endHour: body?.endHour ?? null,
      priority: typeof body?.priority === 'number' && Number.isFinite(body.priority) ? Math.floor(body.priority) : 0,
      enabled: body?.enabled !== false,
      createdAt: now,
      updatedAt: now,
    };

    await deps.storage.upsertAutoTagRule(rule);
    await recordAudit(c, 'auto_tag_rule.upsert', `rule:${rule.id}`, `${rule.name} -> ${rule.tag}`);
    return c.json({ rule }, 201);
  });

  app.delete('/api/auto-tag-rules/:id', requireAuthorized(['owner']), async (c) => {
    const id = c.req.param('id');
    await deps.storage.deleteAutoTagRule(id);
    await recordAudit(c, 'auto_tag_rule.delete', `rule:${id}`);
    return c.json({ ok: true });
  });

  app.post('/api/vehicles/:id/drives/retag', requireAuthorized(['owner']), async (c) => {
    const id = c.req.param('id');
    const vehicle = await deps.storage.getVehicle(id);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    // [MED-03] Cap batch retagging to 500 drives per call to stay within Worker execution limits
    const RETAG_BATCH_LIMIT = 500;
    const [rawUntaggedDrives, geofences, rules] = await Promise.all([
      deps.storage.listDrives(id, { tag: 'untagged', limit: RETAG_BATCH_LIMIT + 1 }),
      deps.storage.listGeofences(),
      deps.storage.listAutoTagRules(),
    ]);
    const hasMore = rawUntaggedDrives.length > RETAG_BATCH_LIMIT;
    const untaggedDrives = hasMore ? rawUntaggedDrives.slice(0, RETAG_BATCH_LIMIT) : rawUntaggedDrives;

    let updatedCount = 0;
    for (const drive of untaggedDrives) {
      const match = evaluateAutoTagRules(drive, geofences, rules);
      if (match) {
        await deps.storage.updateDriveLogbook(drive.id, { tag: match.tag });
        updatedCount += 1;
      }
    }

    await recordAudit(c, 'drives.retag', `vehicle:${id}`, `Auto-tagged ${updatedCount} drives`);
    return c.json({ updatedCount, hasMore });
  });

  // ---------------------------------------------------------------------------
  // WP-21: Advanced Trip Analytics (Road Trips, Efficiency Matrix, Sentry Cost)
  // ---------------------------------------------------------------------------

  app.get(
    '/api/vehicles/:id/analytics/advanced',
    requireAuthorized(),
    requirePatScope('read:drives'),
    requirePatScope('read:charges'),
    async (c) => {
      const id = c.req.param('id');
      const vehicle = await deps.storage.getVehicle(id);
      if (!vehicle) {
        return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
      }

      const [drives, charges, parkingSessions, geofences] = await Promise.all([
        deps.storage.listDrives(id, { limit: 10_000 }),
        deps.storage.listChargeSessions(id, { limit: 10_000 }),
        deps.storage.listParkingSessions(id, { limit: 5_000 }),
        deps.storage.listGeofences(),
      ]);

      let totalChargedKwh = 0;
      let totalChargingCost = 0;
      let currency = 'EUR';
      for (const ch of charges) {
        if (ch.cost != null && ch.cost >= 0 && ch.energyAddedKwh > 0) {
          totalChargedKwh += ch.energyAddedKwh;
          totalChargingCost += ch.cost;
          if (ch.currency) currency = ch.currency;
        }
      }
      const weightedCostPerKwh = totalChargedKwh > 0 ? totalChargingCost / totalChargedKwh : 0.3;

      const roadTrips = groupRoadTrips(drives, charges);
      const efficiencyMatrix = computeEfficiencyMatrix(drives);
      const sentryCost = computeSentryCostReport(
        parkingSessions,
        geofences,
        weightedCostPerKwh,
        currency,
        vehicle.nominalBatteryCapacityKwh ?? 75,
      );

      return c.json({ roadTrips, efficiencyMatrix, sentryCost });
    },
  );

  // ---------------------------------------------------------------------------
  // WP-22: Maintenance Tracker & Total Cost of Ownership (TCO)
  // ---------------------------------------------------------------------------

  app.get(
    '/api/vehicles/:id/maintenance',
    requireAuthorized(),
    requirePatScope('read:charges'),
    async (c) => {
      const id = c.req.param('id');
      const vehicle = await deps.storage.getVehicle(id);
      if (!vehicle) {
        return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
      }

      const [records, rawReminders] = await Promise.all([
        deps.storage.listMaintenanceRecords(id),
        deps.storage.listMaintenanceReminders(id),
      ]);

      const reminders = evaluateMaintenanceReminders(
        rawReminders,
        vehicle.odometerKm ?? 0,
        nowFn(),
      );

      return c.json({ records, reminders });
    },
  );

  app.post('/api/vehicles/:id/maintenance/records', requireAuthorized(['owner']), async (c) => {
    const vehicleId = c.req.param('id');
    const vehicle = await deps.storage.getVehicle(vehicleId);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    const body = (await c.req.json().catch(() => null)) as {
      id?: string;
      category?: string;
      title?: string;
      performedAt?: number | string;
      odometerKm?: number | null;
      cost?: number;
      currency?: string;
      notes?: string | null;
      invoiceNumber?: string | null;
    } | null;

    const title = body?.title?.trim();
    const category = body?.category ?? 'other';
    const cost = body?.cost;
    if (
      !title ||
      title.length > 120 ||
      !VALID_MAINTENANCE_CATEGORIES.has(category) ||
      typeof cost !== 'number' ||
      !Number.isFinite(cost) ||
      cost < 0
    ) {
      return c.json(
        { error: 'INVALID_RECORD', message: 'Valid title (<=120 chars), category, and non-negative cost are required' },
        400,
      );
    }

    if (
      body?.odometerKm !== undefined &&
      body.odometerKm !== null &&
      (typeof body.odometerKm !== 'number' || !Number.isFinite(body.odometerKm) || body.odometerKm < 0)
    ) {
      return c.json(
        { error: 'INVALID_RECORD', message: 'odometerKm must be a non-negative finite number' },
        400,
      );
    }
    if (body?.notes !== undefined && body.notes !== null && (typeof body.notes !== 'string' || body.notes.length > 2000)) {
      return c.json({ error: 'INVALID_RECORD', message: 'notes must be at most 2000 characters' }, 400);
    }
    if (
      body?.invoiceNumber !== undefined &&
      body.invoiceNumber !== null &&
      (typeof body.invoiceNumber !== 'string' || body.invoiceNumber.length > 64)
    ) {
      return c.json(
        { error: 'INVALID_RECORD', message: 'invoiceNumber must be at most 64 characters' },
        400,
      );
    }

    const now = nowFn();
    const performedAt =
      typeof body?.performedAt === 'number' && Number.isFinite(body.performedAt)
        ? body.performedAt
        : typeof body?.performedAt === 'string' && Number.isFinite(Date.parse(body.performedAt))
          ? Date.parse(body.performedAt)
          : now;

    // [HIGH-01] Always generate fresh UUID on POST to prevent cross-vehicle IDOR overwrite
    const record: MaintenanceRecord = {
      id: crypto.randomUUID(),
      vehicleId,
      category: category as MaintenanceCategory,
      title,
      performedAt,
      odometerKm: typeof body?.odometerKm === 'number' ? body.odometerKm : null,
      cost,
      currency: (body?.currency?.trim().toUpperCase().slice(0, 8)) || 'EUR',
      notes: body?.notes ?? null,
      invoiceNumber: body?.invoiceNumber ?? null,
      createdAt: now,
      updatedAt: now,
    };

    await deps.storage.upsertMaintenanceRecord(record);
    await recordAudit(c, 'maintenance.record_upsert', `record:${record.id}`, `${record.title} (${record.cost} ${record.currency})`);
    return c.json({ record }, 201);
  });

  app.delete(
    '/api/vehicles/:id/maintenance/records/:recordId',
    requireAuthorized(['owner']),
    async (c) => {
      const vehicleId = c.req.param('id');
      const recordId = c.req.param('recordId');
      const deleted = await deps.storage.deleteMaintenanceRecord(recordId, vehicleId);
      if (!deleted) {
        return c.json({ error: 'NOT_FOUND', message: 'Maintenance record not found' }, 404);
      }
      await recordAudit(c, 'maintenance.record_delete', `record:${recordId}`, `Vehicle ${vehicleId}`);
      return c.json({ ok: true });
    },
  );

  app.post('/api/vehicles/:id/maintenance/reminders', requireAuthorized(['owner']), async (c) => {
    const vehicleId = c.req.param('id');
    const vehicle = await deps.storage.getVehicle(vehicleId);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    const body = (await c.req.json().catch(() => null)) as {
      id?: string;
      category?: string;
      title?: string;
      intervalKm?: number | null;
      intervalDays?: number | null;
      lastDoneOdometerKm?: number | null;
      lastDoneAt?: number | null;
      enabled?: boolean;
    } | null;

    const title = body?.title?.trim();
    const category = body?.category ?? 'other';
    if (!title || title.length > 120 || !VALID_MAINTENANCE_CATEGORIES.has(category)) {
      return c.json(
        { error: 'INVALID_REMINDER', message: 'Valid title (<=120 chars) and category are required' },
        400,
      );
    }

    if (
      (body?.intervalKm !== undefined &&
        body.intervalKm !== null &&
        (typeof body.intervalKm !== 'number' || !Number.isFinite(body.intervalKm) || body.intervalKm < 0)) ||
      (body?.intervalDays !== undefined &&
        body.intervalDays !== null &&
        (typeof body.intervalDays !== 'number' || !Number.isFinite(body.intervalDays) || body.intervalDays < 0)) ||
      (body?.lastDoneOdometerKm !== undefined &&
        body.lastDoneOdometerKm !== null &&
        (typeof body.lastDoneOdometerKm !== 'number' ||
          !Number.isFinite(body.lastDoneOdometerKm) ||
          body.lastDoneOdometerKm < 0)) ||
      (body?.lastDoneAt !== undefined &&
        body.lastDoneAt !== null &&
        (typeof body.lastDoneAt !== 'number' || !Number.isFinite(body.lastDoneAt) || body.lastDoneAt < 0))
    ) {
      return c.json(
        { error: 'INVALID_REMINDER', message: 'Numeric reminder fields must be non-negative finite numbers' },
        400,
      );
    }

    const now = nowFn();
    // [HIGH-01] Always generate fresh UUID on POST to prevent cross-vehicle IDOR overwrite
    const reminder: MaintenanceReminder = {
      id: crypto.randomUUID(),
      vehicleId,
      category: category as MaintenanceCategory,
      title,
      intervalKm: typeof body?.intervalKm === 'number' && body.intervalKm > 0 ? body.intervalKm : null,
      intervalDays:
        typeof body?.intervalDays === 'number' && body.intervalDays > 0 ? body.intervalDays : null,
      lastDoneOdometerKm:
        typeof body?.lastDoneOdometerKm === 'number' ? body.lastDoneOdometerKm : null,
      lastDoneAt: typeof body?.lastDoneAt === 'number' ? body.lastDoneAt : null,
      enabled: body?.enabled !== false,
      createdAt: now,
      updatedAt: now,
    };

    await deps.storage.upsertMaintenanceReminder(reminder);
    await recordAudit(c, 'maintenance.reminder_upsert', `reminder:${reminder.id}`, reminder.title);
    return c.json({ reminder }, 201);
  });

  app.delete(
    '/api/vehicles/:id/maintenance/reminders/:reminderId',
    requireAuthorized(['owner']),
    async (c) => {
      const vehicleId = c.req.param('id');
      const reminderId = c.req.param('reminderId');
      const deleted = await deps.storage.deleteMaintenanceReminder(reminderId, vehicleId);
      if (!deleted) {
        return c.json({ error: 'NOT_FOUND', message: 'Maintenance reminder not found' }, 404);
      }
      await recordAudit(c, 'maintenance.reminder_delete', `reminder:${reminderId}`, `Vehicle ${vehicleId}`);
      return c.json({ ok: true });
    },
  );

  app.get(
    '/api/vehicles/:id/tco',
    requireAuthorized(),
    requirePatScope('read:charges'),
    async (c) => {
      const id = c.req.param('id');
      const vehicle = await deps.storage.getVehicle(id);
      if (!vehicle) {
        return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
      }

      const [drives, charges, maintenanceRecords] = await Promise.all([
        deps.storage.listDrives(id, { limit: 10_000 }),
        deps.storage.listChargeSessions(id, { limit: 10_000 }),
        deps.storage.listMaintenanceRecords(id),
      ]);

      const iceParam = c.req.query('iceLitersPer100Km');
      const fuelParam = c.req.query('fuelPricePerLiter');
      const currencyParam = c.req.query('currency')?.trim().toUpperCase().slice(0, 8);

      const iceLitersPer100Km = iceParam && Number.isFinite(Number(iceParam)) ? Number(iceParam) : undefined;
      const fuelPricePerLiter = fuelParam && Number.isFinite(Number(fuelParam)) ? Number(fuelParam) : undefined;

      const report = computeTcoReport({
        vehicle,
        drives,
        charges,
        maintenanceRecords,
        iceLitersPer100Km,
        fuelPricePerLiter,
        currency: currencyParam || undefined,
      });

      return c.json(report);
    },
  );

  // ---------------------------------------------------------------------------
  // WP-23: Privacy-Safe Expiring Share Links & Year in Review + Heatmap
  // ---------------------------------------------------------------------------

  function sanitizeShareLink(link: ShareLink) {
    return {
      id: link.id,
      vehicleId: link.vehicleId,
      createdByUserId: link.createdByUserId,
      label: link.label,
      tokenPrefix: link.tokenPrefix,
      fuzzHomeRadiusM: link.fuzzHomeRadiusM,
      expiresAt: link.expiresAt,
      revokedAt: link.revokedAt,
      createdAt: link.createdAt,
    };
  }

  app.get('/api/vehicles/:id/share-links', requireAuthorized(['owner']), async (c) => {
    const vehicleId = c.req.param('id');
    const links = await deps.storage.listShareLinks(vehicleId);
    return c.json({ links: links.map(sanitizeShareLink) });
  });

  app.post('/api/vehicles/:id/share-links', requireAuthorized(['owner']), async (c) => {
    const vehicleId = c.req.param('id');
    const vehicle = await deps.storage.getVehicle(vehicleId);
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }

    const body = (await c.req.json().catch(() => null)) as {
      label?: string;
      expiresInHours?: number;
      fuzzHomeRadiusM?: number;
    } | null;

    const rawHours = body?.expiresInHours ?? 2;
    const rawFuzz = body?.fuzzHomeRadiusM ?? 500;

    if (typeof rawHours !== 'number' || !Number.isFinite(rawHours) || rawHours < 1 || rawHours > 168) {
      return c.json(
        { error: 'INVALID_SHARE_LINK', message: 'expiresInHours must be between 1 and 168' },
        400,
      );
    }
    if (typeof rawFuzz !== 'number' || !Number.isFinite(rawFuzz) || rawFuzz < 0 || rawFuzz > 5000) {
      return c.json(
        { error: 'INVALID_SHARE_LINK', message: 'fuzzHomeRadiusM must be between 0 and 5000' },
        400,
      );
    }

    const now = nowFn();
    const randomBytes = crypto.getRandomValues(new Uint8Array(24));
    const rawToken = `ot_shr_${bytesToHex(randomBytes)}`;
    const tokenPrefix = rawToken.slice(0, 15);
    const tokenHash = await hashToken(rawToken);

    const linkLabel = (body?.label?.trim() || `${vehicle.displayName} Live Share`).slice(0, 120);
    const link: ShareLink = {
      id: crypto.randomUUID(),
      vehicleId,
      createdByUserId: c.get('userId')!,
      label: linkLabel,
      tokenPrefix,
      tokenHash,
      fuzzHomeRadiusM: Math.round(rawFuzz),
      expiresAt: now + Math.round(rawHours * 3_600_000),
      revokedAt: null,
      createdAt: now,
    };

    await deps.storage.insertShareLink(link);
    await recordAudit(c, 'share.create', `share:${link.id}`, `Vehicle ${vehicleId} (${rawHours}h)`);

    return c.json(
      {
        link: sanitizeShareLink(link),
        rawToken,
        sharePath: `/#share/${rawToken}`,
      },
      201,
    );
  });

  app.delete('/api/vehicles/:id/share-links/:linkId', requireAuthorized(['owner']), async (c) => {
    const vehicleId = c.req.param('id');
    const linkId = c.req.param('linkId');
    const revoked = await deps.storage.revokeShareLink(linkId, nowFn(), vehicleId);
    if (!revoked) {
      return c.json({ error: 'NOT_FOUND', message: 'Share link not found' }, 404);
    }
    await recordAudit(c, 'share.revoke', `share:${linkId}`, `Vehicle ${vehicleId}`);
    return c.json({ ok: true });
  });

  // Public, rate-limited, strictly privacy-scoped live share endpoint
  app.get('/api/share/:token', async (c) => {
    const now = nowFn();
    const ip = getClientIp(c, runtime, trustProxy);
    const rl = await deps.storage.consumeRateLimit(`share:${ip}`, 30, 60_000, now);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'RATE_LIMITED', message: 'Too many requests' }, 429);
    }

    const rawToken = c.req.param('token');
    if (!rawToken || !/^ot_shr_[0-9a-f]{48}$/.test(rawToken)) {
      return c.json({ error: 'NOT_FOUND', message: 'Share link not found or expired' }, 404);
    }

    const tokenHash = await hashToken(rawToken);
    const link = await deps.storage.getShareLinkByHash(tokenHash);
    if (!link || link.revokedAt !== null || link.expiresAt <= now) {
      return c.json({ error: 'NOT_FOUND', message: 'Share link not found or expired' }, 404);
    }

    const [vehicle, latestSnapshot, geofences] = await Promise.all([
      deps.storage.getVehicle(link.vehicleId),
      deps.storage.getLatestSnapshot(link.vehicleId),
      deps.storage.listGeofences(),
    ]);

    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Share link not found or expired' }, 404);
    }

    const fuzzedLoc = fuzzCoordinatesNearGeofences(
      latestSnapshot?.location?.latitude,
      latestSnapshot?.location?.longitude,
      geofences,
      link.fuzzHomeRadiusM,
    );

    return c.json({
      label: link.label,
      expiresAt: link.expiresAt,
      vehicle: {
        displayName: vehicle.displayName,
        make: vehicle.make,
        model: vehicle.model ?? null,
        color: vehicle.color ?? null,
        state: vehicle.state,
      },
      telemetry: {
        timestamp: latestSnapshot?.timestamp ?? vehicle.lastSeenAt ?? null,
        soc: latestSnapshot?.battery?.soc ?? null,
        rangeKm: latestSnapshot?.battery?.rangeKm ?? null,
        speedKmh: latestSnapshot?.drive?.speedKmh ?? null,
        location: {
          latitude: fuzzedLoc.latitude,
          longitude: fuzzedLoc.longitude,
          fuzzed: fuzzedLoc.fuzzed,
        },
      },
    });
  });

  app.get(
    '/api/vehicles/:id/year-review',
    requireAuthorized(),
    requirePatScope('read:drives'),
    requirePatScope('read:charges'),
    async (c) => {
      const id = c.req.param('id');
      const vehicle = await deps.storage.getVehicle(id);
      if (!vehicle) {
        return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
      }

      const yearParam = c.req.query('year');
      const currentYear = new Date(nowFn()).getUTCFullYear();
      const parsedYear = yearParam ? Number(yearParam) : currentYear;
      const year =
        Number.isInteger(parsedYear) && parsedYear >= 2008 && parsedYear <= 2100
          ? parsedYear
          : currentYear;

      const yearStart = Date.UTC(year, 0, 1, 0, 0, 0, 0);
      const yearEnd = Date.UTC(year + 1, 0, 1, 0, 0, 0, 0);

      const [drives, charges, positions] = await Promise.all([
        deps.storage.listDrives(id, { from: yearStart, to: yearEnd, limit: 10_000 }),
        deps.storage.listChargeSessions(id, { from: yearStart, to: yearEnd, limit: 10_000 }),
        deps.storage.listPositionsForYear(id, yearStart, yearEnd, 1500),
      ]);

      const roadTrips = groupRoadTrips(drives, charges);
      const review = computeYearInReview({
        vehicle,
        year,
        drives,
        charges,
        roadTrips,
      });

      const heatmapPoints = positions.map((p) => ({ lat: p.latitude, lon: p.longitude }));

      return c.json({ review, heatmapPoints });
    },
  );

  // ---------------------------------------------------------------------------
  // WP-24: Weekly/Monthly Digests & Solar Charging Correlation
  // ---------------------------------------------------------------------------

  app.get('/api/digests/config', requireAuthorized(['owner']), async (c) => {
    const config = await loadDigestConfig(deps);
    return c.json({ config });
  });

  app.patch('/api/digests/config', requireAuthorized(['owner']), async (c) => {
    const body = (await c.req.json().catch(() => null)) as Partial<DigestConfig> | null;
    if (!body) {
      return c.json({ error: 'INVALID_BODY', message: 'JSON body required' }, 400);
    }

    const current = await loadDigestConfig(deps);
    const updated: DigestConfig = {
      enabled: typeof body.enabled === 'boolean' ? body.enabled : current.enabled,
      cadence:
        body.cadence === 'weekly' || body.cadence === 'monthly' ? body.cadence : current.cadence,
      lastSentAt: current.lastSentAt,
    };

    const now = nowFn();
    await deps.storage.setSetting(DIGEST_CONFIG_SETTING_KEY, JSON.stringify(updated), now);
    await recordAudit(
      c,
      'digest.config_update',
      'digests_config',
      `enabled=${updated.enabled}, cadence=${updated.cadence}`,
    );
    return c.json({ config: updated });
  });

  app.post('/api/digests/send', requireAuthorized(['owner']), async (c) => {
    const now = nowFn();
    // [MED-06] Rate-limit outbound digest sends to 5 req/min
    const rl = await deps.storage.consumeRateLimit('digest:send', 5, 60_000, now);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'RATE_LIMITED', message: 'Too many digest requests' }, 429);
    }
    const config = await loadDigestConfig(deps);
    const { digests, delivered } = await sendDigest(resolvedDeps, config, now);
    await markDigestSent(deps, now);
    await recordAudit(
      c,
      'digest.send',
      'digests',
      `Sent ${digests.length} vehicle digest(s); delivered=${delivered.join(',') || 'none'}`,
    );

    return c.json({ ok: true, digests, delivered });
  });

  return app;
}
