import {
  errorForLog,
  redactVins,
  CostGovernor,
  GitHubOAuthProvider,
  GoogleOAuthProvider,
  IdentityProviderRegistry,
  ProviderRegistry,
  hashToken,
  verifySessionToken,
  type CacheAdapter,
  type RealtimeMessage,
  type RealtimePublisher,
  type SessionPayload,
  isUsableProductionSecret,
  SHARED_SECRET_WARNING,
} from '@opentelematics/core';
import { SimulatorProvider } from '@opentelematics/provider-simulator';
import {
  createApp,
  loadPrivacyConfig,
  loadTeslaProviderFromStorage,
  loadBmwProviderFromStorage,
  loadHyundaiProvidersFromStorage,
  loadVolvoProviderFromStorage,
  isDisabledDemoUser,
  EventHub,
  pollVehicleIfDue,
  runScheduledDigest,
  ensureUniqueVehicleNames,
  normalizePublicOrigin,
  seedDemoData,
  type ServerDeps,
} from '@opentelematics/server';
import {
  D1SqlDriver,
  SqliteStorageAdapter,
  runMigrations,
  type D1DatabaseLike,
} from '@opentelematics/storage';
import { LIVE_FEED_NAME, VehicleDurableObject } from './vehicle-do.js';

export { VehicleDurableObject };

export interface CloudflareEnv {
  DB: D1Database;
  CONFIG_KV?: KVNamespace;
  VEHICLE_DO?: DurableObjectNamespace;
  ASSETS?: Fetcher;
  DEMO_MODE?: string;
  ENCRYPTION_KEY?: string;
  SESSION_SECRET?: string;
  SETUP_TOKEN?: string;
  MFA_ISSUER?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  ALLOWED_OAUTH_EMAILS?: string;
  PUBLIC_BASE_URL?: string;
}

const PRIVACY_LAST_PRUNED_KEY = 'privacy.last_pruned_at';
const ONE_DAY_MS = 86_400_000;

class MissingSecretsError extends Error {
  constructor() {
    super('ENCRYPTION_KEY and SESSION_SECRET must be set to random values of at least 32 characters via wrangler secret put');
    this.name = 'MissingSecretsError';
  }
}

/**
 * Config-only KV cache adapter. Never used for telemetry writes (CF Free Tier safe).
 */
class KvConfigCache implements CacheAdapter {
  constructor(private readonly kv: KVNamespace) {}

  async get<T = unknown>(key: string): Promise<T | null> {
    const raw = await this.kv.get(key, 'text');
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async set<T = unknown>(key: string, value: T, ttlSec?: number): Promise<void> {
    const opts = ttlSec && ttlSec > 0 ? { expirationTtl: Math.max(60, Math.floor(ttlSec)) } : undefined;
    await this.kv.put(key, JSON.stringify(value), opts);
  }

  async delete(key: string): Promise<void> {
    await this.kv.delete(key);
  }
}

class DurableObjectRealtimePublisher implements RealtimePublisher {
  constructor(private readonly namespace: DurableObjectNamespace) {}

  async publish(vehicleId: string, message: RealtimeMessage): Promise<void> {
    const id = this.namespace.idFromName(vehicleId);
    const stub = this.namespace.get(id);
    await stub.fetch('https://vehicle-do/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
    });
  }
}

const EVENTS_WS_PATH = '/api/events/ws';

/**
 * Sends events to the live-feed Durable Object. The cron and each request run in separate
 * isolates, so dashboards cannot be reached through memory.
 */
function createLiveEventHub(
  namespace: DurableObjectNamespace,
  ctx: Pick<ExecutionContext, 'waitUntil'>,
): EventHub {
  const hub = new EventHub();
  // One after another, so events arrive in order
  let queue: Promise<unknown> = Promise.resolve();
  hub.subscribe((event) => {
    queue = queue
      .then(() =>
        namespace.get(namespace.idFromName(LIVE_FEED_NAME)).fetch('https://vehicle-do/relay', {
          method: 'POST',
          body: JSON.stringify(event),
        }),
      )
      .catch((err) => console.error('[opentelematics] Live update failed:', errorForLog(err)));
    ctx.waitUntil(queue);
  });
  return hub;
}

/** `expSec` is when the Durable Object must drop the connection. */
function connectWebSocket(
  namespace: DurableObjectNamespace,
  name: string,
  request: Request,
  expSec: number,
): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.set('X-OT-Auth-Exp', String(expSec));
  return namespace
    .get(namespace.idFromName(name))
    .fetch(new Request('https://vehicle-do/ws', { method: request.method, headers }));
}

const migrationPromises = new WeakMap<object, Promise<void>>();
let sharedSimulator: SimulatorProvider | null = null;

function resolveSecrets(env: CloudflareEnv): { encryptionKey: string; sessionSecret: string } {
  const demoMode = env.DEMO_MODE === 'true';
  const enc = env.ENCRYPTION_KEY?.trim() ?? '';
  const sess = env.SESSION_SECRET?.trim() ?? '';

  if (!demoMode && (!isUsableProductionSecret(enc) || !isUsableProductionSecret(sess))) {
    throw new MissingSecretsError();
  }

  return {
    encryptionKey: enc || 'demo-ephemeral-encryption-key-not-for-production',
    sessionSecret: sess || 'demo-ephemeral-session-secret-not-for-production',
  };
}

interface ProviderLoadFlags {
  loadTesla?: boolean;
  loadVolvo?: boolean;
  loadBmw?: boolean;
  loadHyundai?: boolean;
}

const ALL_PROVIDERS: ProviderLoadFlags = {
  loadTesla: true,
  loadVolvo: true,
  loadBmw: true,
  loadHyundai: true,
};

function getProviderLoadFlags(pathname: string): ProviderLoadFlags {
  if (/^\/api\/vehicles\/[^/]+\/poll$/.test(pathname) || pathname === '/api/budget' || pathname.startsWith('/api/polling')) {
    return ALL_PROVIDERS;
  }
  return {
    loadTesla: pathname.startsWith('/api/onboarding/tesla/'),
    loadVolvo: pathname.startsWith('/api/onboarding/volvo/'),
    loadBmw: pathname.startsWith('/api/onboarding/bmw/'),
    loadHyundai: pathname.startsWith('/api/onboarding/hyundai/'),
  };
}

async function buildDeps(
  env: CloudflareEnv,
  opts: ProviderLoadFlags = {},
): Promise<ServerDeps> {
  const { encryptionKey, sessionSecret } = resolveSecrets(env);
  const driver = new D1SqlDriver(env.DB as unknown as D1DatabaseLike);

  if (env.DB && typeof env.DB === 'object') {
    let promise = migrationPromises.get(env.DB);
    if (!promise) {
      if (encryptionKey === sessionSecret) console.warn(SHARED_SECRET_WARNING);
      promise = runMigrations(driver)
        // One-time rename of duplicate car names; a no-op after the first run.
        .then(() =>
          // Duplicate names are a nuisance, not a reason to refuse every request
          ensureUniqueVehicleNames(new SqliteStorageAdapter(driver)).catch((err) =>
            console.error('[opentelematics] Renaming duplicate cars failed:', errorForLog(err)),
          ),
        )
        .then(() => undefined)
        .catch((err) => {
          migrationPromises.delete(env.DB);
          throw err;
        });
      migrationPromises.set(env.DB, promise);
    }
    await promise;
  }

  const storage = new SqliteStorageAdapter(driver);
  const demoMode = env.DEMO_MODE === 'true';

  const providers = new ProviderRegistry();
  let simulator: SimulatorProvider | undefined;
  if (demoMode) {
    if (!sharedSimulator) {
      sharedSimulator = new SimulatorProvider();
    }
    simulator = sharedSimulator;
    providers.register(simulator);
  }

  // [NEW-1, L-4] Lazily load external OEM providers per route ONLY when needed
  if (opts.loadTesla) {
    try {
      const teslaProvider = await loadTeslaProviderFromStorage(storage, encryptionKey);
      if (teslaProvider) {
        providers.register(teslaProvider);
      }
    } catch (err) {
      console.warn('[opentelematics] Failed to load stored Tesla provider:', errorForLog(err));
    }
  }
  if (opts.loadVolvo) {
    try {
      const volvoProvider = await loadVolvoProviderFromStorage(storage, encryptionKey);
      if (volvoProvider) {
        providers.register(volvoProvider);
      }
    } catch (err) {
      console.warn('[opentelematics] Failed to load stored Volvo provider:', errorForLog(err));
    }
  }

  if (opts.loadBmw) {
    try {
      const bmwProvider = await loadBmwProviderFromStorage(storage, encryptionKey);
      if (bmwProvider) {
        providers.register(bmwProvider);
      }
    } catch (err) {
      console.warn('[opentelematics] Failed to load stored BMW provider:', errorForLog(err));
    }
  }

  if (opts.loadHyundai) {
    try {
      for (const provider of await loadHyundaiProvidersFromStorage(storage, encryptionKey)) {
        providers.register(provider);
      }
    } catch (err) {
      console.warn('[opentelematics] Failed to load stored Hyundai/Kia providers:', errorForLog(err));
    }
  }

  const identityProviders = new IdentityProviderRegistry();
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    identityProviders.register(
      new GoogleOAuthProvider({
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
      }),
    );
  }
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    identityProviders.register(
      new GitHubOAuthProvider({
        clientId: env.GITHUB_CLIENT_ID,
        clientSecret: env.GITHUB_CLIENT_SECRET,
      }),
    );
  }

  const allowedOAuthEmails = env.ALLOWED_OAUTH_EMAILS
    ? env.ALLOWED_OAUTH_EMAILS.split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    : [];

  return {
    storage,
    providers,
    identityProviders,
    cache: env.CONFIG_KV ? new KvConfigCache(env.CONFIG_KV) : undefined,
    realtime: env.VEHICLE_DO ? new DurableObjectRealtimePublisher(env.VEHICLE_DO) : undefined,
    costGovernor: new CostGovernor(),
    encryptionKey,
    sessionSecret,
    demoMode,
    simulator,
    runtime: 'cloudflare',
    mfaIssuer: env.MFA_ISSUER ?? 'OpenTelematics',
    allowedOAuthEmails,
    publicOrigin: env.PUBLIC_BASE_URL?.trim() || undefined,
    setupToken: env.SETUP_TOKEN?.trim() || undefined,
  };
}

function extractWsBearerToken(request: Request): string | null {
  const auth = request.headers.get('Authorization') ?? request.headers.get('authorization');
  return /^bearer\s+(\S+)\s*$/i.exec(auth ?? '')?.[1] ?? null;
}

/** Longest a WebSocket stays open: access is only checked on connect, so revoked tokens drop out in time. */
const MAX_WS_AGE_SEC = 3600;

type WsAuthResult = { ok: true; expSec: number } | { ok: false; response: Response };

async function authorizeWebSocket(
  request: Request,
  url: URL,
  deps: ServerDeps,
): Promise<WsAuthResult> {
  const now = Date.now();
  const latestExp = Math.floor(now / 1000) + MAX_WS_AGE_SEC;
  const bearer = extractWsBearerToken(request);

  // [MED-02] Support single-use 30s realtime ticket via ?ticket= for browser WebSockets
  if (!bearer) {
    const ticket = url.searchParams.get('ticket')?.trim();
    if (!ticket) {
      return {
        ok: false,
        response: Response.json(
          { error: 'UNAUTHORIZED', message: 'Authentication required for WebSocket stream' },
          { status: 401 },
        ),
      };
    }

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
      isDisabledDemoUser(deps.demoMode, ticketClaims.sub)
    ) {
      return {
        ok: false,
        response: Response.json(
          { error: 'UNAUTHORIZED', message: 'Invalid or expired realtime ticket' },
          { status: 401 },
        ),
      };
    }

    if (ticketClaims.jti && (await deps.storage.isSessionJtiRevoked(ticketClaims.jti, now))) {
      return {
        ok: false,
        response: Response.json(
          { error: 'TOKEN_REVOKED', message: 'Realtime ticket has already been used' },
          { status: 401 },
        ),
      };
    }

    // Consume single-use ticket immediately
    if (ticketClaims.jti && ticketClaims.exp) {
      await deps.storage.revokeSessionJti(ticketClaims.jti, ticketClaims.exp * 1000, now);
    }

    // Ticket grants a bounded 1-hour WebSocket session window (client reconnects with fresh ticket)
    return { ok: true, expSec: latestExp };
  }

  if (bearer.startsWith('ot_pat_')) {
    const tokenHash = await hashToken(bearer);
    const pat = await deps.storage.getApiTokenByHash(tokenHash);
    if (
      !pat ||
      pat.revokedAt !== null ||
      (pat.expiresAt !== null && pat.expiresAt <= now) ||
      isDisabledDemoUser(deps.demoMode, pat.userId)
    ) {
      return {
        ok: false,
        response: Response.json(
          { error: 'UNAUTHORIZED', message: 'Invalid, revoked, or expired personal access token' },
          { status: 401 },
        ),
      };
    }
    if (pat.kind === 'ai') {
      return {
        ok: false,
        response: Response.json(
          {
            error: 'PAT_WRONG_KIND',
            message: 'AI assistant tokens can only be used on the MCP endpoint',
          },
          { status: 403 },
        ),
      };
    }
    if (!pat.scopes.includes('read:stream')) {
      return {
        ok: false,
        response: Response.json(
          {
            error: 'INSUFFICIENT_SCOPE',
            message: 'Personal access token is missing required scope "read:stream"',
          },
          { status: 403 },
        ),
      };
    }
    if (pat.lastUsedAt == null || now - pat.lastUsedAt >= 60_000) {
      await deps.storage.touchApiToken(pat.id, now);
    }
    return {
      ok: true,
      expSec: Math.min(latestExp, pat.expiresAt != null ? Math.floor(pat.expiresAt / 1000) : Infinity),
    };
  }

  const claims = await verifySessionToken<SessionPayload & { purpose?: string }>(
    bearer,
    deps.sessionSecret,
    now,
  );
  if (
    !claims ||
    typeof claims.sub !== 'string' ||
    claims.purpose === 'realtime_ticket' ||
    isDisabledDemoUser(deps.demoMode, claims.sub)
  ) {
    return {
      ok: false,
      response: Response.json(
        { error: 'UNAUTHORIZED', message: 'Invalid or expired session token' },
        { status: 401 },
      ),
    };
  }

  // [HIGH-10] Check server-side JWT revocation list on WebSocket upgrades too
  if (
    claims.jti &&
    (await deps.storage.isSessionJtiRevoked(claims.jti, now, {
      userId: claims.sub,
      issuedAtSec: claims.iat,
    }))
  ) {
    return {
      ok: false,
      response: Response.json(
        { error: 'TOKEN_REVOKED', message: 'Session token has been revoked' },
        { status: 401 },
      ),
    };
  }

  if (!claims.mfaVerified) {
    return {
      ok: false,
      response: Response.json(
        { error: 'MFA_REQUIRED', message: 'MFA verification required for WebSocket stream' },
        { status: 403 },
      ),
    };
  }

  return { ok: true, expSec: Math.min(latestExp, claims.exp) };
}

export default {
  async fetch(request: Request, env: CloudflareEnv, ctx: ExecutionContext): Promise<Response> {
    try {
      const url = new URL(request.url);

      // Workers cancels an idle event stream within a second. Refuse it before touching the
      // database: a dashboard from before the WebSocket retries forever, and each try cost 4 writes.
      if (url.pathname === '/api/events/stream') {
        return Response.json(
          {
            error: 'SSE_UNAVAILABLE',
            message: `Event streams do not work on Cloudflare. Connect a WebSocket to ${EVENTS_WS_PATH} instead, or reload the page.`,
          },
          { status: 410 },
        );
      }

      // WebSocket upgrade route — strictly gated by Auth + MFA / PAT & vehicle existence before DO
      const wsMatch = url.pathname.match(/^\/api\/vehicles\/([^/]+)\/ws$/);
      if (wsMatch || url.pathname === EVENTS_WS_PATH) {
        let vehicleId: string | null = null;
        try {
          if (wsMatch) vehicleId = decodeURIComponent(wsMatch[1]!);
        } catch {
          return Response.json(
            { error: 'INVALID_VEHICLE_ID', message: 'Malformed vehicle identifier' },
            { status: 400 },
          );
        }

        let deps: ServerDeps;
        try {
          deps = await buildDeps(env, { loadTesla: false });
        } catch (err) {
          if (err instanceof MissingSecretsError) {
            return Response.json(
              { error: 'MISSING_SECRETS', message: err.message },
              { status: 500 },
            );
          }
          throw err;
        }

        // Browsers always send Origin on a WebSocket; a page on another site must not open one
        const origin = request.headers.get('Origin');
        if (origin && origin !== url.origin && origin !== normalizePublicOrigin(env.PUBLIC_BASE_URL)) {
          return Response.json(
            { error: 'FORBIDDEN_ORIGIN', message: 'Origin not allowed' },
            { status: 403 },
          );
        }

        const authResult = await authorizeWebSocket(request, url, deps);
        if (!authResult.ok) {
          return authResult.response;
        }

        // [HIGH-11] Verify vehicle exists before instantiating a Durable Object
        if (vehicleId !== null && !(await deps.storage.getVehicle(vehicleId))) {
          return Response.json(
            { error: 'NOT_FOUND', message: 'Vehicle not found' },
            { status: 404 },
          );
        }

        if (!env.VEHICLE_DO) {
          return Response.json(
            { error: 'WS_UNAVAILABLE', message: 'VEHICLE_DO binding is not configured' },
            { status: 503 },
          );
        }

        return await connectWebSocket(
          env.VEHICLE_DO,
          vehicleId ?? LIVE_FEED_NAME,
          request,
          authResult.expSec,
        );
      }

      // API and Tesla well-known routes handled by shared Hono app
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.well-known/')) {
        let deps: ServerDeps;
        try {
          deps = await buildDeps(env, getProviderLoadFlags(url.pathname));
        } catch (err) {
          if (err instanceof MissingSecretsError) {
            return Response.json(
              { error: 'MISSING_SECRETS', message: err.message },
              { status: 500 },
            );
          }
          console.error('[opentelematics] Failed to initialize Worker deps:', errorForLog(err));
          return Response.json(
            { error: 'INTERNAL_ERROR', message: 'Internal server error' },
            { status: 500 },
          );
        }
        if (env.VEHICLE_DO) {
          deps.eventHub = createLiveEventHub(env.VEHICLE_DO, ctx);
          deps.eventsWebSocketPath = EVENTS_WS_PATH;
        }
        const app = createApp(deps);
        return await app.fetch(request, env);
      }

      // Static SPA assets served via Cloudflare Assets binding
      if (env.ASSETS) {
        return await env.ASSETS.fetch(request);
      }

      return new Response('OpenTelematics Worker running', { status: 200 });
    } catch (err) {
      console.error('[opentelematics] Unhandled worker error:', errorForLog(err));
      return Response.json(
        { error: 'INTERNAL_ERROR', message: 'Internal server error' },
        { status: 500 },
      );
    }
  },

  async scheduled(_controller: ScheduledController, env: CloudflareEnv, ctx: ExecutionContext): Promise<void> {
    const deps = await buildDeps(env, ALL_PROVIDERS);
    if (env.VEHICLE_DO) deps.eventHub = createLiveEventHub(env.VEHICLE_DO, ctx);
    if (deps.demoMode && deps.simulator) {
      await seedDemoData(deps.storage, deps.simulator);
    }

    // [M-5] Isolate per-vehicle poll failures so one broken token never aborts other vehicles or retention pruning
    const vehicles = await deps.storage.listVehicles();
    for (const vehicle of vehicles) {
      if (!vehicle.pollingEnabled) continue;
      try {
        // Cron fires every minute; this polls only vehicles that are due, and never wakes them
        const result = await pollVehicleIfDue(deps, vehicle);
        if (env.VEHICLE_DO && result?.nextPollDelaySec) {
          const id = env.VEHICLE_DO.idFromName(vehicle.id);
          const stub = env.VEHICLE_DO.get(id);
          await stub.fetch('https://vehicle-do/schedule', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ delaySec: result.nextPollDelaySec }),
          });
        }
      } catch (err) {
        console.error(redactVins(`[opentelematics] Cron poll error for ${vehicle.id}:`), errorForLog(err));
      }
    }

    // [MED-07, M-5] Automatic daily data retention pruning isolated from vehicle poll errors
    try {
      const privacyConfig = await loadPrivacyConfig(deps);
      if (privacyConfig.retentionDays && privacyConfig.retentionDays > 0) {
        const now = Date.now();
        const lastPrunedSetting = await deps.storage.getSetting(PRIVACY_LAST_PRUNED_KEY);
        const lastPrunedAt = lastPrunedSetting ? Number(JSON.parse(lastPrunedSetting.valueJson)) : 0;
        if (!Number.isFinite(lastPrunedAt) || now - lastPrunedAt >= ONE_DAY_MS) {
          const cutoffIso = new Date(now - privacyConfig.retentionDays * ONE_DAY_MS).toISOString();
          await deps.storage.pruneTelemetryBefore(cutoffIso);
          await deps.storage.setSetting(PRIVACY_LAST_PRUNED_KEY, JSON.stringify(now), now);
        }
      }
    } catch (err) {
      console.error('[opentelematics] Retention pruning error:', errorForLog(err));
    }

    try {
      await runScheduledDigest(deps);
    } catch (err) {
      console.error('[opentelematics] Scheduled digest error:', errorForLog(err));
    }
  },
};
