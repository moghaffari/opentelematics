import { serve } from '@hono/node-server';
import {
  errorForLog,
  redactVins,
  CostGovernor,
  GitHubOAuthProvider,
  GoogleOAuthProvider,
  IdentityProviderRegistry,
  ProviderRegistry,
  VehicleStateMachine,
  isUsableProductionSecret,
  SHARED_SECRET_WARNING,
} from '@opentelematics/core';
import { SimulatorProvider } from '@opentelematics/provider-simulator';
import {
  EventHub,
  createApp,
  loadPrivacyConfig,
  loadTeslaProviderFromStorage,
  loadBmwProviderFromStorage,
  loadHyundaiProvidersFromStorage,
  loadVolvoProviderFromStorage,
  pollVehicleIfDue,
  runScheduledDigest,
  ensureUniqueVehicleNames,
  seedDemoData,
  type ServerDeps,
} from '@opentelematics/server';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { existsSync, mkdirSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGuardedFetch } from './guarded-fetch.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function resolveStaticFile(webDistDir: string, urlPath: string): string | null {
  const root = path.resolve(webDistDir);
  const safePath = path.normalize(urlPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = path.resolve(root, `.${safePath.startsWith('/') ? safePath : `/${safePath}`}`);
  const rel = path.relative(root, fullPath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  return fullPath;
}

async function main(): Promise<void> {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '0.0.0.0';
  const dataDir = path.resolve(process.env.DATA_DIR ?? './data');
  const demoMode = (process.env.DEMO_MODE ?? 'false').toLowerCase() === 'true';
  const trustProxy = (process.env.TRUST_PROXY ?? 'false').toLowerCase() === 'true';
  const pollTickSec = Math.max(10, Number(process.env.POLL_INTERVAL_SEC ?? 10));

  const rawEncKey = process.env.ENCRYPTION_KEY?.trim() ?? '';
  const rawSessSecret = process.env.SESSION_SECRET?.trim() ?? '';

  // [HIGH-05] Fail closed in production when secrets are missing, too short, or public placeholders
  if (!demoMode && (!isUsableProductionSecret(rawEncKey) || !isUsableProductionSecret(rawSessSecret))) {
    console.error(
      '[opentelematics] FATAL: ENCRYPTION_KEY and SESSION_SECRET must each be a random value of at least 32 characters (not the example placeholder) when DEMO_MODE is not true. Generate each with: openssl rand -hex 32',
    );
    process.exit(1);
  }

  if (!demoMode && rawEncKey === rawSessSecret) console.warn(SHARED_SECRET_WARNING);
  if (trustProxy && !process.env.PUBLIC_BASE_URL?.trim()) {
    console.warn(
      '[opentelematics] TRUST_PROXY is on but PUBLIC_BASE_URL is not set. Set it to the public https address, so sign-in and onboarding links can be checked.',
    );
  }

  const encryptionKey =
    rawEncKey || 'opentelematics-demo-ephemeral-encryption-key-not-for-prod';
  const sessionSecret =
    rawSessSecret || 'opentelematics-demo-ephemeral-session-secret-not-for-prod';

  const allowedOAuthEmails = process.env.ALLOWED_OAUTH_EMAILS
    ? process.env.ALLOWED_OAUTH_EMAILS.split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    : [];
  const publicOrigin = process.env.PUBLIC_BASE_URL?.trim() || undefined;

  mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(
    dataDir,
    // Demo data lives apart from real data, so switching modes never mixes the two
    demoMode ? 'opentelematics-demo.db' : 'opentelematics.db',
  );

  const driver = new NodeSqliteSqlDriver({ filename: dbPath, walMode: true });
  await runMigrations(driver);
  const storage = new SqliteStorageAdapter(driver);
  await ensureUniqueVehicleNames(storage);

  const fetchImpl = createGuardedFetch();
  const providers = new ProviderRegistry();
  let simulator: SimulatorProvider | undefined;
  if (demoMode) {
    simulator = new SimulatorProvider();
    providers.register(simulator);
    await seedDemoData(storage, simulator);
  }

  // Load real Tesla Fleet API provider if OAuth credentials are stored in SQLite
  try {
    const teslaProvider = await loadTeslaProviderFromStorage(storage, encryptionKey, fetchImpl);
    if (teslaProvider) {
      providers.register(teslaProvider);
    }
  } catch (err) {
    console.warn('[opentelematics] Failed to load stored Tesla provider:', errorForLog(err));
  }

  // Load Volvo Connected Vehicle API provider if OAuth credentials are stored in SQLite
  try {
    const volvoProvider = await loadVolvoProviderFromStorage(storage, encryptionKey, fetchImpl);
    if (volvoProvider) {
      providers.register(volvoProvider);
    }
  } catch (err) {
    console.warn('[opentelematics] Failed to load stored Volvo provider:', errorForLog(err));
  }

  try {
    const bmwProvider = await loadBmwProviderFromStorage(storage, encryptionKey, fetchImpl);
    if (bmwProvider) {
      providers.register(bmwProvider);
    }
  } catch (err) {
    console.warn('[opentelematics] Failed to load stored BMW provider:', errorForLog(err));
  }

  try {
    for (const provider of await loadHyundaiProvidersFromStorage(storage, encryptionKey, fetchImpl)) {
      providers.register(provider);
    }
  } catch (err) {
    console.warn('[opentelematics] Failed to load stored Hyundai/Kia providers:', errorForLog(err));
  }

  const identityProviders = new IdentityProviderRegistry();
  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    identityProviders.register(
      new GoogleOAuthProvider({
        clientId: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        fetchImpl,
      }),
    );
  }
  if (process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET) {
    identityProviders.register(
      new GitHubOAuthProvider({
        clientId: process.env.GITHUB_CLIENT_ID,
        clientSecret: process.env.GITHUB_CLIENT_SECRET,
        fetchImpl,
      }),
    );
  }

  const stateMachines = new Map<string, VehicleStateMachine>();
  const deps: ServerDeps = {
    storage,
    providers,
    identityProviders,
    costGovernor: new CostGovernor(),
    encryptionKey,
    sessionSecret,
    demoMode,
    simulator,
    runtime: 'node',
    stateMachines,
    // Shared with the scheduler below, so its updates reach open dashboards
    eventHub: new EventHub(),
    mfaIssuer: process.env.MFA_ISSUER ?? 'OpenTelematics',
    allowedOAuthEmails,
    publicOrigin,
    setupToken: process.env.SETUP_TOKEN?.trim() || undefined,
    trustProxy,
    fetchImpl,
  };

  const apiApp = createApp(deps);

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const webDistDir = path.resolve(
    process.env.WEB_DIST_DIR ?? path.resolve(currentDir, '../../web/dist'),
  );
  const hasWebAssets = existsSync(path.join(webDistDir, 'index.html'));

  // Serve static SPA assets for non-API / non-well-known routes
  apiApp.get('*', async (c) => {
    const reqPath = c.req.path;
    if (reqPath.startsWith('/api/') || reqPath.startsWith('/.well-known/')) {
      return c.json({ error: 'NOT_FOUND', message: 'Route not found' }, 404);
    }

    if (!hasWebAssets) {
      return c.text('OpenTelematics API server running (build apps/web for dashboard UI)', 200);
    }

    const candidate = resolveStaticFile(webDistDir, reqPath === '/' ? '/index.html' : reqPath);
    if (candidate) {
      try {
        const info = await stat(candidate);
        if (info.isFile()) {
          const content = await readFile(candidate);
          return new Response(content, {
            status: 200,
            headers: {
              'Content-Type': getMimeType(candidate),
              'Cache-Control': reqPath.startsWith('/assets/')
                ? 'public, max-age=31536000, immutable'
                : 'no-cache',
            },
          });
        }
      } catch {
        // Fall through to SPA index.html
      }
    }

    const indexHtml = await readFile(path.join(webDistDir, 'index.html'));
    return new Response(indexHtml, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    });
  });

  // Sleep-aware in-process scheduler (strictly read-only, never wakes sleeping vehicles)
  let pollingBusy = false;

  const pollTimer = setInterval(() => {
    if (pollingBusy) return;
    pollingBusy = true;

    void (async () => {
      try {
        const now = Date.now();
        const vehicles = await storage.listVehicles();
        for (const vehicle of vehicles) {
          if (!vehicle.pollingEnabled) continue;
          try {
            await pollVehicleIfDue(deps, vehicle);
          } catch (err) {
            console.error(redactVins(`[opentelematics] Poll error for ${vehicle.id}:`), errorForLog(err));
          }
        }

        await runScheduledDigest(deps);

        // [MED-07] Automatic daily data retention pruning when retentionDays > 0
        const privacyConfig = await loadPrivacyConfig(deps);
        if (privacyConfig.retentionDays && privacyConfig.retentionDays > 0) {
          const lastPrunedSetting = await storage.getSetting('privacy.last_pruned_at');
          const lastPrunedAt = lastPrunedSetting
            ? Number(JSON.parse(lastPrunedSetting.valueJson))
            : 0;
          const ONE_DAY_MS = 86_400_000;
          if (!Number.isFinite(lastPrunedAt) || now - lastPrunedAt >= ONE_DAY_MS) {
            const cutoffIso = new Date(now - privacyConfig.retentionDays * ONE_DAY_MS).toISOString();
            await storage.pruneTelemetryBefore(cutoffIso);
            await storage.setSetting('privacy.last_pruned_at', JSON.stringify(now), now);
          }
        }
      } catch (err) {
        console.error('[opentelematics] Poller cycle error:', errorForLog(err));
      } finally {
        pollingBusy = false;
      }
    })();
  }, pollTickSec * 1000);

  const server = serve(
    {
      fetch: apiApp.fetch,
      hostname: host,
      port,
    },
    (info) => {
      console.log(
        `[opentelematics] Listening on http://${info.address}:${info.port} (demoMode=${demoMode}, db=${dbPath})`,
      );
    },
  );

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[opentelematics] Received ${signal}, shutting down gracefully...`);
    clearInterval(pollTimer);
    server.close(() => {
      driver.close();
      process.exit(0);
    });
    // Force exit if connections hang beyond 5s
    setTimeout(() => {
      driver.close();
      process.exit(0);
    }, 5000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void main();
