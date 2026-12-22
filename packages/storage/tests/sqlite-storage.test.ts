import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  decryptAesGcm,
  encryptAesGcm,
  type CanonicalSnapshot,
  type ChargeSession,
  type Drive,
  type ParkingSession,
  type Vehicle,
} from '@opentelematics/core';
import { SqliteStorageAdapter, runMigrations } from '../src/index.js';
import { NodeSqliteSqlDriver } from '../src/node.js';

describe('SqliteStorageAdapter with NodeSqliteSqlDriver (:memory:)', () => {
  let driver: NodeSqliteSqlDriver;
  let storage: SqliteStorageAdapter;

  beforeEach(async () => {
    driver = new NodeSqliteSqlDriver(':memory:');
    await runMigrations(driver);
    storage = new SqliteStorageAdapter(driver);
  });

  afterEach(() => {
    driver.close();
  });

  const makeVehicle = (id = 'veh-1'): Vehicle => ({
    id,
    providerId: 'tesla-fleet',
    externalId: '123456789',
    vin: '5YJ3E1EA1NF000001',
    displayName: 'Model 3 LR',
    make: 'Tesla',
    model: 'Model 3',
    year: 2024,
    trim: 'Long Range',
    color: 'Deep Blue',
    capabilities: ['location', 'battery', 'charging', 'charging.control', 'locks'],
    onlineState: 'online',
    state: 'parked',
    odometerKm: 12345.6,
    nominalBatteryCapacityKwh: 75,
    lastSeenAt: 1_700_000_000_000,
    pollingProfile: 'frugal',
    pollingEnabled: true,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    extensions: { teslaVehicleId: 99999 },
  });

  it('keeps the rebuilt flag on charges and backfills it from the note', async () => {
    await storage.upsertVehicle(makeVehicle());
    const charge: ChargeSession = {
      id: 'c-plain', vehicleId: 'veh-1', startedAt: 1, endedAt: 2, status: 'completed', energyAddedKwh: 5,
      maxPowerKw: 0, chargerType: 'unknown', durationSec: 1, tag: 'untagged', createdAt: 1, updatedAt: 1,
    };
    const note = 'Reconstructed from battery readings: the charge happened between two checks, so its times are approximate.';
    await storage.upsertChargeSession(charge);
    await storage.upsertChargeSession({ ...charge, id: 'c-new', reconstructed: true });
    await storage.upsertChargeSession({ ...charge, id: 'c-old', notes: `${note} At work` });
    const flags = async () =>
      Object.fromEntries((await storage.listChargeSessions('veh-1')).map((c) => [c.id, c.reconstructed]));
    expect(await flags()).toEqual({ 'c-plain': false, 'c-new': true, 'c-old': false });

    await driver.execute(`UPDATE charge_sessions SET reconstructed = 0`);
    await driver.execute(`DELETE FROM _migrations WHERE id = '0011_charge_reconstructed'`);
    await runMigrations(driver);
    expect(await flags()).toEqual({ 'c-plain': false, 'c-new': false, 'c-old': true });
  });

  it('starts a new rate limit window once the old one has expired, and clears old buckets', async () => {
    expect((await storage.consumeRateLimit('a', 1, 1000, 0)).allowed).toBe(true);
    expect((await storage.consumeRateLimit('a', 1, 1000, 10)).allowed).toBe(false);
    expect((await storage.consumeRateLimit('b', 1, 1000, 5000)).allowed).toBe(true);
    const rows = await driver.query<{ bucket_key: string }>('SELECT bucket_key FROM rate_limits');
    expect(rows.map((r) => r.bucket_key)).toEqual(['b']);
    expect((await storage.consumeRateLimit('a', 1, 1000, 5000)).allowed).toBe(true);
  });

  it('stores a place name for AI and a hide-from-AI switch on geofences', async () => {
    const base = { latitude: 1, longitude: 2, radiusM: 50, createdAt: 1, updatedAt: 1 };
    await storage.upsertGeofence({ ...base, id: 'g1', name: 'Home', aiName: 'Home base', hiddenFromAi: true });
    await storage.upsertGeofence({ ...base, id: 'g2', name: 'Work' });
    const [home, work] = await storage.listGeofences();
    expect(home).toMatchObject({ aiName: 'Home base', hiddenFromAi: true });
    expect(work).toMatchObject({ aiName: null, hiddenFromAi: false });
  });

  it('stores whether a drive was rebuilt, and marks old rebuilt drives once', async () => {
    await storage.upsertVehicle(makeVehicle());
    const drive = {
      vehicleId: 'veh-1',
      startedAt: 1,
      endedAt: 2,
      status: 'completed' as const,
      distanceKm: 2,
      durationSec: 3000,
      tag: 'untagged' as const,
      createdAt: 1,
      updatedAt: 1,
    };
    await storage.upsertDrive({ ...drive, id: 'd-new', reconstructed: true });
    await storage.upsertDrive({ ...drive, id: 'd-plain' });
    await storage.upsertDrive({ ...drive, id: 'd-old', notes: 'Reconstructed from odometer readings: the drive happened between two checks, so its times are approximate and it has no route.' });
    await storage.upsertDrive({ ...drive, id: 'd-old-edited', notes: 'Reconstructed from odometer readings: the drive happened between two checks, so its times are approximate and it has no route. Went to the bakery.' });
    expect((await storage.getDrive('d-new'))?.reconstructed).toBe(true);
    expect((await storage.getDrive('d-plain'))?.reconstructed).toBe(false);

    // A database from before the flag: its rebuilt drives are found by their note.
    await driver.execute(`UPDATE drives SET reconstructed = 0`);
    await driver.execute(`DELETE FROM _migrations WHERE id = '0009_drive_reconstructed'`);
    await runMigrations(driver);
    expect((await storage.getDrive('d-old'))?.reconstructed).toBe(true);
    expect((await storage.getDrive('d-old-edited'))?.reconstructed).toBe(true);
    expect((await storage.getDrive('d-plain'))?.reconstructed).toBe(false);
  });

  it('runs migrations idempotently', async () => {
    const secondRun = await runMigrations(driver);
    expect(secondRun).toEqual([]);
  });

  it('persists and queries vehicles, snapshots, and batched positions', async () => {
    const vehicle = makeVehicle();
    await storage.upsertVehicle(vehicle);

    const loaded = await storage.getVehicle('veh-1');
    expect(loaded).not.toBeNull();
    expect(loaded?.displayName).toBe('Model 3 LR');
    expect(loaded?.capabilities).toContain('charging.control');
    expect(loaded?.extensions).toEqual({ teslaVehicleId: 99999 });

    const byExt = await storage.getVehicleByExternalId('tesla-fleet', '123456789');
    expect(byExt?.id).toBe('veh-1');

    const snap1: CanonicalSnapshot = {
      id: 'snap-1',
      vehicleId: 'veh-1',
      timestamp: 1_700_000_010_000,
      source: 'poll',
      onlineState: 'online',
      battery: { soc: 78, rangeKm: 390 },
      location: { latitude: 37.7749, longitude: -122.4194 },
    };
    const snap2: CanonicalSnapshot = {
      id: 'snap-2',
      vehicleId: 'veh-1',
      timestamp: 1_700_000_020_000,
      source: 'poll',
      onlineState: 'online',
      battery: { soc: 77, rangeKm: 385 },
    };
    await storage.saveSnapshot(snap1);
    await storage.saveSnapshot(snap2);

    const latest = await storage.getLatestSnapshot('veh-1');
    expect(latest?.id).toBe('snap-2');
    expect(latest?.battery?.soc).toBe(77);

    const allSnaps = await storage.listSnapshots('veh-1');
    expect(allSnaps).toHaveLength(2);

    await storage.savePositions([
      {
        id: 'pos-1',
        vehicleId: 'veh-1',
        driveId: 'drv-1',
        timestamp: 1_700_000_010_000,
        latitude: 37.7749,
        longitude: -122.4194,
        speedKmh: 40,
      },
      {
        id: 'pos-2',
        vehicleId: 'veh-1',
        driveId: 'drv-1',
        timestamp: 1_700_000_030_000,
        latitude: 37.776,
        longitude: -122.4194,
        speedKmh: 55,
      },
    ]);

    const positions = await storage.listPositions('veh-1', { driveId: 'drv-1' });
    expect(positions).toHaveLength(2);
    expect(positions[0]?.id).toBe('pos-1');
    expect(positions[1]?.speedKmh).toBe(55);
  });

  it('manages drives with logbook tagging, charge sessions, and parking sessions', async () => {
    await storage.upsertVehicle(makeVehicle());

    const drive: Drive = {
      id: 'drv-1',
      vehicleId: 'veh-1',
      startedAt: 1_700_000_000_000,
      endedAt: null,
      status: 'in_progress',
      distanceKm: 12.5,
      durationSec: 600,
      startSoc: 80,
      endSoc: 76,
      energyUsedKwh: 3.0,
      efficiencyWhPerKm: 240,
      tag: 'untagged',
      notes: null,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_600_000,
    };
    await storage.upsertDrive(drive);
    expect((await storage.getActiveDrive('veh-1'))?.id).toBe('drv-1');

    await storage.updateDriveLogbook('drv-1', {
      tag: 'business',
      notes: 'Client visit downtown',
    });
    const updatedDrive = await storage.getDrive('drv-1');
    expect(updatedDrive?.tag).toBe('business');
    expect(updatedDrive?.notes).toBe('Client visit downtown');

    const businessDrives = await storage.listDrives('veh-1', { tag: 'business' });
    expect(businessDrives).toHaveLength(1);

    const charge: ChargeSession = {
      id: 'chg-1',
      vehicleId: 'veh-1',
      startedAt: 1_700_001_000_000,
      endedAt: 1_700_004_600_000,
      status: 'completed',
      startSoc: 30,
      endSoc: 80,
      energyAddedKwh: 37.5,
      maxPowerKw: 11.0,
      avgPowerKw: 10.5,
      chargerType: 'ac',
      durationSec: 3600,
      cost: 7.5,
      currency: 'USD',
      tariffName: 'Home Off-Peak',
      tag: 'untagged',
      notes: null,
      invoiceNumber: null,
      receiptFilename: null,
      receiptMimeType: null,
      receiptData: null,
      createdAt: 1_700_001_000_000,
      updatedAt: 1_700_004_600_000,
    };
    await storage.upsertChargeSession(charge);
    await storage.updateChargeSession('chg-1', {
      tag: 'business',
      notes: 'Supercharger on client trip',
      invoiceNumber: 'INV-2026-0042',
      receiptFilename: 'receipt.pdf',
      receiptMimeType: 'application/pdf',
      receiptData: 'data:application/pdf;base64,JVBERi0xLjQ=',
    });
    const charges = await storage.listChargeSessions('veh-1', { tag: 'business' });
    expect(charges).toHaveLength(1);
    expect(charges[0]?.tariffName).toBe('Home Off-Peak');
    expect(charges[0]?.cost).toBe(7.5);
    expect(charges[0]?.tag).toBe('business');
    expect(charges[0]?.invoiceNumber).toBe('INV-2026-0042');
    expect(charges[0]?.receiptFilename).toBe('receipt.pdf');
    expect(charges[0]?.receiptMimeType).toBe('application/pdf');
    // listChargeSessions omits receiptData blob ([MED-07]); full receipt returned by getChargeSessionById
    expect(charges[0]?.receiptData).toBeUndefined();
    const fullCharge = await storage.getChargeSessionById('chg-1');
    expect(fullCharge?.receiptData).toBe('data:application/pdf;base64,JVBERi0xLjQ=');

    const parking: ParkingSession = {
      id: 'prk-1',
      vehicleId: 'veh-1',
      startedAt: 1_700_005_000_000,
      endedAt: null,
      status: 'in_progress',
      startSoc: 80,
      endSoc: 79,
      socLost: 1,
      durationSec: 7200,
      sentryActive: true,
      asleepDurationSec: 3600,
      createdAt: 1_700_005_000_000,
      updatedAt: 1_700_012_200_000,
    };
    await storage.upsertParkingSession(parking);
    const activePark = await storage.getActiveParkingSession('veh-1');
    expect(activePark?.sentryActive).toBe(true);
    expect(activePark?.asleepDurationSec).toBe(3600);
  });

  it('stores command audit, api usage, users, settings, encrypted credentials, tariffs, and geofences', async () => {
    await storage.upsertVehicle(makeVehicle());

    await storage.saveCommandAudit({
      id: 'cmd-1',
      vehicleId: 'veh-1',
      userId: 'usr-1',
      commandType: 'lock',
      ok: true,
      message: 'Locked',
      estimatedCostUsd: 0.001,
      createdAt: 1_700_000_000_000,
    });
    expect(await storage.listCommandAudit('veh-1')).toHaveLength(1);

    await storage.recordApiUsage({
      id: 'api-1',
      providerId: 'tesla-fleet',
      vehicleId: 'veh-1',
      callType: 'vehicle_data',
      count: 1,
      estimatedCostUsd: 0.002,
      timestamp: 1_700_000_000_000,
    });
    expect(await storage.listApiUsage('tesla-fleet')).toHaveLength(1);

    await storage.createUser({
      id: 'usr-1',
      email: 'owner@example.com',
      displayName: 'Sara',
      role: 'owner',
      passwordHash: null, // OAuth-only user
      authProvider: 'google',
      authSubject: 'google-sub-123',
      mfaEnabled: false,
      mfaSecretEncrypted: null,
      mfaRecoveryHashesJson: null,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    });
    const byEmail = await storage.getUserByEmail('owner@example.com');
    expect(byEmail?.displayName).toBe('Sara');
    expect(byEmail?.passwordHash).toBeNull();
    expect(byEmail?.authProvider).toBe('google');

    const bySubject = await storage.getUserByProviderSubject('google', 'google-sub-123');
    expect(bySubject?.id).toBe('usr-1');

    await storage.updateUserMfa('usr-1', {
      mfaEnabled: true,
      mfaSecretEncrypted: 'v1.iv.ciphertext',
      mfaRecoveryHashesJson: JSON.stringify(['hash1', 'hash2']),
      updatedAt: 1_700_000_050_000,
    });
    const mfaUser = await storage.getUserById('usr-1');
    expect(mfaUser?.mfaEnabled).toBe(true);
    expect(mfaUser?.mfaSecretEncrypted).toBe('v1.iv.ciphertext');
    expect(mfaUser?.mfaRecoveryHashesJson).toBe(JSON.stringify(['hash1', 'hash2']));

    await storage.setSetting('budget.default', JSON.stringify({ monthlyHardCapUsd: 10 }));
    expect((await storage.getSetting('budget.default'))?.valueJson).toContain('10');

    const secret = 'test-master-encryption-key';
    const encryptedData = await encryptAesGcm(JSON.stringify({ refreshToken: 'rt_abc' }), secret);
    await storage.upsertProviderCredential({
      id: 'cred-1',
      providerId: 'tesla-fleet',
      label: 'Primary Tesla App',
      encryptedData,
      region: 'na',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    });
    const storedCred = await storage.getProviderCredential('cred-1');
    expect(storedCred).not.toBeNull();
    const decrypted = JSON.parse(await decryptAesGcm(storedCred!.encryptedData, secret)) as {
      refreshToken: string;
    };
    expect(decrypted.refreshToken).toBe('rt_abc');

    await storage.upsertTariff({
      id: 'tar-1',
      name: 'Home Night',
      currency: 'USD',
      costPerKwh: 0.14,
      geofenceId: 'geo-1',
      isDefault: true,
      touSchedule: [
        { startHour: 22, endHour: 6, costPerKwh: 0.08 },
        { startHour: 16, endHour: 21, costPerKwh: 0.35, daysOfWeek: [1, 2, 3, 4, 5] },
      ],
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    });
    await storage.upsertGeofence({
      id: 'geo-1',
      name: 'Home',
      latitude: 37.7749,
      longitude: -122.4194,
      radiusM: 100,
      tariffId: 'tar-1',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    });
    const tariffs = await storage.listTariffs();
    expect(tariffs).toHaveLength(1);
    expect(tariffs[0]?.geofenceId).toBe('geo-1');
    expect(tariffs[0]?.isDefault).toBe(true);
    expect(tariffs[0]?.touSchedule).toHaveLength(2);
    expect(tariffs[0]?.touSchedule?.[0]?.costPerKwh).toBe(0.08);
    expect((await storage.listGeofences())[0]?.tariffId).toBe('tar-1');

    // Auto-Tag Rules
    await storage.upsertAutoTagRule({
      id: 'rule-1',
      name: 'Commute',
      tag: 'business',
      startGeofenceId: 'geo-1',
      endGeofenceId: null,
      daysOfWeek: [1, 2, 3, 4, 5],
      startHour: 7,
      endHour: 10,
      priority: 10,
      enabled: true,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    });
    const rules = await storage.listAutoTagRules();
    expect(rules).toHaveLength(1);
    expect(rules[0]?.daysOfWeek).toEqual([1, 2, 3, 4, 5]);
    expect(rules[0]?.enabled).toBe(true);
    await storage.deleteAutoTagRule('rule-1');
    expect(await storage.listAutoTagRules()).toHaveLength(0);

    // Alerts
    await storage.insertAlert({
      id: 'al-1',
      vehicleId: 'veh-1',
      type: 'low_soc',
      severity: 'warning',
      title: 'Low Battery',
      message: 'Battery at 15%',
      acknowledged: false,
      acknowledgedAt: null,
      createdAt: 1_700_000_000_000,
    });
    expect(await storage.listAlerts('veh-1', { unacknowledgedOnly: true })).toHaveLength(1);
    await storage.acknowledgeAlert('al-1', 1_700_000_060_000);
    expect(await storage.listAlerts('veh-1', { unacknowledgedOnly: true })).toHaveLength(0);
    const allAlerts = await storage.listAlerts('veh-1');
    expect(allAlerts[0]?.acknowledged).toBe(true);
    expect(allAlerts[0]?.acknowledgedAt).toBe(1_700_000_060_000);

    // Audit logs
    await storage.insertAuditLog({
      id: 'aud-1',
      userId: 'usr-1',
      userEmail: 'owner@example.com',
      action: 'auth.mfa_verify',
      resource: 'session',
      detail: 'TOTP verified',
      ip: '127.0.0.1',
      createdAt: 1_700_000_100_000,
    });
    const logs = await storage.listAuditLogs(10);
    expect(logs).toHaveLength(1);
    expect(logs[0]?.action).toBe('auth.mfa_verify');

    // Personal Access Tokens (api_tokens)
    await storage.insertApiToken({
      id: 'pat-1',
      userId: 'usr-1',
      name: 'Home Assistant',
      tokenPrefix: 'ot_pat_12345678',
      tokenHash: 'a'.repeat(64),
      scopes: ['read:vehicles', 'read:telemetry'],
      lastUsedAt: null,
      expiresAt: null,
      createdAt: 1_700_000_000_000,
      revokedAt: null,
    });
    const tokens = await storage.listApiTokens('usr-1');
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.scopes).toEqual(['read:vehicles', 'read:telemetry']);

    const byHash = await storage.getApiTokenByHash('a'.repeat(64));
    expect(byHash?.id).toBe('pat-1');

    await storage.touchApiToken('pat-1', 1_700_000_200_000);
    // Wrong user cannot revoke another user's token
    expect(await storage.revokeApiToken('pat-1', 1_700_000_300_000, 'other-user')).toBe(false);
    // Correct user can revoke once
    expect(await storage.revokeApiToken('pat-1', 1_700_000_300_000, 'usr-1')).toBe(true);
    // Already revoked -> returns false
    expect(await storage.revokeApiToken('pat-1', 1_700_000_400_000, 'usr-1')).toBe(false);

    const updatedToken = await storage.getApiTokenByHash('a'.repeat(64));
    expect(updatedToken?.lastUsedAt).toBe(1_700_000_200_000);
    expect(updatedToken?.revokedAt).toBe(1_700_000_300_000);

    // TOTP anti-replay
    expect(await storage.recordTotpStepIfNewer('usr-1', 100, 1_700_000_500_000)).toBe(true);
    expect(await storage.recordTotpStepIfNewer('usr-1', 100, 1_700_000_501_000)).toBe(false);
    expect(await storage.recordTotpStepIfNewer('usr-1', 99, 1_700_000_502_000)).toBe(false);
    expect(await storage.recordTotpStepIfNewer('usr-1', 101, 1_700_000_503_000)).toBe(true);

    // Session JTI revocation
    const now = 1_700_000_600_000;
    expect(await storage.isSessionJtiRevoked('jti-1', now)).toBe(false);
    await storage.revokeSessionJti('jti-1', now + 60_000, now);
    expect(await storage.isSessionJtiRevoked('jti-1', now + 1000)).toBe(true);
    expect(await storage.isSessionJtiRevoked('jti-1', now + 65_000)).toBe(false);

    // Persistent rate limiting
    const rl1 = await storage.consumeRateLimit('login:127.0.0.1', 2, 10_000, now);
    const rl2 = await storage.consumeRateLimit('login:127.0.0.1', 2, 10_000, now + 1000);
    const rl3 = await storage.consumeRateLimit('login:127.0.0.1', 2, 10_000, now + 2000);
    expect(rl1.allowed).toBe(true);
    expect(rl2.allowed).toBe(true);
    expect(rl3.allowed).toBe(false);
    expect(rl3.retryAfterSec).toBe(8);
    // Resets after window expires
    const rl4 = await storage.consumeRateLimit('login:127.0.0.1', 2, 10_000, now + 11_000);
    expect(rl4.allowed).toBe(true);

    // Single-owner unique index prevents creating a second owner
    await expect(
      storage.createUser({
        id: 'usr-2',
        email: 'second-owner@example.com',
        displayName: 'Second',
        role: 'owner',
        passwordHash: null,
        authProvider: 'local',
        authSubject: null,
        mfaEnabled: false,
        mfaSecretEncrypted: null,
        mfaRecoveryHashesJson: null,
        createdAt: now,
        updatedAt: now,
      }),
    ).rejects.toThrow();
  });

  it('supports listSnapshotsBetween, getChargeSessionById, and pruneTelemetryBefore', async () => {
    await storage.upsertVehicle(makeVehicle());

    const t1 = Date.parse('2026-01-01T10:00:00.000Z');
    const t2 = Date.parse('2026-01-01T10:15:00.000Z');
    const t3 = Date.parse('2026-03-01T10:00:00.000Z');

    await storage.saveSnapshot({
      id: 's1',
      vehicleId: 'veh-1',
      timestamp: t1,
      source: 'poll',
      onlineState: 'online',
      battery: { soc: 30 },
      charging: { state: 'charging', powerKw: 120 },
    });
    await storage.saveSnapshot({
      id: 's2',
      vehicleId: 'veh-1',
      timestamp: t2,
      source: 'poll',
      onlineState: 'online',
      battery: { soc: 55 },
      charging: { state: 'charging', powerKw: 90 },
    });
    await storage.saveSnapshot({
      id: 's3',
      vehicleId: 'veh-1',
      timestamp: t3,
      source: 'poll',
      onlineState: 'online',
      battery: { soc: 80 },
    });

    await storage.savePositions([
      {
        id: 'p1',
        vehicleId: 'veh-1',
        timestamp: t1,
        latitude: 37.77,
        longitude: -122.41,
      },
      {
        id: 'p2',
        vehicleId: 'veh-1',
        timestamp: t3,
        latitude: 37.78,
        longitude: -122.42,
      },
    ]);

    await storage.upsertChargeSession({
      id: 'chg-curve',
      vehicleId: 'veh-1',
      startedAt: t1,
      endedAt: t2,
      status: 'completed',
      energyAddedKwh: 20,
      maxPowerKw: 120,
      chargerType: 'dc',
      durationSec: 900,
      tag: 'business',
      createdAt: t1,
      updatedAt: t2,
    });

    expect((await storage.getChargeSessionById('chg-curve'))?.maxPowerKw).toBe(120);

    const curve = await storage.listSnapshotsBetween(
      'veh-1',
      '2026-01-01T10:00:00.000Z',
      '2026-01-01T10:30:00.000Z',
    );
    expect(curve.map((s) => s.id)).toEqual(['s1', 's2']);

    // Prune raw telemetry before 2026-02-01 (preserves charge_sessions!)
    const pruned = await storage.pruneTelemetryBefore('2026-02-01T00:00:00.000Z');
    expect(pruned).toEqual({ deletedSnapshots: 2, deletedPositions: 1 });
    expect((await storage.listSnapshots('veh-1')).map((s) => s.id)).toEqual(['s3']);
    expect((await storage.listPositions('veh-1')).map((p) => p.id)).toEqual(['p2']);
    expect(await storage.getChargeSessionById('chg-curve')).not.toBeNull();
  });

  it('persists maintenance records, reminders, share links, solarSharePct, and downsampled heatmap positions', async () => {
    await storage.upsertVehicle(makeVehicle());
    const now = Date.UTC(2026, 5, 1, 12, 0, 0);

    // Maintenance Record
    await storage.upsertMaintenanceRecord({
      id: 'mrec-1',
      vehicleId: 'veh-1',
      category: 'tires',
      title: 'Winter Tire Swap',
      performedAt: now,
      odometerKm: 25000,
      cost: 120,
      currency: 'EUR',
      notes: 'Balanced all 4 wheels',
      invoiceNumber: 'INV-T-1',
      createdAt: now,
      updatedAt: now,
    });
    const mrecs = await storage.listMaintenanceRecords('veh-1');
    expect(mrecs).toHaveLength(1);
    expect(mrecs[0]?.title).toBe('Winter Tire Swap');
    expect(await storage.deleteMaintenanceRecord('mrec-1', 'veh-other')).toBe(false);
    expect(await storage.deleteMaintenanceRecord('mrec-1', 'veh-1')).toBe(true);
    expect(await storage.listMaintenanceRecords('veh-1')).toHaveLength(0);

    // Maintenance Reminder
    await storage.upsertMaintenanceReminder({
      id: 'mrem-1',
      vehicleId: 'veh-1',
      category: 'filter',
      title: 'HEPA Filter',
      intervalKm: 30000,
      intervalDays: 730,
      lastDoneOdometerKm: 10000,
      lastDoneAt: now,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    });
    const mrems = await storage.listMaintenanceReminders('veh-1');
    expect(mrems).toHaveLength(1);
    expect(mrems[0]?.intervalKm).toBe(30000);
    expect(await storage.deleteMaintenanceReminder('mrem-1', 'veh-other')).toBe(false);
    expect(await storage.deleteMaintenanceReminder('mrem-1', 'veh-1')).toBe(true);
    expect(await storage.listMaintenanceReminders('veh-1')).toHaveLength(0);

    // Share Links
    await storage.insertShareLink({
      id: 'sl-1',
      vehicleId: 'veh-1',
      createdByUserId: 'usr-1',
      label: 'Road Trip Family Share',
      tokenPrefix: 'ot_shr_1234',
      tokenHash: 'b'.repeat(64),
      fuzzHomeRadiusM: 500,
      expiresAt: now + 86_400_000,
      revokedAt: null,
      createdAt: now,
    });
    expect(await storage.listShareLinks('veh-1')).toHaveLength(1);
    expect((await storage.getShareLinkByHash('b'.repeat(64)))?.fuzzHomeRadiusM).toBe(500);
    expect(await storage.revokeShareLink('sl-1', now + 1000, 'other-veh')).toBe(false);
    expect(await storage.revokeShareLink('sl-1', now + 1000, 'veh-1')).toBe(true);
    expect((await storage.getShareLinkByHash('b'.repeat(64)))?.revokedAt).toBe(now + 1000);

    // Solar share % on charge session
    await storage.upsertChargeSession({
      id: 'chg-solar',
      vehicleId: 'veh-1',
      startedAt: now,
      endedAt: now + 3600_000,
      status: 'completed',
      energyAddedKwh: 25,
      maxPowerKw: 11,
      chargerType: 'ac',
      durationSec: 3600,
      tag: 'private',
      solarSharePct: 75,
      createdAt: now,
      updatedAt: now,
    });
    expect((await storage.getChargeSessionById('chg-solar'))?.solarSharePct).toBe(75);
    await storage.updateChargeSession('chg-solar', { solarSharePct: 90 });
    expect((await storage.getChargeSessionById('chg-solar'))?.solarSharePct).toBe(90);

    // listPositionsForYear downsampling
    const pts = Array.from({ length: 20 }, (_, i) => ({
      id: `pt-${i}`,
      vehicleId: 'veh-1',
      timestamp: now + i * 60_000,
      latitude: 37.7 + i * 0.001,
      longitude: -122.4,
    }));
    await storage.savePositions(pts);
    const downsampled = await storage.listPositionsForYear('veh-1', now, now + 3_600_000, 5);
    expect(downsampled).toHaveLength(5);
  });
});

describe('listDailyRangeEstimates', () => {
  it('returns one estimate per UTC day from soc >= 20 snapshots', async () => {
    const driver = new NodeSqliteSqlDriver(':memory:');
    await runMigrations(driver);
    const storage = new SqliteStorageAdapter(driver);
    const day1 = Date.UTC(2026, 10, 2);
    const day2 = Date.UTC(2026, 10, 3);
    await storage.upsertVehicle({
      id: 'veh-1',
      providerId: 'tesla-fleet',
      externalId: '1',
      vin: null,
      displayName: 'Car',
      make: 'Tesla',
      model: 'Model 3',
      year: 2024,
      trim: null,
      color: null,
      capabilities: ['battery'],
      onlineState: 'online',
      state: 'parked',
      odometerKm: null,
      nominalBatteryCapacityKwh: 75,
      lastSeenAt: day1,
      pollingProfile: 'frugal',
      pollingEnabled: true,
      createdAt: day1,
      updatedAt: day1,
    });
    const snap = (id: string, timestamp: number, soc: number, rangeKm: number): CanonicalSnapshot => ({
      id,
      vehicleId: 'veh-1',
      timestamp,
      source: 'poll',
      onlineState: 'online',
      battery: { soc, rangeKm },
    });
    await storage.saveSnapshot(snap('a', day1 + 1_000, 80, 400));
    await storage.saveSnapshot(snap('b', day1 + 60_000, 50, 250));
    await storage.saveSnapshot(snap('c', day1 + 120_000, 10, 40));
    await storage.saveSnapshot(snap('d', day2 + 1_000, 60, 294));

    const rows = await storage.listDailyRangeEstimates('veh-1', {
      from: day1,
      to: day2 + 86_399_999,
    });
    expect(rows).toEqual([
      { dayStartMs: day1, estimatedFullRangeKm: 500, samples: 2 },
      { dayStartMs: day2, estimatedFullRangeKm: 490, samples: 1 },
    ]);
    driver.close();
  });
});
