import { decryptAesGcm, encryptAesGcm } from '@opentelematics/core';
import {
  BMW_DAILY_REQUEST_LIMIT,
  BMW_SCOPES,
  BmwOAuthError,
  pollBmwDeviceToken,
  startBmwDeviceFlow,
} from '@opentelematics/provider-bmw';
import { generatePkcePair } from '@opentelematics/provider-tesla';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import {
  bmwSignInDeadline,
  isBmwSignInExpired,
  loadBmwCredential,
  storeBmwSignIn,
  syncBmwVehicles,
} from './bmw-loader.js';
import { getChargeImportProgress, importChargeHistory } from './charge-history.js';
import { loadPrivacyConfig } from './poller.js';
import type { AppEnv, ServerDeps } from './types.js';

/** The sign-in waiting for the owner's approval. Only one at a time; a new one replaces it. */
const DEVICE_FLOW_SETTING = 'bmw.device_flow';
const PROVIDER_ID = 'bmw-cardata';
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Each sync uses several of the day's requests. */
const MAX_SYNCS_PER_DAY = 5;

interface PendingSignIn {
  userId: string;
  clientId: string;
  deviceCode: string;
  codeVerifier: string;
  intervalSec: number;
  nextPollAt: number;
  expiresAt: number;
}

export interface BmwRouteTools {
  ownerOnly: MiddlewareHandler<AppEnv>;
  recordAudit: (c: Context<AppEnv>, action: string, target: string, detail: string) => Promise<void>;
  fetchImpl: typeof fetch;
  nowFn: () => number;
}

export function registerBmwRoutes(
  app: Hono<AppEnv>,
  deps: ServerDeps,
  { ownerOnly, recordAudit, fetchImpl, nowFn }: BmwRouteTools,
): void {
  const { storage, encryptionKey } = deps;

  const savePending = async (pending: PendingSignIn) =>
    storage.setSetting(
      DEVICE_FLOW_SETTING,
      await encryptAesGcm(JSON.stringify(pending), encryptionKey),
      nowFn(),
    );

  const loadPending = async (): Promise<PendingSignIn | null> => {
    const stored = await storage.getSetting(DEVICE_FLOW_SETTING);
    if (!stored) return null;
    try {
      return JSON.parse(await decryptAesGcm(stored.valueJson, encryptionKey)) as PendingSignIn;
    } catch {
      return null;
    }
  };

  const syncAndRegister = async (): Promise<number> => {
    const { provider, vehicles } = await syncBmwVehicles(storage, encryptionKey, fetchImpl, nowFn);
    deps.providers.unregister(provider.id);
    deps.providers.register(provider);
    return vehicles.length;
  };

  const listCars = async () =>
    (await storage.listVehicles()).filter((v) => v.providerId === PROVIDER_ID);

  app.use('/api/onboarding/bmw/*', ownerOnly, async (c, next) => {
    if (deps.demoMode && c.req.method !== 'GET') {
      return c.json({ error: 'DEMO_MODE', message: 'Connecting a car is disabled in Demo Mode' }, 403);
    }
    return next();
  });

  app.get('/api/onboarding/bmw/status', async (c) => {
    const loaded = await loadBmwCredential(storage, encryptionKey).catch(() => null);
    const cars = loaded ? await listCars() : [];
    return c.json({
      readOnly: true,
      connected: loaded !== null,
      signInExpired: loaded !== null && isBmwSignInExpired(loaded.payload, nowFn()),
      signInBefore: loaded ? bmwSignInDeadline(loaded.payload) : null,
      dailyRequestLimit: BMW_DAILY_REQUEST_LIMIT,
      scopes: [...BMW_SCOPES],
      chargeImports: await Promise.all(cars.map((car) => getChargeImportProgress(deps, car))),
    });
  });

  app.post('/api/onboarding/bmw/device/start', async (c) => {
    const now = nowFn();
    const limit = await storage.consumeRateLimit('onboarding:bmw:start', 10, 60_000, now);
    if (!limit.allowed) {
      c.header('Retry-After', String(limit.retryAfterSec));
      return c.json({ error: 'RATE_LIMITED', message: 'Too many requests' }, 429);
    }
    const body = (await c.req.json().catch(() => null)) as { clientId?: unknown } | null;
    const clientId = typeof body?.clientId === 'string' ? body.clientId.trim() : '';
    if (!UUID_RE.test(clientId)) {
      return c.json(
        {
          error: 'INVALID_REQUEST',
          message: 'Enter the CarData client ID from the BMW portal, such as 1a2b3c4d-1234-…',
        },
        400,
      );
    }

    const { codeVerifier, codeChallenge } = await generatePkcePair();
    try {
      const flow = await startBmwDeviceFlow({ clientId, codeChallenge }, fetchImpl);
      const expiresAt = now + flow.expiresInSec * 1000;
      await savePending({
        userId: c.get('userId')!,
        clientId,
        deviceCode: flow.deviceCode,
        codeVerifier,
        intervalSec: flow.intervalSec,
        nextPollAt: now + flow.intervalSec * 1000,
        expiresAt,
      });
      await recordAudit(c, 'bmw.sign_in_start', PROVIDER_ID, 'Started BMW sign-in');
      return c.json({
        userCode: flow.userCode,
        verificationUrl: flow.verificationUrl,
        intervalSec: flow.intervalSec,
        expiresAt,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'BMW sign-in could not start';
      return c.json({ error: 'BMW_SIGN_IN_FAILED', message }, 400);
    }
  });

  app.post('/api/onboarding/bmw/device/poll', async (c) => {
    const now = nowFn();
    const pending = await loadPending();
    if (!pending || pending.userId !== c.get('userId')) {
      return c.json({ error: 'NO_SIGN_IN', message: 'Start the BMW sign-in first' }, 400);
    }
    if (now >= pending.expiresAt) {
      await storage.deleteSetting(DEVICE_FLOW_SETTING);
      return c.json({ error: 'BMW_CODE_EXPIRED', message: 'The code has expired. Get a new one.' }, 400);
    }
    if (now < pending.nextPollAt) {
      return c.json({ status: 'pending', intervalSec: pending.intervalSec });
    }
    await savePending({ ...pending, nextPollAt: now + pending.intervalSec * 1000 });

    let result: Awaited<ReturnType<typeof pollBmwDeviceToken>>;
    try {
      result = await pollBmwDeviceToken(pending, fetchImpl);
    } catch (err) {
      // A network problem says nothing about the sign-in, so keep waiting
      if (!(err instanceof BmwOAuthError)) {
        return c.json({ status: 'pending', intervalSec: pending.intervalSec });
      }
      await storage.deleteSetting(DEVICE_FLOW_SETTING);
      const message =
        err.code === 'access_denied'
          ? 'BMW reported that access was refused. If you approved it, check that your client is subscribed to the CarData API, then try again.'
          : err.message;
      return c.json({ error: 'BMW_SIGN_IN_FAILED', message }, 400);
    }
    if (result === 'pending' || result === 'slow_down') {
      const intervalSec = pending.intervalSec + (result === 'slow_down' ? 5 : 0);
      if (result === 'slow_down') {
        await savePending({ ...pending, intervalSec, nextPollAt: now + intervalSec * 1000 });
      }
      return c.json({ status: 'pending', intervalSec });
    }

    await storeBmwSignIn(storage, encryptionKey, pending.clientId, result, now);
    await storage.deleteSetting(DEVICE_FLOW_SETTING);

    let vehiclesSynced = 0;
    let syncWarning: string | undefined;
    try {
      vehiclesSynced = await syncAndRegister();
      if (vehiclesSynced === 0) {
        syncWarning = 'BMW lists no car for which you are the main user.';
      }
    } catch (err) {
      syncWarning = err instanceof Error ? err.message : 'Your cars could not be loaded';
    }
    await recordAudit(c, 'bmw.connected', PROVIDER_ID, `vehiclesSynced=${vehiclesSynced}`);
    return c.json({ status: 'connected', vehiclesSynced, syncWarning });
  });

  app.post('/api/onboarding/bmw/sync', async (c) => {
    if (!(await loadBmwCredential(storage, encryptionKey))) {
      return c.json({ error: 'BMW_NOT_CONNECTED', message: 'Connect BMW CarData first' }, 400);
    }
    const limit = await storage.consumeRateLimit(
      'onboarding:bmw:sync',
      MAX_SYNCS_PER_DAY,
      24 * 60 * 60_000,
      nowFn(),
    );
    if (!limit.allowed) {
      c.header('Retry-After', String(limit.retryAfterSec));
      return c.json(
        {
          error: 'RATE_LIMITED',
          message: `Sync works ${MAX_SYNCS_PER_DAY} times a day, because BMW allows only ${BMW_DAILY_REQUEST_LIMIT} requests a day.`,
        },
        429,
      );
    }
    try {
      const vehiclesSynced = await syncAndRegister();
      await recordAudit(c, 'bmw.sync', PROVIDER_ID, `Synced ${vehiclesSynced} BMW vehicle(s)`);
      return c.json({ ok: true, vehiclesSynced });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'BMW vehicle sync failed';
      return c.json({ error: 'BMW_SYNC_FAILED', message }, 400);
    }
  });
  /** Reads the next part of each car's charging history now, instead of at the next update. */
  app.post('/api/onboarding/bmw/import-charges', async (c) => {
    if (!deps.providers.get(PROVIDER_ID) || !(await loadBmwCredential(storage, encryptionKey))) {
      return c.json({ error: 'BMW_NOT_CONNECTED', message: 'Connect BMW CarData first' }, 400);
    }
    const { pauseLocationLogging } = await loadPrivacyConfig(deps);
    let found = 0;
    let stored = 0;
    let done = false;
    let retryAt: number | null = null;
    let dailyLimit = false;
    let failure: string | null = null;
    for (const car of await listCars()) {
      const result = await importChargeHistory(deps, car, {
        includeLocation: !pauseLocationLogging,
        onRequest: true,
      });
      if (result.status === 'done') {
        done = true;
        found += result.found;
        stored += result.stored;
      } else if (result.status === 'failed') {
        failure ??= result.message;
      } else if (result.status !== 'nothing_due') {
        retryAt = Math.max(retryAt ?? 0, result.retryAt);
        dailyLimit ||= result.status === 'limited';
      }
    }
    await recordAudit(c, 'bmw.import_charges', PROVIDER_ID, `found=${found} stored=${stored}`);
    if (done) return c.json({ ok: true, found, stored, warning: failure });
    if (failure) return c.json({ error: 'BMW_IMPORT_FAILED', message: failure }, 400);
    if (retryAt !== null) {
      c.header('Retry-After', String(Math.max(1, Math.ceil((retryAt - nowFn()) / 1000))));
      return c.json(
        {
          error: 'RATE_LIMITED',
          message: dailyLimit
            ? 'Today’s charge imports are used up, because BMW allows few requests. The rest follows by itself.'
            : 'An import has just run. Try again in a minute.',
          retryAt,
        },
        429,
      );
    }
    return c.json({ error: 'NO_VEHICLES', message: 'No BMW or MINI has been added yet' }, 400);
  });
}
