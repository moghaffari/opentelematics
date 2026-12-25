import type {
  AlertRecord,
  ApiUsageRecord,
  AppSetting,
  AuditLogEntry,
  AutoTagRule,
  CanonicalSnapshot,
  ChargeSession,
  CommandAuditEntry,
  DomainEvent,
  Drive,
  DriveTag,
  Geofence,
  MaintenanceRecord,
  MaintenanceReminder,
  ParkingSession,
  Passkey,
  PersonalAccessToken,
  Position,
  ProviderCredential,
  ShareLink,
  Tariff,
  User,
  Vehicle,
} from '../types/canonical.js';

export interface DateRangeQuery {
  from?: number;
  to?: number;
  limit?: number;
  offset?: number;
}

export interface StorageAdapter {
  // Vehicles
  /**
   * Inserts a car, or updates every field except `displayName` (see `renameVehicle`).
   * A missing battery capacity keeps the stored one (see `setBatteryCapacity`).
   */
  upsertVehicle(vehicle: Vehicle): Promise<void>;
  renameVehicle(id: string, displayName: string, updatedAt: number): Promise<void>;
  /**
   * Sets or removes a car's battery capacity, and recalculates the energy of finished
   * drives that had none or got theirs from the previous capacity.
   */
  setBatteryCapacity(id: string, capacityKwh: number | null, updatedAt: number): Promise<void>;
  getVehicle(id: string): Promise<Vehicle | null>;
  getVehicleByExternalId(providerId: string, externalId: string): Promise<Vehicle | null>;
  listVehicles(): Promise<Vehicle[]>;
  deleteVehicle(id: string): Promise<void>;

  // Snapshots
  saveSnapshot(snapshot: CanonicalSnapshot): Promise<void>;
  getLatestSnapshot(vehicleId: string): Promise<CanonicalSnapshot | null>;
  listSnapshots(vehicleId: string, query?: DateRangeQuery): Promise<CanonicalSnapshot[]>;
  /**
   * One estimated 100% range per UTC day, from snapshots at >= 20% charge with a
   * positive range: AVG(range_km / soc * 100), rounded to 1 decimal. Oldest day first.
   */
  listDailyRangeEstimates(
    vehicleId: string,
    query: { from: number; to: number },
  ): Promise<Array<{ dayStartMs: number; estimatedFullRangeKm: number; samples: number }>>;
  listSnapshotsBetween(
    vehicleId: string,
    fromIso: string | number,
    toIso: string | number,
  ): Promise<CanonicalSnapshot[]>;

  // Positions
  savePosition(position: Position): Promise<void>;
  savePositions(positions: Position[]): Promise<void>;
  listPositions(vehicleId: string, query?: DateRangeQuery & { driveId?: string }): Promise<Position[]>;
  listPositionsForYear(
    vehicleId: string,
    fromMs: number,
    toMs: number,
    limit?: number,
  ): Promise<Position[]>;

  // Drives
  upsertDrive(drive: Drive): Promise<void>;
  getDrive(id: string): Promise<Drive | null>;
  getActiveDrive(vehicleId: string): Promise<Drive | null>;
  listDrives(vehicleId: string, query?: DateRangeQuery & { tag?: DriveTag }): Promise<Drive[]>;
  updateDriveLogbook(id: string, patch: { tag?: DriveTag; notes?: string | null }): Promise<void>;

  // Charge Sessions
  upsertChargeSession(session: ChargeSession): Promise<void>;
  /**
   * Replaces the measured values of a stored charge, including its start, with exact ones, so it
   * is no longer marked as reconstructed. Leaves the owner's tag, receipt and own notes alone.
   */
  correctChargeSession(session: ChargeSession): Promise<void>;
  deleteChargeSession(id: string): Promise<void>;
  getChargeSession(id: string): Promise<ChargeSession | null>;
  getChargeSessionById(id: string): Promise<ChargeSession | null>;
  getActiveChargeSession(vehicleId: string): Promise<ChargeSession | null>;
  listChargeSessions(
    vehicleId: string,
    query?: DateRangeQuery & { tag?: DriveTag },
  ): Promise<ChargeSession[]>;
  updateChargeSession(
    id: string,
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
  ): Promise<void>;

  // Parking Sessions
  upsertParkingSession(session: ParkingSession): Promise<void>;
  getActiveParkingSession(vehicleId: string): Promise<ParkingSession | null>;
  listParkingSessions(
    vehicleId: string,
    query?: DateRangeQuery | number,
  ): Promise<ParkingSession[]>;

  // Alerts
  insertAlert(alert: AlertRecord): Promise<void>;
  listAlerts(
    vehicleId?: string,
    opts?: DateRangeQuery & { unacknowledgedOnly?: boolean },
  ): Promise<AlertRecord[]>;
  acknowledgeAlert(id: string, acknowledgedAt?: number): Promise<void>;

  // Audit Logs
  insertAuditLog(entry: AuditLogEntry): Promise<void>;
  listAuditLogs(query?: DateRangeQuery | number): Promise<AuditLogEntry[]>;

  // Personal Access Tokens (API Tokens)
  insertApiToken(token: PersonalAccessToken): Promise<void>;
  listApiTokens(userId: string): Promise<PersonalAccessToken[]>;
  getApiTokenByHash(tokenHash: string): Promise<PersonalAccessToken | null>;
  touchApiToken(id: string, usedAt?: number): Promise<void>;
  revokeApiToken(id: string, revokedAt?: number, userId?: string): Promise<boolean>;

  // Passkeys
  insertPasskey(passkey: Passkey): Promise<void>;
  listPasskeys(userId: string): Promise<Passkey[]>;
  getPasskeyByCredentialId(credentialId: string): Promise<Passkey | null>;
  /** Saves a sign-in, unless another one has moved the use counter since `previousCounter` was read. */
  recordPasskeyUse(
    id: string,
    use: { previousCounter: number; counter: number; usedAt: number },
  ): Promise<boolean>;
  renamePasskey(id: string, userId: string, name: string): Promise<boolean>;
  /** Removes the passkey and ends the user's sessions issued before `now`. */
  deletePasskey(id: string, userId: string, now?: number): Promise<boolean>;
  /** `userId` is set when the challenge is for adding a passkey, and null when it is for signing in. */
  savePasskeyChallenge(
    challenge: string,
    userId: string | null,
    expiresAt: number,
    now?: number,
  ): Promise<void>;
  /** Uses the challenge up. False if it is unknown, expired, already used or meant for someone else. */
  consumePasskeyChallenge(challenge: string, userId: string | null, now?: number): Promise<boolean>;

  // Security Hardening (TOTP anti-replay, JWT revocation, persistent rate limiting)
  recordTotpStepIfNewer(userId: string, step: number, now?: number): Promise<boolean>;
  revokeSessionJti(jti: string, expiresAt: number, now?: number): Promise<void>;
  /**
   * Whether the session was signed out, by itself or, when `session` is given, because the
   * user's MFA device was replaced after it was issued.
   */
  isSessionJtiRevoked(
    jti: string,
    now?: number,
    session?: { userId: string; issuedAtSec: number },
  ): Promise<boolean>;
  consumeRateLimit(
    key: string,
    maxAttempts: number,
    windowMs: number,
    now?: number,
  ): Promise<{ allowed: boolean; retryAfterSec: number }>;

  // Data Retention / Privacy
  pruneTelemetryBefore(
    cutoffIso: string | number,
  ): Promise<{ deletedSnapshots: number; deletedPositions: number }>;

  // Command Audit
  saveCommandAudit(entry: CommandAuditEntry): Promise<void>;
  listCommandAudit(vehicleId?: string, query?: DateRangeQuery): Promise<CommandAuditEntry[]>;

  // API Usage
  recordApiUsage(record: ApiUsageRecord): Promise<void>;
  listApiUsage(providerId: string, query?: DateRangeQuery): Promise<ApiUsageRecord[]>;

  // Users
  createUser(user: User): Promise<void>;
  upsertUser(user: User): Promise<void>;
  getUserById(id: string): Promise<User | null>;
  getUserByEmail(email: string): Promise<User | null>;
  getUserByProviderSubject(authProvider: string, authSubject: string): Promise<User | null>;
  updateUserMfa(
    userId: string,
    mfa: {
      mfaEnabled: boolean;
      mfaSecretEncrypted: string | null;
      mfaRecoveryHashesJson: string | null;
      updatedAt?: number;
    },
  ): Promise<void>;
  /** Stores a new MFA device without replacing the current one. */
  setPendingMfa(
    userId: string,
    pending: { secretEncrypted: string; recoveryHashesJson: string },
    now?: number,
  ): Promise<void>;
  /**
   * Makes the pending MFA device the current one, if it is still `secretEncrypted`.
   * With `signOutOthers`, sessions issued before `now` stop working.
   */
  confirmPendingMfa(
    userId: string,
    secretEncrypted: string,
    options: { signOutOthers: boolean; now?: number },
  ): Promise<boolean>;
  listUsers(): Promise<User[]>;

  // Settings
  getSetting(key: string): Promise<AppSetting | null>;
  setSetting(key: string, valueJson: string, updatedAt?: number): Promise<void>;
  deleteSetting(key: string): Promise<void>;

  // Provider Credentials (encrypted at rest)
  upsertProviderCredential(cred: ProviderCredential): Promise<void>;
  getProviderCredential(id: string): Promise<ProviderCredential | null>;
  listProviderCredentials(providerId?: string): Promise<ProviderCredential[]>;
  deleteProviderCredential(id: string): Promise<void>;

  // Geofences
  upsertGeofence(geofence: Geofence): Promise<void>;
  listGeofences(): Promise<Geofence[]>;
  deleteGeofence(id: string): Promise<void>;

  // Tariffs
  upsertTariff(tariff: Tariff): Promise<void>;
  listTariffs(): Promise<Tariff[]>;
  deleteTariff(id: string): Promise<void>;

  // Auto-Tag Rules
  listAutoTagRules(): Promise<AutoTagRule[]>;
  upsertAutoTagRule(rule: AutoTagRule): Promise<void>;
  deleteAutoTagRule(id: string): Promise<void>;

  // Maintenance Records & Reminders
  listMaintenanceRecords(vehicleId: string): Promise<MaintenanceRecord[]>;
  upsertMaintenanceRecord(record: MaintenanceRecord): Promise<void>;
  deleteMaintenanceRecord(id: string, vehicleId: string): Promise<boolean>;
  listMaintenanceReminders(vehicleId: string): Promise<MaintenanceReminder[]>;
  upsertMaintenanceReminder(reminder: MaintenanceReminder): Promise<void>;
  deleteMaintenanceReminder(id: string, vehicleId: string): Promise<boolean>;

  // Expiring Share Links
  insertShareLink(link: ShareLink): Promise<void>;
  listShareLinks(vehicleId: string): Promise<ShareLink[]>;
  getShareLinkByHash(tokenHash: string): Promise<ShareLink | null>;
  revokeShareLink(id: string, revokedAt?: number, vehicleId?: string): Promise<boolean>;
}

export interface CacheAdapter {
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T, ttlSec?: number): Promise<void>;
  delete(key: string): Promise<void>;
}

export type RealtimeMessage =
  | DomainEvent
  | {
      type: 'snapshot';
      vehicleId: string;
      snapshot: CanonicalSnapshot;
      timestamp: number;
    };

export interface RealtimePublisher {
  publish(vehicleId: string, message: RealtimeMessage): Promise<void>;
}

export interface NotificationPayload {
  title: string;
  body: string;
  severity: 'info' | 'warning' | 'critical';
  vehicleId?: string;
  code?: string;
  metadata?: Record<string, unknown>;
}

export interface Notifier {
  readonly id: string;
  send(payload: NotificationPayload): Promise<void>;
}
