import {
  CostGovernor,
  IdentityProviderRegistry,
  ProviderRegistry,
  generateTotpCode,
  signSessionToken,
  type SessionPayload,
} from '@opentelematics/core';
import { SimulatorProvider } from '@opentelematics/provider-simulator';
import { WELL_KNOWN_PUBLIC_KEY_PATH } from '@opentelematics/provider-tesla';
import { SqliteStorageAdapter, runMigrations } from '@opentelematics/storage';
import { NodeSqliteSqlDriver } from '@opentelematics/storage/node';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { seedDemoData } from '../src/demo-seed.js';
import { computeTaxReport } from '../src/tax-report.js';
import { formatTaxReportCsv } from '../src/csv.js';

const TEST_ENC_KEY = 'test-encryption-key-32-bytes-minimum!!';
const TEST_SESS_SECRET = 'test-session-secret-32-bytes-minimum!!';

async function createTestHarness(options?: {
  demoMode?: boolean;
  authRateLimit?: { maxAttempts?: number; windowMs?: number };
  fetchImpl?: typeof fetch;
  trustProxy?: boolean;
}) {
  const driver = new NodeSqliteSqlDriver(':memory:');
  await runMigrations(driver);
  const storage = new SqliteStorageAdapter(driver);
  const providers = new ProviderRegistry();
  const simulator = new SimulatorProvider({ initialNowMs: 1_750_000_000_000 });
  providers.register(simulator);

  const app = createApp({
    storage,
    providers,
    identityProviders: new IdentityProviderRegistry(),
    costGovernor: new CostGovernor(),
    encryptionKey: TEST_ENC_KEY,
    sessionSecret: TEST_SESS_SECRET,
    demoMode: options?.demoMode ?? false,
    simulator,
    runtime: 'test',
    authRateLimit: options?.authRateLimit,
    fetchImpl: options?.fetchImpl,
    trustProxy: options?.trustProxy,
  });

  return { app, storage, simulator, driver };
}

describe('@opentelematics/server API', () => {
  it('rate limits by the right-most X-Forwarded-For hop so spoofed hops cannot bypass it', async () => {
    const { app, driver } = await createTestHarness({
      trustProxy: true,
      authRateLimit: { maxAttempts: 2, windowMs: 60_000 },
    });
    // A different account each time, so only the per-IP limit (not the per-account one) can trigger
    let attempt = 0;
    const login = (xff: string) =>
      app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff },
        body: JSON.stringify({ email: `missing-${attempt++}@example.com`, password: 'wrongpassword' }),
      });

    expect((await login('1.1.1.1, 203.0.113.7')).status).toBe(401);
    expect((await login('2.2.2.2, 203.0.113.7')).status).toBe(401);
    expect((await login('3.3.3.3, 203.0.113.7')).status).toBe(429);
    expect((await login('3.3.3.3, 203.0.113.8')).status).toBe(401);
    driver.close();
  });

  it('enforces default-deny 401 on all protected API routes when unauthenticated (including demoMode)', async () => {
    for (const demoMode of [false, true]) {
      const { app, driver } = await createTestHarness({ demoMode });

      // Public health is allowed
      const healthRes = await app.request('/api/health');
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as { ok: boolean; readOnly: boolean; demoMode: boolean };
      expect(health).toMatchObject({ ok: true, readOnly: true, demoMode });

      const protectedPaths = [
        { method: 'GET', path: '/api/vehicles' },
        { method: 'GET', path: '/api/budget' },
        { method: 'GET', path: '/api/onboarding/tesla/status' },
        { method: 'GET', path: '/api/drives/some-drive' },
        { method: 'PATCH', path: '/api/charges/some-charge' },
        { method: 'GET', path: '/api/vehicles/veh-sim-model-y/tax-report' },
      ];

      for (const route of protectedPaths) {
        const res = await app.request(route.path, { method: route.method });
        expect(res.status, `${route.method} ${route.path} (demoMode=${demoMode})`).toBe(401);
      }

      driver.close();
    }
  });

  it('enforces mandatory TOTP MFA: pre-MFA token gets 403 on /api/vehicles and succeeds after enroll + verify', async () => {
    const { app, driver } = await createTestHarness({ demoMode: false });

    // 1. Setup owner account -> pre-MFA token
    const setupRes = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@example.com',
        password: 'super-strong-password',
        displayName: 'Fleet Owner',
      }),
    });
    expect(setupRes.status).toBe(201);
    const setupData = (await setupRes.json()) as {
      token: string;
      requiresMfaSetup: boolean;
      user: { email: string; role: string; mfaEnabled: boolean };
    };
    expect(setupData.requiresMfaSetup).toBe(true);
    expect(setupData.user.role).toBe('owner');
    expect(setupData.user.mfaEnabled).toBe(false);

    // 2. Pre-MFA token is blocked (403 MFA_REQUIRED) from /api/vehicles and /api/budget
    const blockedVehicles = await app.request('/api/vehicles', {
      headers: { Authorization: `Bearer ${setupData.token}` },
    });
    expect(blockedVehicles.status).toBe(403);
    const blockedBody = (await blockedVehicles.json()) as { error: string };
    expect(blockedBody.error).toBe('MFA_REQUIRED');

    const blockedBudget = await app.request('/api/budget', {
      headers: { Authorization: `Bearer ${setupData.token}` },
    });
    expect(blockedBudget.status).toBe(403);

    // 3. Enroll MFA with pre-MFA token
    const enrollRes = await app.request('/api/auth/mfa/enroll', {
      method: 'POST',
      headers: { Authorization: `Bearer ${setupData.token}` },
    });
    expect(enrollRes.status).toBe(200);
    const enrollData = (await enrollRes.json()) as {
      secret: string;
      otpauthUri: string;
      recoveryCodes: string[];
    };
    expect(enrollData.secret.length).toBeGreaterThan(10);
    expect(enrollData.otpauthUri).toContain('otpauth://totp/');
    expect(enrollData.recoveryCodes).toHaveLength(8);

    // 4. Verify MFA with valid TOTP code -> upgraded mfaVerified: true token
    const totpCode = await generateTotpCode(enrollData.secret);
    const verifyRes = await app.request('/api/auth/mfa/verify', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${setupData.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code: totpCode }),
    });
    expect(verifyRes.status).toBe(200);
    const verifyData = (await verifyRes.json()) as {
      token: string;
      mfaVerified: boolean;
      user: { mfaEnabled: boolean };
    };
    expect(verifyData.mfaVerified).toBe(true);
    expect(verifyData.user.mfaEnabled).toBe(true);

    // 5. Upgraded token succeeds on /api/vehicles and /api/budget
    const vehiclesRes = await app.request('/api/vehicles', {
      headers: { Authorization: `Bearer ${verifyData.token}` },
    });
    expect(vehiclesRes.status).toBe(200);

    // 6. Role authorization check: viewer cannot mutate budget or generate keys
    const viewerToken = await signSessionToken<SessionPayload>(
      {
        sub: 'viewer-1',
        email: 'viewer@example.com',
        role: 'viewer',
        mfaVerified: true,
      },
      TEST_SESS_SECRET,
    );
    const viewerRead = await app.request('/api/vehicles', {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    expect(viewerRead.status).toBe(200);

    const viewerMutate = await app.request('/api/budget', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${viewerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ monthlyHardCapUsd: 25 }),
    });
    expect(viewerMutate.status).toBe(403);

    driver.close();
  });

  it('generates Tesla P-256 keys and serves /.well-known/appspecific/com.tesla.3p.public-key.pem', async () => {
    const { app, driver } = await createTestHarness({ demoMode: false });

    // Before key generation -> 404
    const beforeRes = await app.request(WELL_KNOWN_PUBLIC_KEY_PATH);
    expect(beforeRes.status).toBe(404);

    // Authenticate as owner with MFA
    const setupRes = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'keys@example.com', password: 'strong-password-123' }),
    });
    const { token: preToken } = (await setupRes.json()) as { token: string };
    const enrollRes = await app.request('/api/auth/mfa/enroll', {
      method: 'POST',
      headers: { Authorization: `Bearer ${preToken}` },
    });
    const { secret } = (await enrollRes.json()) as { secret: string };
    const totpCode = await generateTotpCode(secret);
    const verifyRes = await app.request('/api/auth/mfa/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${preToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: totpCode }),
    });
    const { token } = (await verifyRes.json()) as { token: string };

    // Generate keys
    const genRes = await app.request('/api/onboarding/tesla/generate-keys', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(genRes.status).toBe(200);
    const genData = (await genRes.json()) as { publicKeyPem: string; wellKnownPath: string };
    expect(genData.publicKeyPem).toContain('-----BEGIN PUBLIC KEY-----');
    expect(genData.wellKnownPath).toBe(WELL_KNOWN_PUBLIC_KEY_PATH);

    // Public well-known endpoint serves PEM with correct Content-Type
    const wellKnownRes = await app.request(WELL_KNOWN_PUBLIC_KEY_PATH);
    expect(wellKnownRes.status).toBe(200);
    expect(wellKnownRes.headers.get('Content-Type')).toContain('application/x-pem-file');
    const pemText = await wellKnownRes.text();
    expect(pemText).toBe(genData.publicKeyPem);

    driver.close();
  });

  it('enforces read-only sleep safety: polling an asleep vehicle does NOT wake it', async () => {
    const { app, simulator, driver } = await createTestHarness({ demoMode: true });

    const loginRes = await app.request('/api/auth/demo-login', { method: 'POST' });
    const { token } = (await loginRes.json()) as { token: string };
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const vehiclesRes = await app.request('/api/vehicles', { headers: authHeaders });
    const { vehicles } = (await vehiclesRes.json()) as {
      vehicles: Array<{ id: string; externalId: string }>;
    };
    const vehicle = vehicles[0]!;

    // Put vehicle to sleep
    const sleepRes = await app.request(`/api/demo/vehicles/${vehicle.id}/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'sleep' }),
    });
    expect(sleepRes.status).toBe(200);
    expect(simulator.getSimulatedMode(vehicle.externalId)).toBe('asleep');

    // Attempt manual poll -> MUST skip and NOT wake
    const pollRes = await app.request(`/api/vehicles/${vehicle.id}/poll`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(pollRes.status).toBe(200);
    const pollData = (await pollRes.json()) as {
      polled: boolean;
      skipped: boolean;
      onlineState: string;
    };
    expect(pollData.polled).toBe(false);
    expect(pollData.skipped).toBe(true);
    expect(pollData.onlineState).toBe('asleep');
    expect(simulator.getSimulatedMode(vehicle.externalId)).toBe('asleep');

    driver.close();
  });

  it('supports demo seeding, simulator drive/charge ticks, charge cost+receipt logging, CSV exports, and Tax-Relevant Trip Energy Cost Matching', async () => {
    const { app, driver } = await createTestHarness({ demoMode: true });

    const loginRes = await app.request('/api/auth/demo-login', { method: 'POST' });
    expect(loginRes.status).toBe(200);
    const { token } = (await loginRes.json()) as { token: string };
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // 1. Seeded vehicles exist
    const vehiclesRes = await app.request('/api/vehicles', { headers: authHeaders });
    const { vehicles } = (await vehiclesRes.json()) as {
      vehicles: Array<{ id: string; displayName: string }>;
    };
    expect(vehicles.length).toBeGreaterThanOrEqual(2);
    const primaryId = vehicles[0]!.id;

    // 2. Tax Report works immediately from seeded business drives & priced charges
    const taxRes = await app.request(`/api/vehicles/${primaryId}/tax-report`, {
      headers: authHeaders,
    });
    expect(taxRes.status).toBe(200);
    const taxReport = (await taxRes.json()) as {
      vehicleId: string;
      currency: string;
      weightedCostPerKwh: number;
      totalChargedKwh: number;
      totalChargingCost: number;
      receiptCount: number;
      summary: {
        businessDistanceKm: number;
        businessEnergyKwh: number;
        businessActualCost: number;
        businessDriveCount: number;
        privateDistanceKm: number;
        untaggedDistanceKm: number;
      };
      businessTrips: Array<{
        driveId: string;
        matchedCostPerKwh: number;
        costBasis: string;
        actualEnergyCost: number;
        linkedChargeId?: string;
        linkedInvoiceNumber?: string;
      }>;
    };

    expect(taxReport.vehicleId).toBe(primaryId);
    expect(taxReport.currency).toBe('USD');
    expect(taxReport.receiptCount).toBeGreaterThanOrEqual(2);
    expect(taxReport.weightedCostPerKwh).toBeGreaterThan(0);
    expect(taxReport.summary.businessDriveCount).toBe(2);
    expect(taxReport.summary.businessActualCost).toBeGreaterThan(0);
    expect(taxReport.summary.privateDistanceKm).toBeGreaterThan(0);
    expect(taxReport.businessTrips).toHaveLength(2);
    expect(taxReport.businessTrips[0]!.costBasis).toBe('preceding_charge');
    expect(taxReport.businessTrips.some((t) => t.linkedInvoiceNumber === 'INV-SC-2026-0412')).toBe(
      true,
    );

    // Tax Report CSV download
    const taxCsvRes = await app.request(`/api/vehicles/${primaryId}/tax-report.csv`, {
      headers: authHeaders,
    });
    expect(taxCsvRes.status).toBe(200);
    expect(taxCsvRes.headers.get('Content-Type')).toContain('text/csv');
    const taxCsv = await taxCsvRes.text();
    expect(taxCsv).toContain('actual_energy_cost');
    expect(taxCsv).toContain('INV-SC-2026-0412');

    // 3. Simulator drive + tick + park creates a new drive
    await app.request(`/api/demo/vehicles/${primaryId}/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'drive', seconds: 300 }),
    });
    await app.request(`/api/demo/vehicles/${primaryId}/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'tick', seconds: 300 }),
    });
    await app.request(`/api/demo/vehicles/${primaryId}/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'park' }),
    });

    // 4. Simulator DC charge + tick + park creates a new charge session
    await app.request(`/api/demo/vehicles/${primaryId}/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'charge_dc', seconds: 600 }),
    });
    await app.request(`/api/demo/vehicles/${primaryId}/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'park' }),
    });

    // 5. PATCH /api/charges/:chargeId with cost, tax tag, invoice & receipt upload
    const chargesRes = await app.request(`/api/vehicles/${primaryId}/charges`, {
      headers: authHeaders,
    });
    const { charges } = (await chargesRes.json()) as {
      charges: Array<{ id: string }>;
    };
    expect(charges.length).toBeGreaterThanOrEqual(3);
    const newestChargeId = charges[0]!.id;

    const receiptDataUri = `data:application/pdf;base64,${btoa('%PDF-1.4 Receipt PDF payload for tax audit')}`;
    const patchRes = await app.request(`/api/charges/${newestChargeId}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        cost: 24.75,
        currency: 'USD',
        tariffName: 'Electrify America DC',
        tag: 'business',
        notes: 'Client trip DC charge',
        invoiceNumber: 'EA-2026-9981',
        receiptFilename: 'ea-receipt-9981.pdf',
        receiptMimeType: 'application/pdf',
        receiptData: receiptDataUri,
      }),
    });
    expect(patchRes.status).toBe(200);
    const { charge: updatedCharge } = (await patchRes.json()) as {
      charge: {
        cost: number;
        currency: string;
        tag: string;
        invoiceNumber: string;
        receiptFilename: string;
        receiptData: string;
      };
    };
    expect(updatedCharge.cost).toBe(24.75);
    expect(updatedCharge.currency).toBe('USD');
    expect(updatedCharge.tag).toBe('business');
    expect(updatedCharge.invoiceNumber).toBe('EA-2026-9981');
    expect(updatedCharge.receiptFilename).toBe('ea-receipt-9981.pdf');
    expect(updatedCharge.receiptData).toBe(receiptDataUri);

    // 6. Drive & Charge CSV exports
    const drivesCsvRes = await app.request(`/api/vehicles/${primaryId}/drives/export.csv`, {
      headers: authHeaders,
    });
    expect(drivesCsvRes.status).toBe(200);
    expect(await drivesCsvRes.text()).toContain('drive_id,vehicle_id');

    const chargesCsvRes = await app.request(`/api/vehicles/${primaryId}/charges/export.csv`, {
      headers: authHeaders,
    });
    expect(chargesCsvRes.status).toBe(200);
    const chargesCsv = await chargesCsvRes.text();
    expect(chargesCsv).toContain('charge_id,vehicle_id');
    expect(chargesCsv).toContain('EA-2026-9981');

    driver.close();
  });

  it('rejects oversized request bodies before reading them, with larger limits only for receipts and CSV import', async () => {
    const { app, driver } = await createTestHarness();
    const post = (path: string, body: string, method = 'POST') =>
      app.request(path, { method, headers: { 'Content-Type': 'application/json' }, body });

    const bigLogin = await post('/api/auth/login', JSON.stringify({ email: 'a@example.com', password: 'x', pad: 'x'.repeat(100_000) }));
    expect(bigLogin.status).toBe(413);
    expect(((await bigLogin.json()) as { error: string }).error).toBe('PAYLOAD_TOO_LARGE');
    expect((await post('/api/auth/setup', 'x'.repeat(100_000))).status).toBe(413);

    // A receipt and a CSV file fit in their own routes (which then ask for a login), but not without end.
    expect((await post('/api/charges/c1', JSON.stringify({ receiptData: 'x'.repeat(3_000_000) }), 'PATCH')).status).toBe(401);
    expect((await post('/api/charges/c1', 'x'.repeat(5_000_000), 'PATCH')).status).toBe(413);
    expect((await post('/api/import/csv', JSON.stringify({ csv: 'x'.repeat(5_000_000) }))).status).toBe(401);
    expect((await post('/api/import/csv', 'x'.repeat(20_000_000))).status).toBe(413);
    driver.close();
  });

  it('refuses login emails longer than an email address can be', async () => {
    const { app, driver } = await createTestHarness();
    const res = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `${'a'.repeat(250)}@example.com`, password: 'wrongpassword' }),
    });
    expect(res.status).toBe(400);
    const keys = await driver.query<{ bucket_key: string }>('SELECT bucket_key FROM rate_limits');
    expect(keys.some((k) => k.bucket_key.startsWith('login-email:'))).toBe(false);
    driver.close();
  });

  it('sets security headers and enforces sliding-window 429 rate limiting on auth login', async () => {
    const { app, driver } = await createTestHarness({
      demoMode: false,
      authRateLimit: { maxAttempts: 3, windowMs: 60_000 },
    });

    const healthRes = await app.request('/api/health');
    expect(healthRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(healthRes.headers.get('X-Frame-Options')).toBe('DENY');
    expect(healthRes.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(healthRes.headers.get('Permissions-Policy')).toContain('geolocation=()');

    // First 3 login attempts are processed (401 invalid credentials)
    for (let i = 0; i < 3; i += 1) {
      const res = await app.request('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.42',
        },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'wrongpassword' }),
      });
      expect(res.status).toBe(401);
    }

    // 4th attempt within window -> 429 with Retry-After
    const blockedRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.42',
      },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'wrongpassword' }),
    });
    expect(blockedRes.status).toBe(429);
    expect(Number(blockedRes.headers.get('Retry-After'))).toBeGreaterThan(0);

    driver.close();
  });

  it('supports Battery Health analytics, Geofences/Tariffs CRUD, Alerts/Notifiers, GPX/JSON exports, CSV import, and Audit Logs', async () => {
    const dispatchedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      dispatchedUrls.push(typeof input === 'string' ? input : input.toString());
      return new Response('ok', { status: 200 });
    };

    const { app, driver } = await createTestHarness({ demoMode: true, fetchImpl: mockFetch });

    // Unauthenticated access to new WP-9 routes returns 401
    for (const p of [
      '/api/vehicles/veh-sim-model-y/health',
      '/api/geofences',
      '/api/tariffs',
      '/api/alerts',
      '/api/export/json',
      '/api/audit-logs',
    ]) {
      const res = await app.request(p);
      expect(res.status, `GET ${p} unauthenticated`).toBe(401);
    }

    const loginRes = await app.request('/api/auth/demo-login', { method: 'POST' });
    const { token } = (await loginRes.json()) as { token: string };
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const vehiclesRes = await app.request('/api/vehicles', { headers: authHeaders });
    const { vehicles } = (await vehiclesRes.json()) as { vehicles: Array<{ id: string }> };
    const primaryId = vehicles[0]!.id;

    // 1. Battery Health & Analytics API
    const healthRes = await app.request(`/api/vehicles/${primaryId}/health`, {
      headers: authHeaders,
    });
    expect(healthRes.status).toBe(200);
    const healthReport = (await healthRes.json()) as {
      vehicleId: string;
      estimatedMaxRangeKm: number | null;
      rangeTrend: unknown[];
      vampireDrain: { sessions: unknown[]; totalParkedHours: number };
      softwareHistory: Array<{ version: string }>;
      lifetime: { totalDrives: number; totalCharges: number };
    };
    expect(healthReport.vehicleId).toBe(primaryId);
    expect(healthReport.estimatedMaxRangeKm).toBeGreaterThan(400);
    expect(healthReport.rangeTrend.length).toBeGreaterThanOrEqual(4);
    expect(healthReport.vampireDrain.sessions.length).toBeGreaterThanOrEqual(3);
    expect(healthReport.softwareHistory.length).toBeGreaterThanOrEqual(2);
    expect(healthReport.lifetime.totalDrives).toBeGreaterThanOrEqual(4);

    // 2. Geofences & Tariffs CRUD (seeded + create + delete)
    const gfListRes = await app.request('/api/geofences', { headers: authHeaders });
    expect(gfListRes.status).toBe(200);
    const { geofences: seededGeofences } = (await gfListRes.json()) as {
      geofences: Array<{ id: string; name: string }>;
    };
    expect(seededGeofences.length).toBeGreaterThanOrEqual(2);

    const createGfRes = await app.request('/api/geofences', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Airport Charger',
        latitude: 37.6213,
        longitude: -122.379,
        radiusM: 400,
      }),
    });
    expect(createGfRes.status).toBe(201);
    const { geofence: createdGf } = (await createGfRes.json()) as {
      geofence: { id: string; name: string };
    };

    const createTariffRes = await app.request('/api/tariffs', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Airport Flat Rate',
        geofenceId: createdGf.id,
        pricePerKwh: 0.42,
        currency: 'USD',
        isDefault: false,
      }),
    });
    expect(createTariffRes.status).toBe(201);
    const { tariff: createdTariff } = (await createTariffRes.json()) as {
      tariff: { id: string; costPerKwh: number; currency: string };
    };
    expect(createdTariff.costPerKwh).toBe(0.42);
    expect(createdTariff.currency).toBe('USD');

    const delTariffRes = await app.request(`/api/tariffs/${createdTariff.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(delTariffRes.status).toBe(200);

    const delGfRes = await app.request(`/api/geofences/${createdGf.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(delGfRes.status).toBe(200);

    // 3. Alerts & Notifiers
    const alertsRes = await app.request('/api/alerts?unacknowledgedOnly=true', {
      headers: authHeaders,
    });
    expect(alertsRes.status).toBe(200);
    const { alerts: unacked } = (await alertsRes.json()) as {
      alerts: Array<{ id: string; acknowledged: boolean }>;
    };
    expect(unacked.length).toBeGreaterThanOrEqual(1);

    const ackRes = await app.request(`/api/alerts/${unacked[0]!.id}/ack`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(ackRes.status).toBe(200);

    const patchAlertCfgRes = await app.request('/api/alerts/config', {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        lowSocThreshold: 15,
        webhookUrl: 'https://hooks.example.test/alerts',
        ntfyUrl: 'https://ntfy.example.test',
        ntfyTopic: 'my-tesla',
      }),
    });
    expect(patchAlertCfgRes.status).toBe(200);

    const testAlertRes = await app.request('/api/alerts/test', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(testAlertRes.status).toBe(200);
    const testAlertData = (await testAlertRes.json()) as { ok: boolean; delivered: string[] };
    expect(testAlertData.ok).toBe(true);
    // In demoMode, outbound webhook/ntfy calls are simulated (never sent externally)
    expect(testAlertData.delivered).toEqual(['simulated']);
    expect(dispatchedUrls).toHaveLength(0);

    // 4. GPX 1.1 Drive Export
    const gpxRes = await app.request('/api/drives/demo-drive-biz-1/export.gpx', {
      headers: authHeaders,
    });
    expect(gpxRes.status).toBe(200);
    expect(gpxRes.headers.get('Content-Type')).toContain('application/gpx+xml');
    const gpxText = await gpxRes.text();
    expect(gpxText).toContain('<gpx version="1.1"');
    expect(gpxText).toContain('<trkpt lat="');
    expect(gpxText).toContain('<time>');

    // 5. Full Portable JSON Export
    const jsonExportRes = await app.request('/api/export/json', { headers: authHeaders });
    expect(jsonExportRes.status).toBe(200);
    expect(jsonExportRes.headers.get('Content-Disposition')).toContain(
      'opentelematics-backup.json',
    );
    const backup = (await jsonExportRes.json()) as {
      version: string;
      vehicles: unknown[];
      drives: unknown[];
      charges: unknown[];
      parkingSessions: unknown[];
      geofences: unknown[];
      tariffs: unknown[];
    };
    expect(backup.version).toBe('1.0');
    expect(backup.vehicles.length).toBeGreaterThanOrEqual(2);
    expect(backup.drives.length).toBeGreaterThanOrEqual(4);
    expect(backup.charges.length).toBeGreaterThanOrEqual(2);
    expect(backup.parkingSessions.length).toBeGreaterThanOrEqual(3);
    expect(backup.geofences.length).toBeGreaterThanOrEqual(2);
    expect(backup.tariffs.length).toBeGreaterThanOrEqual(2);

    // 6. TeslaMate / CSV Import (Drives + Charges)
    const drivesImportRes = await app.request('/api/import/csv', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        vehicleId: primaryId,
        type: 'drives',
        csv: [
          'start_date,end_date,distance,energy_used_kwh,tag,notes',
          '2026-01-10T08:00:00Z,2026-01-10T08:30:00Z,32.5,5.4,business,"TeslaMate imported trip"',
          'invalid-date,,10,1.5,private,"Should be skipped"',
        ].join('\n'),
      }),
    });
    expect(drivesImportRes.status).toBe(200);
    expect(await drivesImportRes.json()).toEqual({ importedCount: 1, skippedCount: 1 });

    const chargesImportRes = await app.request('/api/import/csv', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        vehicleId: primaryId,
        type: 'charges',
        csv: [
          'start_date,end_date,charge_energy_added,cost,currency,tag,invoice_number',
          '2026-01-09T22:00:00Z,2026-01-10T02:00:00Z,40.0,12.00,EUR,business,TM-INV-001',
        ].join('\n'),
      }),
    });
    expect(chargesImportRes.status).toBe(200);
    expect(await chargesImportRes.json()).toEqual({ importedCount: 1, skippedCount: 0 });

    // 7. Persistent Audit Logs
    const auditRes = await app.request('/api/audit-logs?limit=50', { headers: authHeaders });
    expect(auditRes.status).toBe(200);
    const { logs } = (await auditRes.json()) as {
      logs: Array<{ action: string; resource: string }>;
    };
    const actions = new Set(logs.map((l) => l.action));
    expect(actions.has('auth.demo_login')).toBe(true);
    expect(actions.has('geofence.upsert')).toBe(true);
    expect(actions.has('tariff.upsert')).toBe(true);
    expect(actions.has('alerts.config_update')).toBe(true);
    expect(actions.has('export.json')).toBe(true);
    expect(actions.has('import.csv')).toBe(true);

    driver.close();
  });

  it('supports Personal Access Tokens (read-only GET, 403 on mutations, 401 when revoked), OpenAPI 3.1, Charge Curve, Privacy pause+prune, Receipt validation, and SSE stream', async () => {
    const { app, driver } = await createTestHarness({ demoMode: true });

    const loginRes = await app.request('/api/auth/demo-login', { method: 'POST' });
    const { token } = (await loginRes.json()) as { token: string };
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // 1. Personal Access Tokens
    const createPatRes = await app.request('/api/tokens', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Grafana Read-Only', expiresInDays: 30 }),
    });
    expect(createPatRes.status).toBe(201);
    const createdPat = (await createPatRes.json()) as {
      rawToken: string;
      token: { id: string; name: string; tokenPrefix: string; tokenHash?: string };
    };
    expect(createdPat.rawToken.startsWith('ot_pat_')).toBe(true);
    expect(createdPat.token.tokenHash).toBeUndefined();

    const listPatRes = await app.request('/api/tokens', { headers: authHeaders });
    expect(listPatRes.status).toBe(200);
    const { tokens } = (await listPatRes.json()) as {
      tokens: Array<{ id: string; tokenHash?: string }>;
    };
    expect(tokens).toHaveLength(1);
    expect(tokens[0]!.tokenHash).toBeUndefined();

    // PAT allows GET
    const patGetRes = await app.request('/api/vehicles', {
      headers: { Authorization: `Bearer ${createdPat.rawToken}` },
    });
    expect(patGetRes.status).toBe(200);

    // PAT rejects non-GET with 403 PAT_READ_ONLY
    const patPostRes = await app.request('/api/budget', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${createdPat.rawToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ monthlyHardCapUsd: 20 }),
    });
    expect(patPostRes.status).toBe(403);
    const patErr = (await patPostRes.json()) as { error: string };
    expect(patErr.error).toBe('PAT_READ_ONLY');

    // Revoke PAT -> 401
    const revokeRes = await app.request(`/api/tokens/${createdPat.token.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(revokeRes.status).toBe(200);

    const revokedGetRes = await app.request('/api/vehicles', {
      headers: { Authorization: `Bearer ${createdPat.rawToken}` },
    });
    expect(revokedGetRes.status).toBe(401);

    // 2. OpenAPI 3.1 JSON
    const openapiRes = await app.request('/api/openapi.json', { headers: authHeaders });
    expect(openapiRes.status).toBe(200);
    const spec = (await openapiRes.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.paths['/api/vehicles']).toBeDefined();
    expect(spec.paths['/api/charges/{chargeId}']).toBeDefined();
    expect(spec.paths['/api/events/stream']).toBeDefined();
    expect(spec.paths['/api/tokens']).toBeDefined();
    expect(spec.paths['/api/privacy']).toBeDefined();

    // 3. Charge Session Detail & Charge Curve
    const curveRes = await app.request('/api/charges/demo-charge-dc-2', {
      headers: authHeaders,
    });
    expect(curveRes.status).toBe(200);
    const curveData = (await curveRes.json()) as {
      charge: { id: string };
      curve: Array<{
        timestamp: number;
        soc: number | null;
        powerKw: number | null;
        voltageV: number | null;
        currentA: number | null;
      }>;
    };
    expect(curveData.charge.id).toBe('demo-charge-dc-2');
    expect(curveData.curve.length).toBeGreaterThanOrEqual(6);
    expect(curveData.curve[0]!.powerKw).toBe(148);
    expect(curveData.curve[curveData.curve.length - 1]!.soc).toBe(82);

    // 4. Receipt MIME & size validation (400 INVALID_RECEIPT)
    const badMimeRes = await app.request('/api/charges/demo-charge-dc-2', {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        receiptMimeType: 'text/html',
        receiptFilename: 'evil.html',
      }),
    });
    expect(badMimeRes.status).toBe(400);
    expect(((await badMimeRes.json()) as { error: string }).error).toBe('INVALID_RECEIPT');

    const oversizedRes = await app.request('/api/charges/demo-charge-dc-2', {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        receiptMimeType: 'application/pdf',
        receiptData: 'A'.repeat(2_850_000),
      }),
    });
    expect(oversizedRes.status).toBe(400);
    expect(((await oversizedRes.json()) as { error: string }).error).toBe('INVALID_RECEIPT');

    // 5. Location Privacy pause + Data Retention prune
    const patchPrivacyRes = await app.request('/api/privacy', {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ pauseLocationLogging: true, retentionDays: 5 }),
    });
    expect(patchPrivacyRes.status).toBe(200);
    const privacyState = (await patchPrivacyRes.json()) as {
      config: { pauseLocationLogging: boolean; retentionDays: number | null };
    };
    expect(privacyState.config).toEqual({ pauseLocationLogging: true, retentionDays: 5 });

    // Poll primary vehicle while pauseLocationLogging=true -> location stripped
    const vehiclesRes = await app.request('/api/vehicles', { headers: authHeaders });
    const { vehicles } = (await vehiclesRes.json()) as { vehicles: Array<{ id: string }> };
    const primaryId = vehicles[0]!.id;

    const pollRes = await app.request(`/api/vehicles/${primaryId}/poll`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(pollRes.status).toBe(200);
    const pollBody = (await pollRes.json()) as {
      polled: boolean;
      snapshot?: { location?: unknown };
    };
    expect(pollBody.polled).toBe(true);
    expect(pollBody.snapshot?.location).toBeUndefined();

    // Prune older snapshots (>5 days old; demo-seed inserts 30d, 20d, 10d snapshots)
    const pruneRes = await app.request('/api/privacy/prune', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ retentionDays: 5 }),
    });
    expect(pruneRes.status).toBe(200);
    const pruneBody = (await pruneRes.json()) as {
      deletedSnapshots: number;
      deletedPositions: number;
      cutoffIso: string;
    };
    expect(pruneBody.deletedSnapshots).toBeGreaterThanOrEqual(3);
    expect(typeof pruneBody.cutoffIso).toBe('string');

    // 6. Single-use 30s realtime ticket + SSE Stream headers & initial connected frame
    const ticketRes = await app.request('/api/realtime/ticket', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(ticketRes.status).toBe(200);
    const { ticket, expiresInSec } = (await ticketRes.json()) as {
      ticket: string;
      expiresInSec: number;
    };
    expect(expiresInSec).toBe(30);

    const sseRes = await app.request(`/api/events/stream?ticket=${encodeURIComponent(ticket)}`);
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('Content-Type')).toContain('text/event-stream');
    expect(sseRes.headers.get('Cache-Control')).toContain('no-cache');

    const reader = sseRes.body!.getReader();
    const firstChunk = await reader.read();
    const decoded = new TextDecoder().decode(firstChunk.value);
    expect(decoded).toContain('event: connected');
    expect(decoded).toContain('"ok":true');
    await reader.cancel();

    // Replaying the consumed single-use ticket MUST fail with 401 TOKEN_REVOKED
    const replaySse = await app.request(`/api/events/stream?ticket=${encodeURIComponent(ticket)}`);
    expect(replaySse.status).toBe(401);

    driver.close();
  });

  it('CRIT-01: blocks pre-MFA tokens from re-enrolling MFA when user already has MFA enabled', async () => {
    const { app, driver } = await createTestHarness({ demoMode: false });

    // 1. Setup owner & enroll + verify MFA
    const setupRes = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'sec@example.com',
        password: 'super-strong-password',
      }),
    });
    const { token: setupToken } = (await setupRes.json()) as { token: string };

    const enrollRes = await app.request('/api/auth/mfa/enroll', {
      method: 'POST',
      headers: { Authorization: `Bearer ${setupToken}` },
    });
    const { secret } = (await enrollRes.json()) as { secret: string };
    const code = await generateTotpCode(secret);

    const verifyRes = await app.request('/api/auth/mfa/verify', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${setupToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code }),
    });
    expect(verifyRes.status).toBe(200);

    // 2. Fresh login returns pre-MFA token (mfaVerified: false)
    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'sec@example.com',
        password: 'super-strong-password',
      }),
    });
    expect(loginRes.status).toBe(200);
    const { token: preMfaToken } = (await loginRes.json()) as { token: string };

    // 3. Attempting to call /api/auth/mfa/enroll with pre-MFA token MUST be blocked (403)
    const hijackRes = await app.request('/api/auth/mfa/enroll', {
      method: 'POST',
      headers: { Authorization: `Bearer ${preMfaToken}` },
    });
    expect(hijackRes.status).toBe(403);
    expect(((await hijackRes.json()) as { error: string }).error).toBe('MFA_ALREADY_ENROLLED');

    driver.close();
  });

  it('completes Tesla OAuth callback with partner registration, vehicle sync, and /api/onboarding/tesla/sync', async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/oauth2/v3/token')) {
        const bodyText = typeof init?.body === 'string' ? init.body : '';
        if (bodyText.includes('grant_type=client_credentials')) {
          return Response.json({
            access_token: 'partner-tok-123',
            expires_in: 3600,
            token_type: 'Bearer',
          });
        }
        return Response.json({
          access_token: 'tesla-user-tok-abc',
          refresh_token: 'tesla-ref-tok-xyz',
          expires_in: 28800,
          token_type: 'Bearer',
          scope: 'openid offline_access user_data vehicle_device_data vehicle_location',
        });
      }
      if (url.includes('/api/1/partner_accounts')) {
        return Response.json({ response: { domain: 'telemetry.example.com' } });
      }
      if (url.endsWith('/api/1/vehicles')) {
        return Response.json({
          response: [
            {
              id: 123456,
              vehicle_id: 987654,
              vin: '5YJ3E1EA1PF000123',
              display_name: 'My Model 3',
              state: 'online',
            },
          ],
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    // [H-2] Verify Demo Mode blocks mutating onboarding endpoints with 403 DEMO_MODE
    const demoHarness = await createTestHarness({ demoMode: true, fetchImpl: mockFetch });
    const demoLogin = await demoHarness.app.request('/api/auth/demo-login', { method: 'POST' });
    const { token: demoToken } = (await demoLogin.json()) as { token: string };
    const demoBlocked = await demoHarness.app.request('/api/onboarding/tesla/generate-keys', {
      method: 'POST',
      headers: { Authorization: `Bearer ${demoToken}` },
    });
    expect(demoBlocked.status).toBe(403);
    demoHarness.driver.close();

    const { app, driver } = await createTestHarness({ demoMode: false, fetchImpl: mockFetch });
    const setupRes = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'tesla-owner@example.com', password: 'strong-password-123' }),
    });
    const { token: preToken } = (await setupRes.json()) as { token: string };
    const enrollRes = await app.request('/api/auth/mfa/enroll', {
      method: 'POST',
      headers: { Authorization: `Bearer ${preToken}` },
    });
    const { secret } = (await enrollRes.json()) as { secret: string };
    const totpCode = await generateTotpCode(secret);
    const verifyRes = await app.request('/api/auth/mfa/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${preToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: totpCode }),
    });
    const { token } = (await verifyRes.json()) as { token: string };
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // [H-3] Invalid redirectUri path or private host rejected
    const badRedirect = await app.request('/api/onboarding/tesla/oauth/start', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientId: 'tesla-client-id',
        redirectUri: 'https://evil.example.com/wrong-path',
        region: 'eu',
      }),
    });
    expect(badRedirect.status).toBe(400);

    // 1. Start OAuth
    const startRes = await app.request('/api/onboarding/tesla/oauth/start', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientId: 'tesla-client-id',
        clientSecret: 'tesla-client-secret',
        redirectUri: 'https://telemetry.example.com/oauth/tesla/callback',
        region: 'eu',
        domain: 'telemetry.example.com',
      }),
    });
    expect(startRes.status).toBe(200);
    const { state } = (await startRes.json()) as { state: string };

    // 2. Callback exchanges code, registers partner domain, and syncs vehicles
    const cbRes = await app.request('/api/onboarding/tesla/oauth/callback', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ code: 'auth-code-999', state }),
    });
    expect(cbRes.status).toBe(200);
    const cbData = (await cbRes.json()) as {
      connected: boolean;
      region: string;
      partnerRegistered: boolean;
      vehiclesSynced: number;
    };
    expect(cbData).toMatchObject({
      connected: true,
      region: 'eu',
      partnerRegistered: true,
      vehiclesSynced: 1,
    });

    // 3. Synced Tesla vehicle is in /api/vehicles
    const vehiclesRes = await app.request('/api/vehicles', { headers: authHeaders });
    const { vehicles } = (await vehiclesRes.json()) as {
      vehicles: Array<{ id: string; providerId: string; displayName: string }>;
    };
    expect(
      vehicles.some(
        (v) =>
          v.id === 'tesla-123456' &&
          v.providerId === 'tesla-fleet' &&
          v.displayName === 'My Model 3',
      ),
    ).toBe(true);

    // 4. Manual /api/onboarding/tesla/sync works via loadTeslaProviderFromStorage
    const syncRes = await app.request('/api/onboarding/tesla/sync', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(syncRes.status).toBe(200);
    const syncData = (await syncRes.json()) as { ok: boolean; vehiclesSynced: number };
    expect(syncData).toMatchObject({ ok: true, vehiclesSynced: 1 });

    driver.close();
  });

  it('syncs opt-in Tesla Supercharger billing history & PDF receipts via /api/onboarding/tesla/sync-receipts', async () => {
    let grantBillingScope = false;
    const pdfBytes = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/oauth2/v3/token')) {
        const bodyText = typeof init?.body === 'string' ? init.body : '';
        if (bodyText.includes('grant_type=client_credentials')) {
          return Response.json({ access_token: 'partner-tok', expires_in: 3600, token_type: 'Bearer' });
        }
        return Response.json({
          access_token: 'tesla-user-tok-billing',
          refresh_token: 'tesla-ref-tok-billing',
          expires_in: 28800,
          token_type: 'Bearer',
          scope: grantBillingScope
            ? 'openid offline_access user_data vehicle_device_data vehicle_location vehicle_charging_cmds'
            : 'openid offline_access user_data vehicle_device_data vehicle_location',
        });
      }
      if (url.includes('/api/1/partner_accounts')) {
        return Response.json({ response: { domain: 'telemetry.example.com' } });
      }
      if (url.endsWith('/api/1/vehicles')) {
        return Response.json({
          response: [
            {
              id: 777001,
              vehicle_id: 777002,
              vin: '5YJ3E1EA1PF777001',
              display_name: 'Model Y Billing',
              state: 'online',
            },
          ],
        });
      }
      if (url.includes('/api/1/dx/charging/history')) {
        return Response.json({
          data: [
            {
              sessionId: 424242,
              vin: '5YJ3E1EA1PF777001',
              siteLocationName: 'Frankfurt Supercharger',
              chargeStartDateTime: '2026-12-18T12:00:00Z',
              chargeStopDateTime: '2026-12-18T12:28:00Z',
              fees: [{ feeType: 'CHARGING', currencyCode: 'EUR', totalDue: 21.6, usageBase: 48.0, usageTier1: 48.0, uom: 'kWh' }],
              invoices: [{ fileName: 'sc-424242.pdf', contentId: 'inv-424242', invoiceType: 'INVOICE' }],
            },
          ],
        });
      }
      if (url.endsWith('/api/1/dx/charging/invoice/inv-424242')) {
        return new Response(pdfBytes, {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const { app, driver } = await createTestHarness({ demoMode: false, fetchImpl: mockFetch });

    // Setup owner + MFA
    const setupRes = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'billing@example.com', password: 'strong-password-123' }),
    });
    const { token: preToken } = (await setupRes.json()) as { token: string };
    const enrollRes = await app.request('/api/auth/mfa/enroll', {
      method: 'POST',
      headers: { Authorization: `Bearer ${preToken}` },
    });
    const { secret } = (await enrollRes.json()) as { secret: string };
    const code = await generateTotpCode(secret);
    const verifyRes = await app.request('/api/auth/mfa/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${preToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const { token } = (await verifyRes.json()) as { token: string };
    const authHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    // 1. Connect WITHOUT opt-in scope -> sync-receipts returns 403 SCOPE_REQUIRED
    const start1 = await app.request('/api/onboarding/tesla/oauth/start', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientId: 'cid',
        redirectUri: 'https://telemetry.example.com/oauth/tesla/callback',
        region: 'eu',
      }),
    });
    const { state: state1, authorizeUrl: url1 } = (await start1.json()) as {
      state: string;
      authorizeUrl: string;
    };
    expect(url1).not.toContain('vehicle_charging_cmds');
    await app.request('/api/onboarding/tesla/oauth/callback', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ code: 'c1', state: state1 }),
    });
    const deniedSync = await app.request('/api/onboarding/tesla/sync-receipts', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(deniedSync.status).toBe(403);
    expect(((await deniedSync.json()) as { error: string }).error).toBe('SCOPE_REQUIRED');

    // 2. Re-connect WITH opt-in includeChargingBilling: true -> sync-receipts imports session + PDF
    grantBillingScope = true;
    const start2 = await app.request('/api/onboarding/tesla/oauth/start', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientId: 'cid',
        redirectUri: 'https://telemetry.example.com/oauth/tesla/callback',
        region: 'eu',
        includeChargingBilling: true,
      }),
    });
    const { state: state2, authorizeUrl: url2 } = (await start2.json()) as {
      state: string;
      authorizeUrl: string;
    };
    expect(url2).toContain('vehicle_charging_cmds');
    const cb2 = await app.request('/api/onboarding/tesla/oauth/callback', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ code: 'c2', state: state2 }),
    });
    expect(((await cb2.json()) as { chargingBillingEnabled: boolean }).chargingBillingEnabled).toBe(true);

    const syncRes = await app.request('/api/onboarding/tesla/sync-receipts', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ days: 90 }),
    });
    expect(syncRes.status).toBe(200);
    const syncData = (await syncRes.json()) as {
      ok: boolean;
      createdSessions: number;
      receiptsAttached: number;
    };
    expect(syncData).toMatchObject({ ok: true, createdSessions: 1, receiptsAttached: 1 });

    // Verify full charge session has invoiceNumber, cost, and PDF receiptData
    const chargeDetail = await app.request('/api/charges/tesla-sc-424242', { headers: authHeaders });
    expect(chargeDetail.status).toBe(200);
    const { charge } = (await chargeDetail.json()) as {
      charge: {
        cost: number;
        currency: string;
        energyAddedKwh: number;
        invoiceNumber: string;
        receiptFilename: string;
        receiptMimeType: string;
        receiptData: string;
      };
    };
    expect(charge.cost).toBe(21.6);
    expect(charge.currency).toBe('EUR');
    expect(charge.energyAddedKwh).toBe(48);
    expect(charge.invoiceNumber).toBe('TESLA-SC-424242');
    expect(charge.receiptFilename).toBe('sc-424242.pdf');
    expect(charge.receiptMimeType).toBe('application/pdf');
    expect(charge.receiptData.startsWith('data:application/pdf;base64,')).toBe(true);

    driver.close();
  });

  it('completes Volvo Cars OAuth callback and syncs vehicles via /api/onboarding/volvo/*', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/as/token.oauth2')) {
        return Response.json({
          access_token: 'volvo-access-tok',
          refresh_token: 'volvo-refresh-tok',
          expires_in: 3600,
          token_type: 'Bearer',
          scope: 'openid conve:vehicle_relation conve:odometer_status energy:state:read',
        });
      }
      if (url.endsWith('/connected-vehicle/v2/vehicles')) {
        return Response.json({ data: [{ vin: 'YV1EX30TEST000001' }] });
      }
      if (url.endsWith('/connected-vehicle/v2/vehicles/YV1EX30TEST000001')) {
        return Response.json({
          data: {
            vin: 'YV1EX30TEST000001',
            modelYear: 2025,
            descriptions: { model: 'EX30' },
            externalColour: 'Cloud Blue',
            batteryCapacityKWH: 69,
          },
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const { app, driver } = await createTestHarness({ demoMode: false, fetchImpl: mockFetch });
    const setupRes = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'volvo-owner@example.com', password: 'strong-password-123' }),
    });
    const { token: preToken } = (await setupRes.json()) as { token: string };
    const enrollRes = await app.request('/api/auth/mfa/enroll', {
      method: 'POST',
      headers: { Authorization: `Bearer ${preToken}` },
    });
    const { secret } = (await enrollRes.json()) as { secret: string };
    const totpCode = await generateTotpCode(secret);
    const verifyRes = await app.request('/api/auth/mfa/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${preToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: totpCode }),
    });
    const { token } = (await verifyRes.json()) as { token: string };
    const authHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const startRes = await app.request('/api/onboarding/volvo/oauth/start', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientId: 'volvo-cid',
        vccApiKey: 'vcc-key-123',
        redirectUri: 'https://telemetry.example.com/oauth/volvo/callback',
      }),
    });
    expect(startRes.status).toBe(200);
    const { state, authorizeUrl } = (await startRes.json()) as {
      state: string;
      authorizeUrl: string;
    };
    expect(authorizeUrl).toContain('volvoid.eu.volvocars.com');

    const cbRes = await app.request('/api/onboarding/volvo/oauth/callback', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ code: 'volvo-code-1', state }),
    });
    expect(cbRes.status).toBe(200);
    expect(await cbRes.json()).toMatchObject({ connected: true, vehiclesSynced: 1 });

    const vehiclesRes = await app.request('/api/vehicles', { headers: authHeaders });
    const { vehicles } = (await vehiclesRes.json()) as {
      vehicles: Array<{ id: string; providerId: string; displayName: string }>;
    };
    expect(
      vehicles.some(
        (v) =>
          v.id === 'volvo-YV1EX30TEST000001' &&
          v.providerId === 'volvo-connected' &&
          v.displayName === '2025 Volvo EX30',
      ),
    ).toBe(true);

    const syncRes = await app.request('/api/onboarding/volvo/sync', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(syncRes.status).toBe(200);
    expect(await syncRes.json()).toMatchObject({ ok: true, vehiclesSynced: 1 });

    driver.close();
  });

  it('refuses OAuth sign-in when the provider has not verified the email, even if it is allowed', async () => {
    const driver = new NodeSqliteSqlDriver(':memory:');
    await runMigrations(driver);
    const storage = new SqliteStorageAdapter(driver);
    const providers = new ProviderRegistry();
    const simulator = new SimulatorProvider({ initialNowMs: 1_750_000_000_000 });
    providers.register(simulator);
    const identityProviders = new IdentityProviderRegistry();
    identityProviders.register({
      id: 'google',
      displayName: 'Google',
      protocol: 'oidc',
      buildAuthorizeUrl(state, redirectUri) {
        return `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}&redirect_uri=${encodeURIComponent(redirectUri)}`;
      },
      async exchangeCode() {
        return { providerId: 'google', subject: 'goog-unverified', email: 'allowed@example.com', emailVerified: false };
      },
    });
    const app = createApp({
      storage,
      providers,
      identityProviders,
      costGovernor: new CostGovernor(),
      encryptionKey: TEST_ENC_KEY,
      sessionSecret: TEST_SESS_SECRET,
      demoMode: false,
      simulator,
      runtime: 'test',
      allowedOAuthEmails: ['allowed@example.com'],
    });

    const start = await app.request('/api/auth/oauth/google/start');
    const cookie = (start.headers.get('Set-Cookie') ?? '').split(';')[0]!;
    const state = new URL(start.headers.get('Location')!).searchParams.get('state')!;
    const res = await app.request(`/api/auth/oauth/google/callback?code=abc&state=${encodeURIComponent(state)}`, {
      headers: { Cookie: cookie },
    });

    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe('EMAIL_NOT_VERIFIED');
    expect(await storage.getUserByProviderSubject('google', 'goog-unverified')).toBeNull();
  });

  it('WP-17 security regression suite: persistent rate limit across createApp, OAuth self-reg block, JWT logout revocation, TOTP replay, CSV formula escape, receipt magic bytes, SSRF, and PAT isolation', async () => {
    const driver = new NodeSqliteSqlDriver(':memory:');
    await runMigrations(driver);
    const storage = new SqliteStorageAdapter(driver);
    const providers = new ProviderRegistry();
    const simulator = new SimulatorProvider({ initialNowMs: 1_750_000_000_000 });
    providers.register(simulator);

    const mockIdentityProviders = new IdentityProviderRegistry();
    mockIdentityProviders.register({
      id: 'google',
      displayName: 'Google',
      protocol: 'oidc',
      buildAuthorizeUrl(state, redirectUri) {
        return `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}&redirect_uri=${encodeURIComponent(redirectUri)}`;
      },
      async exchangeCode() {
        return {
          providerId: 'google',
          subject: 'goog-sub-999',
          email: 'stranger@example.com',
          emailVerified: true,
          name: 'Uninvited Stranger',
        };
      },
    });

    const makeApp = () =>
      createApp({
        storage,
        providers,
        identityProviders: mockIdentityProviders,
        costGovernor: new CostGovernor(),
        encryptionKey: TEST_ENC_KEY,
        sessionSecret: TEST_SESS_SECRET,
        demoMode: false,
        simulator,
        runtime: 'node',
        authRateLimit: { maxAttempts: 2, windowMs: 60_000 },
        allowedOAuthEmails: ['allowed@example.com'],
      });

    // 1. [CRIT-03] Persistent rate limiter across fresh createApp(deps) instances
    const app1 = makeApp();
    const r1 = await app1.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'missing@example.com', password: 'wrongpassword' }),
    });
    expect(r1.status).toBe(401);

    const app2 = makeApp();
    const r2 = await app2.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'missing@example.com', password: 'wrongpassword' }),
    });
    expect(r2.status).toBe(401);

    // 3rd request on a brand-new createApp() instance MUST still hit 429!
    const app3 = makeApp();
    const r3 = await app3.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'missing@example.com', password: 'wrongpassword' }),
    });
    expect(r3.status).toBe(429);
    expect(Number(r3.headers.get('Retry-After'))).toBeGreaterThan(0);

    // 2. [CRIT-02 & HIGH-07] OAuth state cookie + open self-registration blocked with 403
    const oauthStartRes = await app3.request('/api/auth/oauth/google/start');
    expect(oauthStartRes.status).toBe(302);
    const setCookie = oauthStartRes.headers.get('Set-Cookie') ?? '';
    expect(setCookie).toContain('ot_oauth_state=');
    expect(setCookie).toContain('HttpOnly');
    const cookiePair = setCookie.split(';')[0]!;
    const redirectLocation = new URL(oauthStartRes.headers.get('Location')!);
    const stateParam = redirectLocation.searchParams.get('state')!;

    // Missing cookie -> 400 INVALID_STATE
    const noCookieCb = await app3.request(
      `/api/auth/oauth/google/callback?code=abc&state=${encodeURIComponent(stateParam)}`,
    );
    expect(noCookieCb.status).toBe(400);

    // Valid cookie, but stranger@example.com not in allowedOAuthEmails -> 403 REGISTRATION_DISABLED
    const blockedOAuthCb = await app3.request(
      `/api/auth/oauth/google/callback?code=abc&state=${encodeURIComponent(stateParam)}`,
      { headers: { Cookie: cookiePair } },
    );
    expect(blockedOAuthCb.status).toBe(403);
    expect(((await blockedOAuthCb.json()) as { error: string }).error).toBe('REGISTRATION_DISABLED');

    // 3. [HIGH-10] TOTP replay protection & Logout JWT revocation
    const appMain = createApp({
      storage,
      providers,
      identityProviders: mockIdentityProviders,
      costGovernor: new CostGovernor(),
      encryptionKey: TEST_ENC_KEY,
      sessionSecret: TEST_SESS_SECRET,
      demoMode: false,
      simulator,
      runtime: 'test',
      authRateLimit: { maxAttempts: 50, windowMs: 60_000 },
    });

    const setupRes = await appMain.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'strong-password-123' }),
    });
    expect(setupRes.status).toBe(201);
    const { token: setupToken, user: ownerUser } = (await setupRes.json()) as {
      token: string;
      user: { id: string };
    };

    const enrollRes = await appMain.request('/api/auth/mfa/enroll', {
      method: 'POST',
      headers: { Authorization: `Bearer ${setupToken}` },
    });
    const { secret } = (await enrollRes.json()) as { secret: string };
    const totpCode = await generateTotpCode(secret);

    const verify1 = await appMain.request('/api/auth/mfa/verify', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${setupToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code: totpCode }),
    });
    expect(verify1.status).toBe(200);
    const { token: mfaToken } = (await verify1.json()) as { token: string };

    // Pre-MFA setupToken was revoked on verify -> 401 TOKEN_REVOKED
    const reusedPreMfa = await appMain.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${setupToken}` },
    });
    expect(reusedPreMfa.status).toBe(401);
    expect(((await reusedPreMfa.json()) as { error: string }).error).toBe('TOKEN_REVOKED');

    // Fresh login + replaying the exact same TOTP code within the same 30s step -> 401 TOTP_REPLAYED
    const login2 = await appMain.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'strong-password-123' }),
    });
    const { token: preMfa2 } = (await login2.json()) as { token: string };
    const replayRes = await appMain.request('/api/auth/mfa/verify', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${preMfa2}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code: totpCode }),
    });
    expect(replayRes.status).toBe(401);
    expect(((await replayRes.json()) as { error: string }).error).toBe('TOTP_REPLAYED');

    const authHeaders = {
      Authorization: `Bearer ${mfaToken}`,
      'Content-Type': 'application/json',
    };

    // 4. [HIGH-01] SSRF private URL rejected on PATCH /api/alerts/config
    const ssrfRes = await appMain.request('/api/alerts/config', {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ webhookUrl: 'http://169.254.169.254/latest/meta-data/' }),
    });
    expect(ssrfRes.status).toBe(400);
    expect(((await ssrfRes.json()) as { error: string }).error).toBe('INVALID_URL');

    const ssrfPrivateHttps = await appMain.request('/api/alerts/config', {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ webhookUrl: 'https://127.0.0.1/internal' }),
    });
    expect(ssrfPrivateHttps.status).toBe(400);

    // 5. [HIGH-02 & HIGH-03] CSV formula injection escape + receipt magic-byte mismatch
    await storage.upsertVehicle({
      id: 'veh-sec-1',
      providerId: 'simulator',
      externalId: 'sim-model-y',
      displayName: 'Sec Model Y',
      make: 'Tesla',
      capabilities: ['battery', 'location'],
      onlineState: 'online',
      state: 'parked',
      pollingProfile: 'frugal',
      pollingEnabled: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    await storage.upsertDrive({
      id: 'drv-formula-1',
      vehicleId: 'veh-sec-1',
      startedAt: Date.now() - 10_000,
      endedAt: Date.now(),
      status: 'completed',
      distanceKm: 10,
      durationSec: 600,
      tag: 'business',
      notes: '=CMD|" /C calc"!A0',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    const csvRes = await appMain.request('/api/vehicles/veh-sec-1/drives/export.csv', {
      headers: authHeaders,
    });
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain("'=CMD|");

    await storage.upsertChargeSession({
      id: 'chg-sec-1',
      vehicleId: 'veh-sec-1',
      startedAt: Date.now() - 20_000,
      endedAt: Date.now() - 10_000,
      status: 'completed',
      energyAddedKwh: 20,
      maxPowerKw: 11,
      chargerType: 'ac',
      durationSec: 1000,
      tag: 'business',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    // Fake PNG data URI with HTML bytes -> 400 INVALID_RECEIPT
    const badMagicRes = await appMain.request('/api/charges/chg-sec-1', {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        receiptMimeType: 'image/png',
        receiptData: `data:image/png;base64,${btoa('<html>not a png</html>')}`,
      }),
    });
    expect(badMagicRes.status).toBe(400);
    expect(((await badMagicRes.json()) as { error: string }).error).toBe('INVALID_RECEIPT');

    // 6. [HIGH-09] PAT blocked on /api/alerts/config & /api/export/json, and cross-user revoke returns 404
    const patCreateRes = await appMain.request('/api/tokens', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Monitor', scopes: ['read:vehicles'] }),
    });
    expect(patCreateRes.status).toBe(201);
    const { rawToken, token: patRecord } = (await patCreateRes.json()) as {
      rawToken: string;
      token: { id: string };
    };

    const patAlertCfg = await appMain.request('/api/alerts/config', {
      headers: { Authorization: `Bearer ${rawToken}` },
    });
    expect(patAlertCfg.status).toBe(403);

    const patExportJson = await appMain.request('/api/export/json', {
      headers: { Authorization: `Bearer ${rawToken}` },
    });
    expect(patExportJson.status).toBe(403);

    // Another owner-role token with different userId cannot revoke ownerUser's PAT -> 404
    const otherOwnerToken = await signSessionToken<SessionPayload>(
      { sub: 'other-user-id', email: 'other@example.com', role: 'owner', mfaVerified: true },
      TEST_SESS_SECRET,
    );
    const crossUserRevoke = await appMain.request(`/api/tokens/${patRecord.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${otherOwnerToken}` },
    });
    expect(crossUserRevoke.status).toBe(404);
    expect(ownerUser.id).not.toBe('other-user-id');

    // 7. [HIGH-10] Logout revokes session JWT -> 401 TOKEN_REVOKED
    const logoutRes = await appMain.request('/api/auth/logout', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await appMain.request('/api/vehicles', {
      headers: authHeaders,
    });
    expect(afterLogout.status).toBe(401);
    expect(((await afterLogout.json()) as { error: string }).error).toBe('TOKEN_REVOKED');

    driver.close();
  });

  it('WP-18 closure: PAT scope enforcement (403 INSUFFICIENT_SCOPE), raw ?token= rejected on CSV, alert config null clearing, and offset=1000', async () => {
    const { app, driver } = await createTestHarness({ demoMode: true });
    const loginRes = await app.request('/api/auth/demo-login', { method: 'POST' });
    const { token } = (await loginRes.json()) as { token: string };
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // 1. PAT with only read:alerts gets 403 INSUFFICIENT_SCOPE on GET /api/vehicles, 200 on GET /api/alerts
    const patRes = await app.request('/api/tokens', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Alerts Only', scopes: ['read:alerts'] }),
    });
    expect(patRes.status).toBe(201);
    const { rawToken } = (await patRes.json()) as { rawToken: string };

    const vehiclesBlocked = await app.request('/api/vehicles', {
      headers: { Authorization: `Bearer ${rawToken}` },
    });
    expect(vehiclesBlocked.status).toBe(403);
    expect(((await vehiclesBlocked.json()) as { error: string }).error).toBe('INSUFFICIENT_SCOPE');

    const alertsAllowed = await app.request('/api/alerts', {
      headers: { Authorization: `Bearer ${rawToken}` },
    });
    expect(alertsAllowed.status).toBe(200);

    // 2. Raw ?token= is rejected on CSV export (401)
    const vehiclesRes = await app.request('/api/vehicles', { headers: authHeaders });
    const { vehicles } = (await vehiclesRes.json()) as { vehicles: Array<{ id: string }> };
    const primaryId = vehicles[0]!.id;

    const queryTokenCsv = await app.request(
      `/api/vehicles/${primaryId}/drives/export.csv?token=${encodeURIComponent(token)}`,
    );
    expect(queryTokenCsv.status).toBe(401);

    // 3. PATCH /api/alerts/config accepts null to clear webhookUrl
    const setHook = await app.request('/api/alerts/config', {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ webhookUrl: 'https://hooks.example.test/ok' }),
    });
    expect(setHook.status).toBe(200);

    const clearHook = await app.request('/api/alerts/config', {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ webhookUrl: null }),
    });
    expect(clearHook.status).toBe(200);
    const clearedCfg = (await clearHook.json()) as { config: { webhookUrl?: string } };
    expect(clearedCfg.config.webhookUrl).toBeUndefined();

    // 4. ?offset=1000 works without clamping to 500
    const offsetRes = await app.request(
      `/api/vehicles/${primaryId}/drives?limit=10&offset=1000`,
      { headers: authHeaders },
    );
    expect(offsetRes.status).toBe(200);
    const { drives } = (await offsetRes.json()) as { drives: unknown[] };
    expect(drives).toHaveLength(0);

    driver.close();
  });

  it('WP-20..WP-24: Auto-Tag rules + retag, TOU tariff, Advanced Analytics, Maintenance + TCO, Expiring Share Links with Home Fuzzing, Year in Review, Solar Share & Digests', async () => {
    const { app, storage, driver } = await createTestHarness({ demoMode: true });
    const loginRes = await app.request('/api/auth/demo-login', { method: 'POST' });
    const { token } = (await loginRes.json()) as { token: string };
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const vehiclesRes = await app.request('/api/vehicles', { headers: authHeaders });
    const { vehicles } = (await vehiclesRes.json()) as { vehicles: Array<{ id: string }> };
    const primaryId = vehicles[0]!.id;

    // 1. WP-20: Auto-Tag Rules CRUD + Retag + TOU Tariff
    const rulesListRes = await app.request('/api/auto-tag-rules', { headers: authHeaders });
    expect(rulesListRes.status).toBe(200);
    const { rules: seededRules } = (await rulesListRes.json()) as { rules: Array<{ id: string }> };
    expect(seededRules.length).toBeGreaterThanOrEqual(1);

    const createRuleRes = await app.request('/api/auto-tag-rules', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Catch-All Private',
        tag: 'private',
        priority: 1,
        enabled: true,
      }),
    });
    expect(createRuleRes.status).toBe(201);
    const { rule: createdRule } = (await createRuleRes.json()) as { rule: { id: string } };

    const retagRes = await app.request(`/api/vehicles/${primaryId}/drives/retag`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(retagRes.status).toBe(200);
    const { updatedCount } = (await retagRes.json()) as { updatedCount: number };
    expect(updatedCount).toBeGreaterThanOrEqual(1);

    const delRuleRes = await app.request(`/api/auto-tag-rules/${createdRule.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(delRuleRes.status).toBe(200);

    const touTariffRes = await app.request('/api/tariffs', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'TOU Super Off-Peak',
        costPerKwh: 0.35,
        currency: 'EUR',
        touSchedule: [
          { startHour: 23, endHour: 6, costPerKwh: 0.14 },
          { startHour: 16, endHour: 21, costPerKwh: 0.48, daysOfWeek: [1, 2, 3, 4, 5] },
        ],
      }),
    });
    expect(touTariffRes.status).toBe(201);
    const { tariff: touTariff } = (await touTariffRes.json()) as {
      tariff: { touSchedule?: unknown[] };
    };
    expect(touTariff.touSchedule).toHaveLength(2);

    // 2. WP-21: Advanced Trip Analytics
    const advRes = await app.request(`/api/vehicles/${primaryId}/analytics/advanced`, {
      headers: authHeaders,
    });
    expect(advRes.status).toBe(200);
    const advData = (await advRes.json()) as {
      roadTrips: unknown[];
      efficiencyMatrix: unknown[];
      sentryCost: { totalSentryHours: number; estimatedCost: number };
    };
    expect(Array.isArray(advData.roadTrips)).toBe(true);
    expect(advData.efficiencyMatrix.length).toBeGreaterThanOrEqual(1);
    expect(advData.sentryCost.totalSentryHours).toBeGreaterThan(0);

    // 3. WP-22: Maintenance Tracker & TCO
    const maintRes = await app.request(`/api/vehicles/${primaryId}/maintenance`, {
      headers: authHeaders,
    });
    expect(maintRes.status).toBe(200);
    const maintData = (await maintRes.json()) as {
      records: Array<{ id: string }>;
      reminders: Array<{ id: string; dueStatus: string }>;
    };
    expect(maintData.records.length).toBeGreaterThanOrEqual(1);
    expect(maintData.reminders.length).toBeGreaterThanOrEqual(2);
    expect(maintData.reminders.some((r) => r.dueStatus === 'due_soon' || r.dueStatus === 'ok')).toBe(
      true,
    );

    const addRecRes = await app.request(`/api/vehicles/${primaryId}/maintenance/records`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        category: 'inspection',
        title: 'Annual Safety Inspection',
        cost: 85,
        currency: 'USD',
      }),
    });
    expect(addRecRes.status).toBe(201);
    const { record: addedRec } = (await addRecRes.json()) as { record: { id: string } };

    const tcoRes = await app.request(
      `/api/vehicles/${primaryId}/tco?iceLitersPer100Km=8&fuelPricePerLiter=1.8&currency=USD`,
      { headers: authHeaders },
    );
    expect(tcoRes.status).toBe(200);
    const tcoData = (await tcoRes.json()) as {
      totalMaintenanceCost: number;
      totalChargingCost: number;
      co2AvoidedKg: number;
      currency: string;
    };
    expect(tcoData.totalMaintenanceCost).toBeGreaterThanOrEqual(205);
    expect(tcoData.totalChargingCost).toBeGreaterThan(0);
    expect(tcoData.co2AvoidedKg).toBeGreaterThan(0);
    expect(tcoData.currency).toBe('USD');

    const delRecRes = await app.request(
      `/api/vehicles/${primaryId}/maintenance/records/${addedRec.id}`,
      { method: 'DELETE', headers: authHeaders },
    );
    expect(delRecRes.status).toBe(200);

    // 4. WP-23: Privacy-Safe Expiring Share Link with Home-Zone Fuzzing & Revocation
    // Place latest snapshot right at the Home geofence (37.7749, -122.4194) so fuzzing triggers!
    await storage.saveSnapshot({
      id: 'snap-home-fuzz-test',
      vehicleId: primaryId,
      timestamp: Date.now() + 10_000,
      source: 'poll',
      onlineState: 'online',
      battery: { soc: 77, rangeKm: 410 },
      drive: { speedKmh: 0 },
      location: { latitude: 37.7749, longitude: -122.4194 },
    });

    const createShareRes = await app.request(`/api/vehicles/${primaryId}/share-links`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ label: 'Roadtrip ETA', expiresInHours: 4, fuzzHomeRadiusM: 500 }),
    });
    expect(createShareRes.status).toBe(201);
    const { link, rawToken, sharePath } = (await createShareRes.json()) as {
      link: { id: string; tokenHash?: string };
      rawToken: string;
      sharePath: string;
    };
    expect(rawToken.startsWith('ot_shr_')).toBe(true);
    expect(sharePath).toBe(`/#share/${rawToken}`);
    expect(link.tokenHash).toBeUndefined();

    // Public unauthenticated access to /api/share/:token -> 200 with fuzzed home coordinates & zero VIN
    const publicShareRes = await app.request(`/api/share/${encodeURIComponent(rawToken)}`);
    expect(publicShareRes.status).toBe(200);
    const sharePayload = (await publicShareRes.json()) as {
      label: string;
      vehicle: { displayName: string; vin?: string };
      telemetry: {
        soc: number;
        location: {
          latitude: number | null;
          longitude: number | null;
          fuzzed: boolean;
          fuzzedZoneName: string | null;
        };
      };
    };
    expect(sharePayload.label).toBe('Roadtrip ETA');
    expect(sharePayload.vehicle.vin).toBeUndefined();
    expect(sharePayload.telemetry.location.fuzzed).toBe(true);
    expect(sharePayload.telemetry.location.latitude).toBeNull();
    expect(sharePayload.telemetry.location.longitude).toBeNull();
    // [HIGH-03] Private geofence zone name must NOT leak on public share responses
    expect(sharePayload.telemetry.location.fuzzedZoneName).toBeUndefined();

    // Revoke share link -> subsequent public access returns 404
    const revokeShareRes = await app.request(
      `/api/vehicles/${primaryId}/share-links/${link.id}`,
      { method: 'DELETE', headers: authHeaders },
    );
    expect(revokeShareRes.status).toBe(200);

    const afterRevokeRes = await app.request(`/api/share/${encodeURIComponent(rawToken)}`);
    expect(afterRevokeRes.status).toBe(404);

    // Year in Review + Heatmap
    const yearRes = await app.request(`/api/vehicles/${primaryId}/year-review`, {
      headers: authHeaders,
    });
    expect(yearRes.status).toBe(200);
    const yearData = (await yearRes.json()) as {
      review: { totalDrives: number; totalDistanceKm: number };
      heatmapPoints: Array<{ lat: number; lon: number }>;
    };
    expect(yearData.review.totalDrives).toBeGreaterThanOrEqual(4);
    expect(yearData.heatmapPoints.length).toBeGreaterThan(0);

    // 5. WP-24: Solar Share % & Weekly/Monthly Digests
    const badSolarRes = await app.request('/api/charges/demo-charge-home-1', {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ solarSharePct: 150 }),
    });
    expect(badSolarRes.status).toBe(400);

    const goodSolarRes = await app.request('/api/charges/demo-charge-home-1', {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ solarSharePct: 80 }),
    });
    expect(goodSolarRes.status).toBe(200);
    const { charge: solarCharge } = (await goodSolarRes.json()) as {
      charge: { solarSharePct: number };
    };
    expect(solarCharge.solarSharePct).toBe(80);

    const patchDigestCfg = await app.request('/api/digests/config', {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ enabled: true, cadence: 'weekly' }),
    });
    expect(patchDigestCfg.status).toBe(200);

    const sendDigestRes = await app.request('/api/digests/send', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(sendDigestRes.status).toBe(200);
    const digestData = (await sendDigestRes.json()) as {
      ok: boolean;
      digests: Array<{ title: string; stats: { solarSharePct: number | null } }>;
      delivered: string[];
    };
    expect(digestData.ok).toBe(true);
    expect(digestData.digests.length).toBeGreaterThanOrEqual(1);
    expect(digestData.delivered).toEqual(['simulated']);

    // 6. WP-26 Security Regression: Maintenance cross-vehicle IDOR, PAT scopes, TOU cap, digest rate limit
    const createRec = await app.request(`/api/vehicles/${primaryId}/maintenance/records`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        id: 'attacker-controlled-id',
        category: 'tires',
        title: 'Alignment',
        cost: 90,
        currency: 'EUR',
      }),
    });
    expect(createRec.status).toBe(201);
    const { record: createdRec } = (await createRec.json()) as { record: { id: string } };
    expect(createdRec.id).not.toBe('attacker-controlled-id');

    const crossVehicleDel = await app.request(
      `/api/vehicles/non-existent-vehicle/maintenance/records/${createdRec.id}`,
      { method: 'DELETE', headers: authHeaders },
    );
    expect(crossVehicleDel.status).toBe(404);

    // Malformed share token rejected without DB hit
    const badShareRes = await app.request('/api/share/ot_shr_nothex');
    expect(badShareRes.status).toBe(404);

    // PAT with only read:health must be rejected (403) on financial/drive v2 endpoints
    const healthOnlyPatRes = await app.request('/api/tokens', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Health Only', scopes: ['read:health'] }),
    });
    expect(healthOnlyPatRes.status).toBe(201);
    const { rawToken: healthPat } = (await healthOnlyPatRes.json()) as { rawToken: string };
    const healthPatHeaders = { Authorization: `Bearer ${healthPat}` };
    expect((await app.request('/api/tariffs', { headers: healthPatHeaders })).status).toBe(403);
    expect(
      (await app.request(`/api/vehicles/${primaryId}/tco`, { headers: healthPatHeaders })).status,
    ).toBe(403);
    expect(
      (await app.request(`/api/vehicles/${primaryId}/year-review`, { headers: healthPatHeaders }))
        .status,
    ).toBe(403);
    expect(
      (
        await app.request(`/api/vehicles/${primaryId}/analytics/advanced`, {
          headers: healthPatHeaders,
        })
      ).status,
    ).toBe(403);

    // TOU schedule > 48 slots rejected
    const hugeTou = Array.from({ length: 49 }, () => ({
      startHour: 0,
      endHour: 1,
      costPerKwh: 0.2,
    }));
    const badTouRes = await app.request('/api/tariffs', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Huge TOU', costPerKwh: 0.3, currency: 'EUR', touSchedule: hugeTou }),
    });
    expect(badTouRes.status).toBe(400);

    // Digest send rate limit: 5 allowed per minute (1 already sent above + 4 more), 6th -> 429
    for (let i = 0; i < 4; i++) {
      const r = await app.request('/api/digests/send', { method: 'POST', headers: authHeaders });
      expect(r.status).toBe(200);
    }
    const rateLimitedDigest = await app.request('/api/digests/send', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(rateLimitedDigest.status).toBe(429);

    driver.close();
  });
});

describe('demo vehicles', () => {
  async function demoLogin(app: Awaited<ReturnType<typeof createTestHarness>>['app']) {
    const loginRes = await app.request('/api/auth/demo-login', { method: 'POST' });
    const { token } = (await loginRes.json()) as { token: string };
    return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  }

  it('records a drive for the EX40, which has no GPS, with empty coordinates', async () => {
    const { app, driver } = await createTestHarness({ demoMode: true });
    const headers = await demoLogin(app);
    const act = (action: string, seconds?: number) =>
      app.request('/api/demo/vehicles/veh-sim-ex40/action', {
        method: 'POST',
        headers,
        body: JSON.stringify(seconds ? { action, seconds } : { action }),
      });

    expect((await act('drive', 600)).status).toBe(200);
    expect((await act('tick', 600)).status).toBe(200);
    expect((await act('park', 300)).status).toBe(200);
    expect((await act('tick', 300)).status).toBe(200);

    const res = await app.request('/api/vehicles/veh-sim-ex40/drives', { headers });
    expect(res.status).toBe(200);
    const { drives } = (await res.json()) as {
      drives: Array<{ distanceKm: number | null; startLatitude?: number | null; endLatitude?: number | null }>;
    };
    expect(drives.length).toBeGreaterThan(0);
    expect(drives[0]!.distanceKm ?? 0).toBeGreaterThan(0);
    expect(drives[0]!.startLatitude ?? null).toBeNull();
    expect(drives[0]!.endLatitude ?? null).toBeNull();

    driver.close();
  });

  it('removes simulated cars the simulator no longer has from an existing demo database', async () => {
    const { app, storage, simulator, driver } = await createTestHarness({ demoMode: true });
    await demoLogin(app); // seeds the demo data

    const ex40 = (await storage.getVehicle('veh-sim-ex40'))!;
    await storage.upsertVehicle({ ...ex40, id: 'veh-sim-ioniq-5', externalId: 'sim-ioniq-5' });
    await storage.deleteVehicle('veh-sim-ex40');

    // A server restart runs the seed again against the existing database.
    await seedDemoData(storage, simulator);

    const ids = (await storage.listVehicles()).map((v) => v.id).sort();
    expect(ids).toEqual(['veh-sim-ex40', 'veh-sim-model-y']);

    driver.close();
  });
});


describe('tax report', () => {
  it('tax report keeps currencies apart', () => {
    const base = {
      vehicleId: 'v',
      endedAt: 2,
      status: 'completed' as const,
      maxPowerKw: 11,
      chargerType: 'ac' as const,
      durationSec: 3600,
      tag: 'business' as const,
      createdAt: 1,
      updatedAt: 1,
    };
    const report = computeTaxReport('v', [], [
      { ...base, id: 'c1', startedAt: 1, energyAddedKwh: 30, cost: 10, currency: 'EUR' },
      { ...base, id: 'c2', startedAt: 2, energyAddedKwh: 40, cost: 20, currency: 'CHF' },
      { ...base, id: 'c3', startedAt: 3, energyAddedKwh: 10, cost: 5.555, currency: 'EUR' },
    ]);
    expect(report.chargingCostByCurrency).toEqual([
      { currency: 'CHF', chargedKwh: 40, cost: 20 },
      { currency: 'EUR', chargedKwh: 40, cost: 15.56 },
    ]);
  });

  it('prices each business trip in the currency of its charge', () => {
    const charge = {
      vehicleId: 'v',
      endedAt: 2,
      status: 'completed' as const,
      maxPowerKw: 11,
      chargerType: 'ac' as const,
      durationSec: 3600,
      tag: 'business' as const,
      createdAt: 1,
      updatedAt: 1,
    };
    const trip = (id: string, startedAt: number) => ({
      id,
      vehicleId: 'v',
      startedAt,
      endedAt: startedAt + 1,
      status: 'completed' as const,
      distanceKm: 10,
      durationSec: 600,
      energyUsedKwh: 3,
      tag: 'business' as const,
      createdAt: 1,
      updatedAt: 1,
    });
    const report = computeTaxReport(
      'v',
      [trip('before', 0), trip('after-eur', 50), trip('after-chf', 150)],
      [
        { ...charge, id: 'c1', startedAt: 1, energyAddedKwh: 30, cost: 10, currency: 'eur' },
        { ...charge, id: 'c2', startedAt: 100, energyAddedKwh: 40, cost: 20, currency: 'CHF' },
      ],
    );
    expect(report.businessTrips.map((t) => [t.driveId, t.currency, t.actualEnergyCost])).toEqual([
      ['after-chf', 'CHF', 1.5],
      ['after-eur', 'EUR', 1],
      ['before', 'EUR', 1],
    ]);
    expect(report.summary.businessActualCostByCurrency).toEqual([
      { currency: 'CHF', cost: 1.5 },
      { currency: 'EUR', cost: 2 },
    ]);
    expect(report.chargingCostByCurrency.map((t) => t.currency)).toEqual(['CHF', 'EUR']);
    const csvLine = formatTaxReportCsv(report)
      .split('\n')
      .find((line) => line.startsWith('after-chf'));
    expect(csvLine).toContain(',CHF,');
  });
});

describe('places for AI', () => {
  async function owner() {
    const { app } = await createTestHarness({ demoMode: true });
    const loginRes = await app.request('/api/auth/demo-login', { method: 'POST' });
    const { token } = (await loginRes.json()) as { token: string };
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const save = (body: Record<string, unknown>) =>
      app.request('/api/geofences', { method: 'POST', headers, body: JSON.stringify(body) });
    const list = async () =>
      ((await (await app.request('/api/geofences', { headers })).json()) as {
        geofences: Array<{ id: string; aiName: string | null; hiddenFromAi: boolean }>;
      }).geofences;
    return { save, list };
  }
  const place = { name: 'Home – Musterstr. 5', latitude: 52.52, longitude: 13.405, radiusM: 100 };

  it('saves aiName and hiddenFromAi on a place', async () => {
    const { save, list } = await owner();
    const res = await save({ ...place, id: 'g-home', aiName: '  House  ', hiddenFromAi: true });
    expect(res.status).toBe(201);
    expect((await list()).find((g) => g.id === 'g-home')).toMatchObject({
      aiName: 'House',
      hiddenFromAi: true,
    });
  });

  it('keeps the AI settings when a place is edited without them', async () => {
    const { save, list } = await owner();
    await save({ ...place, id: 'g-home', aiName: 'House', hiddenFromAi: true });
    await save({ ...place, id: 'g-home', name: 'Home', radiusM: 150 });
    expect((await list()).find((g) => g.id === 'g-home')).toMatchObject({
      aiName: 'House',
      hiddenFromAi: true,
    });
    await save({ ...place, id: 'g-home', aiName: '', hiddenFromAi: false });
    expect((await list()).find((g) => g.id === 'g-home')).toMatchObject({
      aiName: null,
      hiddenFromAi: false,
    });
  });

  it('refuses an AI name over 80 characters or a non-boolean hide switch', async () => {
    const { save } = await owner();
    expect((await save({ ...place, aiName: 'x'.repeat(81) })).status).toBe(400);
    expect((await save({ ...place, hiddenFromAi: 'yes' })).status).toBe(400);
  });
});

describe('drives CSV', () => {
  it('leaves the duration of a rebuilt drive empty and says its times are approximate', async () => {
    const { formatDrivesCsv } = await import('../src/csv.js');
    const base = {
      vehicleId: 'v',
      startedAt: 0,
      endedAt: 3_180_000,
      status: 'completed' as const,
      distanceKm: 2.28,
      durationSec: 3180,
      tag: 'private' as const,
      createdAt: 0,
      updatedAt: 0,
    };
    const [header, rebuilt, seen] = formatDrivesCsv([
      { ...base, id: 'rebuilt', reconstructed: true },
      { ...base, id: 'seen' },
    ])
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(','));
    const col = (name: string) => header!.indexOf(name);
    expect(col('times_approximate')).toBeGreaterThan(-1);
    expect(rebuilt![col('duration_sec')]).toBe('');
    expect(rebuilt![col('times_approximate')]).toBe('true');
    expect(seen![col('duration_sec')]).toBe('3180');
    expect(seen![col('times_approximate')]).toBe('false');
  });
});

describe('rebuilt drives across export, import and the tax report', () => {
  const base = {
    vehicleId: 'v',
    startedAt: Date.UTC(2026, 11, 21, 12, 58),
    endedAt: Date.UTC(2026, 11, 21, 13, 51),
    status: 'completed' as const,
    distanceKm: 2.28,
    durationSec: 3180,
    energyUsedKwh: 0.5,
    tag: 'business' as const,
    createdAt: 0,
    updatedAt: 0,
  };

  it('keeps the flag when a drives CSV is imported again', async () => {
    const { formatDrivesCsv } = await import('../src/csv.js');
    const { parseImportedDrives } = await import('../src/portability.js');
    const csv = formatDrivesCsv([
      { ...base, id: 'rebuilt', reconstructed: true, notes: 'Client visit' },
      { ...base, id: 'seen' },
    ]);
    const { drives } = parseImportedDrives('v2', csv, 1);
    expect(drives.map((d) => d.reconstructed)).toEqual([true, false]);
  });

  it('does the same for rebuilt charges', async () => {
    const { formatChargesCsv } = await import('../src/csv.js');
    const { parseImportedCharges } = await import('../src/portability.js');
    const charge = { ...base, energyAddedKwh: 5, maxPowerKw: 0, chargerType: 'unknown' as const };
    const csv = formatChargesCsv([
      { ...charge, id: 'rebuilt', reconstructed: true, notes: 'At work' },
      { ...charge, id: 'seen' },
    ]);
    const [header, first, second] = csv.trim().split(/\r?\n/).map((l) => l.split(','));
    expect(first![header!.indexOf('duration_sec')]).toBe('');
    expect(second![header!.indexOf('duration_sec')]).toBe('3180');
    expect(parseImportedCharges('v2', csv, 1).charges.map((c) => c.reconstructed)).toEqual([true, false]);

    const old = `started_at,energy_added_kwh,notes\r\n2026-12-21T12:58:00Z,5,"Reconstructed from battery readings: the charge happened between two checks, so its times are approximate."\r\n`;
    expect(parseImportedCharges('v2', old, 1).charges[0]?.reconstructed).toBe(true);
  });

  it('recognises rebuilt drives in older CSVs by their note', async () => {
    const { parseImportedDrives } = await import('../src/portability.js');
    const csv = `started_at,ended_at,distance_km,notes\r\n2026-12-21T12:58:00Z,2026-12-21T13:51:00Z,2.28,"${'Reconstructed from odometer readings: the drive happened between two checks, so its times are approximate and it has no route.'} Client"\r\n`;
    const { drives } = parseImportedDrives('v2', csv, 1);
    expect(drives[0]?.reconstructed).toBe(true);
  });

  it('marks rebuilt business trips in the tax report and its CSV', async () => {
    const { formatTaxReportCsv } = await import('../src/csv.js');
    const report = computeTaxReport('v', [{ ...base, id: 'rebuilt', reconstructed: true }, { ...base, id: 'seen', startedAt: base.startedAt - 1 }], []);
    expect(report.businessTrips.map((t) => [t.driveId, t.timesApproximate])).toEqual([
      ['rebuilt', true],
      ['seen', false],
    ]);
    const [header, first] = formatTaxReportCsv(report).trim().split(/\r?\n/).map((l) => l.split(','));
    expect(first![header!.indexOf('times_approximate')]).toBe('true');
  });
});
