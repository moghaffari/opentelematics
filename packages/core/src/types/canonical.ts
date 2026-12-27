/**
 * Canonical brand-agnostic data model for OpenTelematics.
 *
 * All timestamps are Unix epoch milliseconds (`number`).
 * All distances are in kilometers (`km`), speeds in `km/h`, temperatures in Celsius (`°C`),
 * pressures in `bar`, energy in `kWh`, power in `kW`, and efficiency in `Wh/km`.
 */

export type Capability =
  | 'location'
  | 'battery'
  | 'charging'
  | 'charging.control'
  | 'charging.history'
  | 'climate'
  | 'climate.control'
  | 'locks'
  | 'closures'
  | 'tires'
  | 'software'
  | 'sentry'
  | 'trunk'
  | 'frunk'
  | 'windows'
  | 'horn'
  | 'flash'
  | 'navigation'
  | 'wake'
  | 'stream'
  | 'energy';

export type VehicleOnlineState = 'online' | 'asleep' | 'offline';

export type VehicleState = 'asleep' | 'offline' | 'parked' | 'driving' | 'charging';

export type PollingProfileId = 'frugal' | 'balanced' | 'detailed' | 'custom';

export interface VehicleRef {
  id: string;
  providerId: string;
  externalId: string;
  vin?: string | null;
}

export interface Vehicle extends VehicleRef {
  displayName: string;
  make: string;
  model?: string | null;
  year?: number | null;
  trim?: string | null;
  color?: string | null;
  capabilities: Capability[];
  onlineState: VehicleOnlineState;
  state: VehicleState;
  odometerKm?: number | null;
  nominalBatteryCapacityKwh?: number | null;
  lastSeenAt?: number | null;
  pollingProfile: PollingProfileId;
  pollingEnabled: boolean;
  createdAt: number;
  updatedAt: number;
  extensions?: Record<string, unknown>;
}

export interface BatteryTelemetry {
  /** State of charge (0-100). */
  soc: number;
  usableSoc?: number;
  rangeKm?: number;
  idealRangeKm?: number;
  estRangeKm?: number;
  capacityKwh?: number;
  voltage?: number;
  currentA?: number;
  heaterActive?: boolean;
}

export type ChargingState =
  | 'disconnected'
  | 'stopped'
  | 'starting'
  | 'charging'
  | 'complete'
  | 'no_power'
  | 'unknown';

export interface ChargingTelemetry {
  state: ChargingState;
  powerKw?: number;
  voltage?: number;
  currentA?: number;
  maxCurrentA?: number;
  phases?: number;
  energyAddedKwh?: number;
  chargeLimitSoc?: number;
  minutesToFull?: number;
  fastChargerPresent?: boolean;
  fastChargerType?: string;
  portOpen?: boolean;
  portLatched?: boolean;
}

export interface ClimateTelemetry {
  insideTempC?: number;
  outsideTempC?: number;
  isClimateOn?: boolean;
  driverTempSettingC?: number;
  passengerTempSettingC?: number;
  defrostMode?: boolean;
  seatHeaterLeft?: number;
  seatHeaterRight?: number;
  steeringWheelHeater?: boolean;
  cabinOverheatProtection?: boolean;
  preconditioning?: boolean;
}

export type ShiftGear = 'P' | 'R' | 'N' | 'D';

export interface DriveTelemetry {
  gear?: ShiftGear | null;
  speedKmh?: number;
  powerKw?: number;
  odometerKm?: number;
}

export interface LocationTelemetry {
  latitude: number;
  longitude: number;
  heading?: number;
  elevationM?: number;
  accuracyM?: number;
  gpsTimestamp?: number;
}

export interface ClosuresTelemetry {
  locked?: boolean;
  sentryMode?: boolean;
  doorsOpen?: {
    fl?: boolean;
    fr?: boolean;
    rl?: boolean;
    rr?: boolean;
  };
  windowsOpen?: {
    fl?: boolean;
    fr?: boolean;
    rl?: boolean;
    rr?: boolean;
  };
  trunkOpen?: boolean;
  frunkOpen?: boolean;
  isUserPresent?: boolean;
}

export interface TiresTelemetry {
  pressureBar?: {
    fl?: number;
    fr?: number;
    rl?: number;
    rr?: number;
  };
  warning?: boolean;
}

export type SoftwareUpdateStatus =
  | 'none'
  | 'available'
  | 'downloading'
  | 'scheduled'
  | 'installing';

export interface SoftwareTelemetry {
  version?: string;
  updateStatus?: SoftwareUpdateStatus;
  updateVersion?: string;
}

export type SnapshotSource = 'poll' | 'stream' | 'manual';

export interface CanonicalSnapshot {
  id?: string;
  vehicleId: string;
  timestamp: number;
  source: SnapshotSource;
  onlineState: VehicleOnlineState;
  battery?: BatteryTelemetry;
  charging?: ChargingTelemetry;
  climate?: ClimateTelemetry;
  drive?: DriveTelemetry;
  location?: LocationTelemetry;
  closures?: ClosuresTelemetry;
  tires?: TiresTelemetry;
  software?: SoftwareTelemetry;
  /** OEM-specific extra fields preserved without leaking into core. */
  extensions?: Record<string, unknown>;
}

export interface Position {
  id?: string;
  vehicleId: string;
  driveId?: string | null;
  timestamp: number;
  latitude: number;
  longitude: number;
  heading?: number | null;
  speedKmh?: number | null;
  powerKw?: number | null;
  elevationM?: number | null;
  soc?: number | null;
  odometerKm?: number | null;
}

export type DriveTag = 'untagged' | 'business' | 'private';

export interface Drive {
  id: string;
  vehicleId: string;
  startedAt: number;
  endedAt: number | null;
  status: 'in_progress' | 'completed';
  startLatitude?: number | null;
  startLongitude?: number | null;
  startAddress?: string | null;
  endLatitude?: number | null;
  endLongitude?: number | null;
  endAddress?: string | null;
  startOdometerKm?: number | null;
  endOdometerKm?: number | null;
  distanceKm: number;
  durationSec: number;
  startSoc?: number | null;
  endSoc?: number | null;
  energyUsedKwh?: number | null;
  efficiencyWhPerKm?: number | null;
  maxSpeedKmh?: number | null;
  avgSpeedKmh?: number | null;
  outsideTempAvgC?: number | null;
  tag: DriveTag;
  notes?: string | null;
  /**
   * True when the drive was rebuilt from two odometer readings: it happened somewhere
   * between `startedAt` and `endedAt`, so `durationSec` is only the length of that window
   * and the real duration and speed are unknown.
   */
  reconstructed?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type ChargerType = 'ac' | 'dc' | 'unknown';

export interface ChargeSession {
  id: string;
  vehicleId: string;
  startedAt: number;
  endedAt: number | null;
  status: 'in_progress' | 'completed';
  latitude?: number | null;
  longitude?: number | null;
  address?: string | null;
  geofenceId?: string | null;
  startSoc?: number | null;
  endSoc?: number | null;
  energyAddedKwh: number;
  energyUsedKwh?: number | null;
  maxPowerKw: number;
  avgPowerKw?: number | null;
  chargerType: ChargerType;
  durationSec: number;
  cost?: number | null;
  currency?: string | null;
  tariffName?: string | null;
  tag: DriveTag;
  notes?: string | null;
  invoiceNumber?: string | null;
  receiptFilename?: string | null;
  receiptMimeType?: string | null;
  receiptData?: string | null;
  /** Optional percentage (0–100) of energy sourced from solar surplus. */
  solarSharePct?: number | null;
  /**
   * True when the charge was rebuilt from two battery readings: it happened somewhere between
   * `startedAt` and `endedAt`, so `durationSec` is only the length of that window and the real
   * duration and power are unknown.
   */
  reconstructed?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ParkingSession {
  id: string;
  vehicleId: string;
  startedAt: number;
  endedAt: number | null;
  status: 'in_progress' | 'completed';
  latitude?: number | null;
  longitude?: number | null;
  address?: string | null;
  geofenceId?: string | null;
  startSoc?: number | null;
  endSoc?: number | null;
  socLost?: number | null;
  durationSec: number;
  sentryActive: boolean;
  asleepDurationSec: number;
  createdAt: number;
  updatedAt: number;
}

export type CanonicalCommand =
  | { type: 'lock' }
  | { type: 'unlock' }
  | { type: 'climate_start' }
  | { type: 'climate_stop' }
  | { type: 'climate_set_temp'; driverTempC: number; passengerTempC?: number }
  | { type: 'charge_start' }
  | { type: 'charge_stop' }
  | { type: 'charge_set_limit'; percent: number }
  | { type: 'charge_set_amps'; amps: number }
  | { type: 'charge_port_open' }
  | { type: 'charge_port_close' }
  | { type: 'sentry_set'; enabled: boolean }
  | { type: 'trunk_open' }
  | { type: 'frunk_open' }
  | { type: 'flash_lights' }
  | { type: 'honk_horn' }
  | { type: 'windows_vent' }
  | { type: 'windows_close' }
  | { type: 'wake' }
  | { type: 'navigation_share'; destination: string; latitude?: number; longitude?: number };

export interface CommandResult {
  ok: boolean;
  commandType: CanonicalCommand['type'];
  executedAt: number;
  durationMs: number;
  message?: string;
  errorCode?: string;
  estimatedCostUsd?: number;
}

export interface CommandAuditEntry {
  id: string;
  vehicleId: string;
  userId?: string | null;
  commandType: CanonicalCommand['type'];
  payloadJson?: string | null;
  ok: boolean;
  message?: string | null;
  errorCode?: string | null;
  estimatedCostUsd: number;
  createdAt: number;
}

export type ApiCallType =
  | 'vehicle_data'
  | 'wake_up'
  | 'command'
  | 'vehicle_list'
  | 'stream_signal';

export interface ApiUsageRecord {
  id: string;
  providerId: string;
  vehicleId?: string | null;
  callType: ApiCallType;
  count: number;
  estimatedCostUsd: number;
  timestamp: number;
}

export interface PollingConfig {
  profile: PollingProfileId;
  /** Poll interval in seconds while driving. */
  drivingIntervalSec: number;
  /** Poll interval in seconds while charging. */
  chargingIntervalSec: number;
  /**
   * Escalating backoff delays (seconds) while parked & online.
   * Once exhausted, checks continue every `parkedCheckIntervalSec`.
   */
  parkedBackoffSec: number[];
  /**
   * Seconds between `vehicle_data` checks of a car that stays awake while parked. Cars need
   * roughly 15 minutes without data requests to fall asleep.
   */
  parkedCheckIntervalSec: number;
  /** Cheap non-waking heartbeat interval while asleep/offline. */
  asleepCheckIntervalSec: number;
  /** Minimum seconds between persisted GPS positions while driving. */
  minPositionIntervalSec: number;
  /** Minimum distance (meters) between persisted GPS positions while driving. */
  minPositionDistanceM: number;
  /**
   * Checks are so far apart (a maker with a daily request limit) that a charge began and ended
   * well away from the checks that saw it, so its times are only a window.
   */
  sparse?: boolean;
}

export interface BudgetConfig {
  monthlyCreditUsd: number;
  monthlyHardCapUsd: number;
  /** Percentage of hard cap at which warning alerts trigger (default 60). */
  warningThresholdPct: number;
  /** Percentage of hard cap at which polling auto-degrades (default 80). */
  degradeThresholdPct: number;
  /** Percentage of hard cap at which non-essential polling pauses (default 100). */
  pauseThresholdPct: number;
  /** Day of month (1-28) when billing cycle resets. */
  billingCycleDay: number;
}

export type BudgetStatusLevel = 'ok' | 'warning' | 'degraded' | 'paused';

export interface BudgetStatus {
  level: BudgetStatusLevel;
  providerId: string;
  periodStart: number;
  periodEnd: number;
  mtdSpendUsd: number;
  eomProjectedUsd: number;
  monthlyCreditUsd: number;
  remainingCreditUsd: number;
  monthlyHardCapUsd: number;
  capUtilizationPct: number;
  callsByType: Record<ApiCallType, number>;
  allowPolling: boolean;
  allowWake: boolean;
  /** Multiplier applied to poll intervals (1 = normal, 2 = degraded, Infinity = paused). */
  pollingMultiplier: number;
}

export type DomainEvent =
  | {
      type: 'state_changed';
      vehicleId: string;
      previousState: VehicleState;
      nextState: VehicleState;
      timestamp: number;
    }
  | {
      type: 'drive_started';
      vehicleId: string;
      driveId: string;
      timestamp: number;
    }
  | {
      type: 'drive_completed';
      vehicleId: string;
      drive: Drive;
      timestamp: number;
    }
  | {
      type: 'charge_started';
      vehicleId: string;
      chargeSessionId: string;
      timestamp: number;
    }
  | {
      type: 'charge_completed';
      vehicleId: string;
      chargeSession: ChargeSession;
      timestamp: number;
    }
  | {
      type: 'parking_started';
      vehicleId: string;
      parkingSessionId: string;
      timestamp: number;
    }
  | {
      type: 'parking_completed';
      vehicleId: string;
      parkingSession: ParkingSession;
      timestamp: number;
    }
  | {
      type: 'command_executed';
      vehicleId: string;
      audit: CommandAuditEntry;
      timestamp: number;
    }
  | {
      type: 'budget_warning' | 'budget_degraded' | 'budget_paused';
      providerId: string;
      status: BudgetStatus;
      timestamp: number;
    }
  | {
      type: 'alert_triggered';
      vehicleId?: string;
      severity: 'info' | 'warning' | 'critical';
      code: string;
      title: string;
      message: string;
      timestamp: number;
    };

export type UserRole = 'owner' | 'driver' | 'viewer';

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  passwordHash?: string | null;
  /** Identity provider ID: `'local' | 'google' | 'github'` or future OIDC/SAML ID. */
  authProvider: string;
  /** External subject identifier from OAuth/OIDC/SAML provider, or `null` for local users. */
  authSubject: string | null;
  /** True once the user has enrolled and verified TOTP MFA. */
  mfaEnabled: boolean;
  /** AES-256-GCM encrypted Base32 TOTP secret. */
  mfaSecretEncrypted: string | null;
  /** JSON array of SHA-256 hashed one-time recovery codes. */
  mfaRecoveryHashesJson: string | null;
  /** Last accepted TOTP 30-second step counter for replay protection. */
  mfaLastTotpStep?: number | null;
  /** Secret of a new MFA device that has not been confirmed with a code yet. */
  mfaPendingSecretEncrypted?: string | null;
  mfaPendingRecoveryHashesJson?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ProviderCredential {
  id: string;
  providerId: string;
  label: string;
  /** AES-256-GCM encrypted JSON payload (OAuth tokens, private keys, API keys). */
  encryptedData: string;
  region?: string | null;
  expiresAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface Geofence {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  tariffId?: string | null;
  /** Name shown to AI assistants instead of `name`. */
  aiName?: string | null;
  /** When true, AI answers say "unnamed place" here. */
  hiddenFromAi?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface TouSlot {
  /** Start hour in UTC (0–23 inclusive). Supports overnight wrap (e.g. 22 → 6). */
  startHour: number;
  /** End hour in UTC (0–23 exclusive, or 24 for midnight). */
  endHour: number;
  costPerKwh: number;
  /** Optional UTC days of week (0 = Sun .. 6 = Sat). Omit or empty for all days. */
  daysOfWeek?: number[];
}

export interface Tariff {
  id: string;
  name: string;
  currency: string;
  costPerKwh: number;
  idleFeePerMin?: number | null;
  geofenceId?: string | null;
  isDefault?: boolean;
  touSchedule?: TouSlot[];
  createdAt: number;
  updatedAt: number;
}

export interface AutoTagRule {
  id: string;
  name: string;
  tag: 'business' | 'private';
  startGeofenceId: string | null;
  endGeofenceId: string | null;
  /** Optional UTC days of week (0 = Sun .. 6 = Sat). */
  daysOfWeek: number[] | null;
  /** Start hour in UTC (0–23 inclusive). */
  startHour: number | null;
  /** End hour in UTC (0–23 exclusive, or 24). Supports overnight wrap when startHour > endHour. */
  endHour: number | null;
  /** Higher priority rules are evaluated first. */
  priority: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AppSetting {
  key: string;
  valueJson: string;
  updatedAt: number;
}

/** `api` tokens use the REST API; `ai` tokens work only on the MCP endpoint (`/api/mcp`). */
export type PatKind = 'api' | 'ai';

export interface PersonalAccessToken {
  id: string;
  userId: string;
  name: string;
  kind: PatKind;
  tokenPrefix: string;
  tokenHash: string;
  scopes: string[];
  lastUsedAt: number | null;
  expiresAt: number | null;
  createdAt: number;
  revokedAt: number | null;
}

/** A passkey a user can sign in with. Holds the public key only; the private key never leaves the device. */
export interface Passkey {
  id: string;
  userId: string;
  name: string;
  /** Identifier the device gave the passkey (base64url). */
  credentialId: string;
  /** COSE public key (base64url). */
  publicKey: string;
  /** Use counter last reported by the device. Stays 0 for passkeys that sync between devices. */
  counter: number;
  transports: string[];
  createdAt: number;
  lastUsedAt: number | null;
}

export interface PrivacyConfig {
  pauseLocationLogging: boolean;
  retentionDays: number | null;
}

export type AlertSeverity = 'info' | 'warning' | 'critical';

export type AlertType =
  | 'low_soc'
  | 'unlocked_parked'
  | 'closure_open'
  | 'tpms_low'
  | 'software_update'
  | 'charge_complete'
  | 'charge_stopped'
  | 'budget_warning'
  | 'budget_paused';

export interface AlertRecord {
  id: string;
  vehicleId?: string | null;
  type: AlertType;
  severity: AlertSeverity;
  title: string;
  message: string;
  acknowledged: boolean;
  acknowledgedAt?: number | null;
  metadataJson?: string | null;
  createdAt: number;
}

export interface AlertConfig {
  lowSocThreshold: number;
  tpmsMinBar: number;
  notifyUnlockedParked: boolean;
  notifyClosureOpen: boolean;
  notifySoftwareUpdate: boolean;
  notifyChargeComplete: boolean;
  notifyChargeStopped: boolean;
  webhookUrl?: string;
  ntfyUrl?: string;
  ntfyTopic?: string;
  /** AES-GCM encrypted; never sent to the browser. */
  telegramBotTokenEncrypted?: string;
  telegramChatId?: string;
}

export interface AuditLogEntry {
  id: string;
  userId?: string | null;
  userEmail?: string | null;
  action: string;
  resource: string;
  detail?: string | null;
  ip?: string | null;
  createdAt: number;
}

export interface RangeTrendPoint {
  timestamp: number;
  estimatedFullRangeKm: number;
  soc: number;
}

export interface VampireDrainSession {
  id: string;
  startedAt: number;
  endedAt: number | null;
  durationHours: number;
  socLost: number;
  socLostPer24h: number;
  sentryActive: boolean;
}

export interface VampireDrainReport {
  totalParkedHours: number;
  totalSocLost: number;
  avgSocLostPer24h: number;
  sessions: VampireDrainSession[];
}

export interface MonthlyStatsEntry {
  month: string;
  distanceKm: number;
  energyUsedKwh: number;
  avgEfficiencyWhKm: number | null;
  driveCount: number;
  chargedKwh: number;
  chargingCost: number;
  chargeCount: number;
}

export interface LifetimeStats {
  totalDrives: number;
  totalDistanceKm: number;
  totalEnergyUsedKwh: number;
  avgEfficiencyWhKm: number | null;
  totalCharges: number;
  totalChargedKwh: number;
  totalChargingCost: number;
  latestOdometerKm: number | null;
}

export interface SoftwareHistoryEntry {
  version: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface VehicleHealthReport {
  vehicleId: string;
  estimatedMaxRangeKm: number | null;
  rangeTrend: RangeTrendPoint[];
  vampireDrain: VampireDrainReport;
  monthlyStats: MonthlyStatsEntry[];
  lifetime: LifetimeStats;
  softwareHistory: SoftwareHistoryEntry[];
}

// ---------------------------------------------------------------------------
// v2 Analytics, TCO, Maintenance, Sharing & Digest Types
// ---------------------------------------------------------------------------

export interface RoadTrip {
  id: string;
  startedAt: number;
  endedAt: number;
  totalDistanceKm: number;
  totalDriveDurationSec: number;
  totalChargeDurationSec: number;
  /** Some legs were rebuilt: durations leave them out, and start or end may be off. */
  timesApproximate: boolean;
  totalEnergyUsedKwh: number;
  totalChargingCost: number;
  avgEfficiencyWhKm: number | null;
  driveIds: string[];
  chargeIds: string[];
  stopCount: number;
}

export type TempBand = '<0°C' | '0–10°C' | '10–20°C' | '>20°C' | 'unknown';
export type SpeedBand = '<60' | '60–90' | '90–115' | '>115';

export interface EfficiencyCell {
  tempBand: TempBand;
  speedBand: SpeedBand;
  driveCount: number;
  totalDistanceKm: number;
  avgEfficiencyWhKm: number | null;
}

export interface SentryCostZoneBreakdown {
  zoneName: string;
  hours: number;
  socLost: number;
  kwhLost: number;
  estimatedCost: number;
}

export interface SentryCostReport {
  totalSentryHours: number;
  totalSocLost: number;
  estimatedKwhLost: number;
  estimatedCost: number;
  currency: string;
  byZone: SentryCostZoneBreakdown[];
}

export type MaintenanceCategory =
  | 'tires'
  | 'brakes'
  | 'filter'
  | 'inspection'
  | 'insurance'
  | 'other';

export interface MaintenanceRecord {
  id: string;
  vehicleId: string;
  category: MaintenanceCategory;
  title: string;
  performedAt: number;
  odometerKm: number | null;
  cost: number;
  currency: string;
  notes: string | null;
  invoiceNumber: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface MaintenanceReminder {
  id: string;
  vehicleId: string;
  category: MaintenanceCategory;
  title: string;
  intervalKm: number | null;
  intervalDays: number | null;
  lastDoneOdometerKm: number | null;
  lastDoneAt: number | null;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export type MaintenanceDueStatus = 'ok' | 'due_soon' | 'overdue';

export interface EvaluatedMaintenanceReminder extends MaintenanceReminder {
  dueStatus: MaintenanceDueStatus;
  remainingKm: number | null;
  remainingDays: number | null;
}

export interface TcoReport {
  totalDistanceKm: number;
  totalChargingCost: number;
  totalMaintenanceCost: number;
  totalEvCost: number;
  costPerKm: number | null;
  estimatedIceFuelCost: number;
  estimatedSavingsVsIce: number;
  co2AvoidedKg: number;
  currency: string;
  categoryBreakdown: Record<MaintenanceCategory, number>;
}

export interface ShareLink {
  id: string;
  vehicleId: string;
  createdByUserId: string;
  label: string;
  tokenPrefix: string;
  tokenHash: string;
  fuzzHomeRadiusM: number;
  expiresAt: number;
  revokedAt: number | null;
  createdAt: number;
}

export interface FuzzedCoordinates {
  latitude: number | null;
  longitude: number | null;
  fuzzed: boolean;
  fuzzedZoneName: string | null;
}

export interface YearInReviewReport {
  vehicleId: string;
  year: number;
  totalDrives: number;
  totalDistanceKm: number;
  totalEnergyUsedKwh: number;
  avgEfficiencyWhKm: number | null;
  totalCharges: number;
  totalChargedKwh: number;
  totalChargingCost: number;
  co2AvoidedKg: number;
  longestDrive: { id: string; distanceKm: number; startedAt: number } | null;
  mostEfficientDrive: {
    id: string;
    efficiencyWhPerKm: number;
    distanceKm: number;
    startedAt: number;
  } | null;
  longestRoadTrip: RoadTrip | null;
  topChargeLocation: { location: string; count: number; totalKwh: number } | null;
  monthlyDistanceKm: Array<{ month: string; distanceKm: number }>;
}

export interface DigestConfig {
  enabled: boolean;
  cadence: 'weekly' | 'monthly';
  lastSentAt: number | null;
}

export interface TelemetryDigestStats {
  distanceKm: number;
  driveCount: number;
  businessDriveCount: number;
  chargedKwh: number;
  chargingCost: number;
  solarChargedKwh: number;
  solarSharePct: number | null;
  avgEfficiencyWhKm: number | null;
}

export interface TelemetryDigest {
  title: string;
  message: string;
  stats: TelemetryDigestStats;
}
