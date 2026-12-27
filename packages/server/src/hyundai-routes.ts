import {
  HYUNDAI_BRANDS,
  HYUNDAI_BRAND_NAMES,
  HYUNDAI_DAILY_CHECK_LIMIT,
  HyundaiApiError,
  hyundaiProviderId,
  type HyundaiBrand,
} from '@opentelematics/provider-hyundai';
import type { Hono } from 'hono';
import type { BmwRouteTools } from './bmw-routes.js';
import {
  connectHyundai,
  isKeyRefusal,
  loadHyundaiCredential,
  loadHyundaiProviderFromStorage,
  syncHyundaiVehicles,
} from './hyundai-loader.js';
import { RESERVED_DAILY_REQUESTS } from './polling-config.js';
import type { AppEnv, ServerDeps } from './types.js';

const MAX_KEY_LENGTH = 512;
const CHECK_INTERVAL_MIN = Math.round(
  (24 * 60) / (HYUNDAI_DAILY_CHECK_LIMIT - RESERVED_DAILY_REQUESTS),
);

const keyPart = (value: unknown): string => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length <= MAX_KEY_LENGTH ? text : '';
};

export function registerHyundaiRoutes(
  app: Hono<AppEnv>,
  deps: ServerDeps,
  { ownerOnly, recordAudit, fetchImpl, nowFn }: BmwRouteTools,
): void {
  const { storage, encryptionKey } = deps;

  const syncAndRegister = async (brand: HyundaiBrand) => {
    const provider = await loadHyundaiProviderFromStorage(
      storage, encryptionKey, brand, fetchImpl, nowFn,
    );
    if (!provider) throw new Error(`${HYUNDAI_BRAND_NAMES[brand]} is not connected`);
    deps.providers.unregister(provider.id);
    deps.providers.register(provider);
    const vehiclesSynced = await syncHyundaiVehicles(storage, provider, brand, nowFn());
    return {
      vehiclesSynced,
      ...(vehiclesSynced === 0 && {
        syncWarning:
          'This key covers no car. If you added your car after creating the key, create a new key.',
      }),
    };
  };

  app.use('/api/onboarding/hyundai/*', ownerOnly, async (c, next) => {
    if (c.req.method === 'GET') return next();
    if (deps.demoMode) {
      return c.json({ error: 'DEMO_MODE', message: 'Connecting a car is disabled in Demo Mode' }, 403);
    }
    const limit = await storage.consumeRateLimit('onboarding:hyundai', 10, 60_000, nowFn());
    if (!limit.allowed) {
      c.header('Retry-After', String(limit.retryAfterSec));
      return c.json({ error: 'RATE_LIMITED', message: 'Too many requests. Try again in a minute.' }, 429);
    }
    return next();
  });

  app.get('/api/onboarding/hyundai/status', async (c) => {
    const vehicles = await storage.listVehicles();
    const brands = await Promise.all(
      HYUNDAI_BRANDS.map(async (brand) => {
        const loaded = await loadHyundaiCredential(storage, encryptionKey, brand).catch(() => null);
        return {
          brand,
          connected: loaded !== null,
          keyRejected: loaded?.payload.keyRejected === true,
          vehicleCount: vehicles.filter((v) => v.providerId === hyundaiProviderId(brand)).length,
        };
      }),
    );
    return c.json({ readOnly: true, checkIntervalMin: CHECK_INTERVAL_MIN, brands });
  });

  app.post('/api/onboarding/hyundai/connect', async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const brand = HYUNDAI_BRANDS.find((b) => b === body?.brand);
    const clientId = keyPart(body?.clientId);
    const clientSecret = keyPart(body?.clientSecret);
    if (!brand || !clientId || !clientSecret) {
      return c.json(
        { error: 'INVALID_REQUEST', message: 'Choose a brand and enter the Client ID and Client Secret' },
        400,
      );
    }
    const name = HYUNDAI_BRAND_NAMES[brand];
    try {
      await connectHyundai(storage, encryptionKey, { brand, clientId, clientSecret }, fetchImpl, nowFn());
    } catch (err) {
      const message = isKeyRefusal(err)
        ? `The key was not accepted. Check the Client ID and Client Secret, and that the key was created for ${name}.`
        : `The data service did not answer as expected${err instanceof HyundaiApiError ? ` (${err.code ?? `HTTP ${err.status}`})` : ''}. Try again later.`;
      return c.json({ error: 'KEY_NOT_ACCEPTED', message }, 400);
    }

    // The key works, so a problem from here on is only a warning
    const result = await syncAndRegister(brand).catch((err: unknown) => ({
      vehiclesSynced: 0,
      syncWarning: `Connected, but your cars could not be loaded: ${err instanceof Error ? err.message : 'unknown error'}. Try Sync cars.`,
    }));
    await recordAudit(
      c, 'hyundai.connected', hyundaiProviderId(brand), `vehiclesSynced=${result.vehiclesSynced}`,
    );
    return c.json({ ok: true, ...result });
  });

  app.post('/api/onboarding/hyundai/sync', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { brand?: unknown } | null;
    const brand = HYUNDAI_BRANDS.find((b) => b === body?.brand);
    if (!brand || !(await loadHyundaiCredential(storage, encryptionKey, brand))) {
      return c.json({ error: 'NOT_CONNECTED', message: 'Enter a key for this brand first' }, 400);
    }
    try {
      const result = await syncAndRegister(brand);
      await recordAudit(
        c, 'hyundai.sync', hyundaiProviderId(brand), `vehiclesSynced=${result.vehiclesSynced}`,
      );
      return c.json({ ok: true, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Your cars could not be loaded';
      return c.json({ error: 'SYNC_FAILED', message }, 400);
    }
  });
}
