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
export type DriveTag = 'untagged' | 'business' | 'private';
export type ChargerType = 'ac' | 'dc' | 'unknown';
export type UserRole = 'owner' | 'driver' | 'viewer';
export type BudgetStatusLevel = 'ok' | 'warning' | 'degraded' | 'paused';
export type ApiCallType = 'vehicle_data' | 'wake_up' | 'command' | 'vehicle_list' | 'stream_signal';
export type TripCostBasis = 'preceding_charge' | 'weighted_average' | 'unpriced';
export type TeslaRegion = 'na' | 'eu' | 'cn';

export interface AuthUserView {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  authProvider: string;
  mfaEnabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface IdentityProviderMetadata {
  id: string;
  displayName: string;
  protocol: 'oauth2' | 'oidc' | 'saml';
}

export interface AuthProvidersResponse {
  localEnabled: boolean;
  oauthProviders: IdentityProviderMetadata[];
  demoMode: boolean;
  hasOwner: boolean;
  setupTokenRequired?: boolean;
  /** Host name passkeys work on, or null when the server cannot offer them. */
  passkeyHost?: string | null;
}

export interface PasskeyMeta {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface AuthMeResponse {
  user: AuthUserView;
  mfaVerified: boolean;
  requiresMfaSetup?: boolean;
  requiresMfaVerify?: boolean;
  demoMode?: boolean;
}

export interface AuthLoginResponse {
  token: string;
  user: AuthUserView;
  requiresMfaSetup?: boolean;
  requiresMfaVerify?: boolean;
  mfaVerified?: boolean;
  demoMode?: boolean;
}

export interface MfaEnrollResponse {
  secret: string;
  otpauthUri: string;
  recoveryCodes: string[];
}

export interface MfaVerifyResponse {
  token: string;
  user: AuthUserView;
  mfaVerified: boolean;
}

export interface BatteryTelemetry {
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

export interface DriveTelemetry {
  gear?: 'P' | 'R' | 'N' | 'D' | null;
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

export interface SoftwareTelemetry {
  version?: string;
  updateStatus?: 'none' | 'available' | 'downloading' | 'scheduled' | 'installing';
  updateVersion?: string;
}

export interface CanonicalSnapshot {
  id?: string;
  vehicleId: string;
  timestamp: number;
  source: 'poll' | 'stream' | 'manual';
  onlineState: VehicleOnlineState;
  battery?: BatteryTelemetry;
  charging?: ChargingTelemetry;
  climate?: ClimateTelemetry;
  drive?: DriveTelemetry;
  location?: LocationTelemetry;
  closures?: ClosuresTelemetry;
  tires?: TiresTelemetry;
  software?: SoftwareTelemetry;
  extensions?: Record<string, unknown>;
}

export interface Vehicle {
  id: string;
  providerId: string;
  externalId: string;
  vin?: string | null;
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
  latestSnapshot?: CanonicalSnapshot | null;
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
  /** Rebuilt from two odometer readings: it happened between startedAt and endedAt. */
  reconstructed?: boolean;
  createdAt: number;
  updatedAt: number;
}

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
  solarSharePct?: number | null;
  /** Rebuilt from battery readings: start and end are a window, the real duration is unknown. */
  reconstructed?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface TaxReportBusinessTrip {
  driveId: string;
  startedAt: number;
  endedAt: number | null;
  distanceKm: number;
  energyUsedKwh: number;
  efficiencyWhKm: number | null;
  matchedCostPerKwh: number | null;
  costBasis: TripCostBasis;
  actualEnergyCost: number | null;
  /** Older servers leave it out. */
  currency?: string | null;
  /** Rebuilt from odometer readings: the trip happened between startedAt and endedAt. */
  timesApproximate?: boolean;
  notes: string | null;
  linkedChargeId?: string;
  linkedInvoiceNumber?: string;
}

export interface TaxReportSummary {
  businessDistanceKm: number;
  businessEnergyKwh: number;
  businessActualCost: number;
  /** Older servers leave it out. */
  businessActualCostByCurrency?: { currency: string; cost: number }[];
  businessDriveCount: number;
  privateDistanceKm: number;
  untaggedDistanceKm: number;
}

export interface TaxReport {
  vehicleId: string;
  currency: string;
  weightedCostPerKwh: number | null;
  totalChargedKwh: number;
  totalChargingCost: number;
  /** Priced charging per currency; older servers leave it out. */
  chargingCostByCurrency?: { currency: string; chargedKwh: number; cost: number }[];
  receiptCount: number;
  summary: TaxReportSummary;
  businessTrips: TaxReportBusinessTrip[];
}

export interface BudgetConfig {
  monthlyCreditUsd: number;
  monthlyHardCapUsd: number;
  warningThresholdPct: number;
  degradeThresholdPct: number;
  pauseThresholdPct: number;
  billingCycleDay: number;
}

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
  pollingMultiplier: number;
}

export interface MonthlyCostEstimate {
  profile: PollingProfileId;
  estimatedVehicleDataCalls: number;
  estimatedWakes: number;
  estimatedCommands: number;
  estimatedMonthlyCostUsd: number;
  monthlyCreditUsd: number;
  withinCredit: boolean;
  remainingCreditUsd: number;
}

export interface PollingIntervals {
  drivingIntervalSec: number;
  chargingIntervalSec: number;
  parkedCheckIntervalSec: number;
}

export type PollingChoice =
  | { profile: Exclude<PollingProfileId, 'custom'> }
  | ({ profile: 'custom' } & PollingIntervals);

export interface PollingDetails {
  choice: PollingChoice;
  /** Effective intervals on this server. */
  config: PollingIntervals;
  estimate: MonthlyCostEstimate;
}

export interface PollingOverview {
  limits: Record<keyof PollingIntervals, { min: number; max: number }>;
  presets: PollingDetails[];
  default: PollingDetails;
  vehicles: Array<
    PollingDetails & {
      vehicleId: string;
      displayName: string;
      usesDefault: boolean;
      /** Set when the maker limits requests, which fixes the pace. */
      dailyRequestLimit?: number;
    }
  >;
}

export interface BudgetResponse {
  config: BudgetConfig;
  status: BudgetStatus;
  pricing: {
    version: string;
    currency: string;
    monthlyCreditUsd: number;
    costPerCall: Record<ApiCallType, number>;
    notes?: string;
  };
  estimates: {
    frugal: MonthlyCostEstimate;
    balanced: MonthlyCostEstimate;
    detailed: MonthlyCostEstimate;
  };
}

export interface PollVehicleResult {
  polled: boolean;
  skipped: boolean;
  reason?: string;
  onlineState: VehicleOnlineState;
  vehicle: Vehicle;
  snapshot?: CanonicalSnapshot;
  nextPollDelaySec: number | null;
}

export interface TeslaOnboardingStatus {
  readOnly: boolean;
  hasKeyPair: boolean;
  publicKeyPem: string | null;
  wellKnownPath: string;
  hasCredentials: boolean;
  connected: boolean;
  region: TeslaRegion;
  domain: string | null;
  clientIdConfigured: boolean;
  expiresAt: number | null;
  scopes: string[];
  chargingBillingEnabled?: boolean;
}

export interface TeslaReceiptSyncResponse {
  ok: boolean;
  totalHistoryItems: number;
  matchedSessions: number;
  createdSessions: number;
  receiptsAttached: number;
  skipped: number;
}

export interface VolvoOnboardingStatus {
  readOnly: boolean;
  connected: boolean;
  hasCredentials: boolean;
  clientIdConfigured: boolean;
  vccApiKeyConfigured: boolean;
  expiresAt: number | null;
  scopes: string[];
}

export interface VolvoOAuthCompleteResponse {
  connected: boolean;
  expiresAt: number;
  scopes: string[];
  vehiclesSynced: number;
  syncWarning?: string;
}

export interface VolvoSyncResponse {
  ok: boolean;
  vehiclesSynced: number;
  vehicles: Vehicle[];
}

export interface BmwOnboardingStatus {
  readOnly: boolean;
  connected: boolean;
  /** BMW no longer accepts the stored sign-in. */
  signInExpired: boolean;
  signInBefore: number | null;
  dailyRequestLimit: number;
  scopes: string[];
  chargeImports: BmwChargeImport[];
}

/** How much of a car's charging history has been read from BMW. */
export interface BmwChargeImport {
  vehicleId: string;
  name: string;
  importedBackTo: number | null;
  complete: boolean;
  lastRunAt: number | null;
  lastFound: number | null;
  lastError: string | null;
}

export interface BmwSignIn {
  userCode: string;
  verificationUrl: string;
  intervalSec: number;
  expiresAt: number;
}

export type BmwSignInProgress =
  | { status: 'pending'; intervalSec: number }
  | { status: 'connected'; vehiclesSynced: number; syncWarning?: string };

export type HyundaiBrand = 'hyundai' | 'kia' | 'genesis';

export interface HyundaiBrandStatus {
  brand: HyundaiBrand;
  connected: boolean;
  /** The carmaker no longer accepts the stored key. */
  keyRejected: boolean;
  vehicleCount: number;
}

export interface HyundaiOnboardingStatus {
  readOnly: boolean;
  /** Minutes between checks when one car is connected. */
  checkIntervalMin: number;
  /** Always lists all three brands. */
  brands: HyundaiBrandStatus[];
}

export interface HyundaiSyncResponse {
  ok: boolean;
  vehiclesSynced: number;
  syncWarning?: string;
}

export interface TeslaOAuthCallbackParams {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
}

export interface TeslaOAuthCompleteResponse {
  connected: boolean;
  region: TeslaRegion;
  expiresAt: number;
  scopes: string[];
  vehiclesSynced?: number;
  partnerRegistered?: boolean;
  partnerWarning?: string | null;
}

export interface TeslaSyncResponse {
  ok?: boolean;
  vehiclesSynced?: number;
  synced?: number;
  vehicles?: Vehicle[];
}

export type DemoAction = 'drive' | 'charge_ac' | 'charge_dc' | 'park' | 'sleep' | 'tick';

export interface Geofence {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  tariffId?: string | null;
  /** Name shown to AI assistants instead of `name`. */
  aiName?: string | null;
  /** AI answers say "unnamed place" here. */
  hiddenFromAi?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface TouSlot {
  startHour: number;
  endHour: number;
  costPerKwh: number;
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
  daysOfWeek: number[] | null;
  startHour: number | null;
  endHour: number | null;
  priority: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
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
  telegramBotTokenSet?: boolean;
  telegramChatId?: string;
}

export interface TelegramChat {
  id: string;
  name: string;
  type: string;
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

export interface ChargeCurvePoint {
  timestamp: number;
  soc: number | null;
  powerKw: number | null;
  voltageV: number | null;
  currentA: number | null;
}

export interface ChargeDetailResponse {
  charge: ChargeSession;
  curve: ChargeCurvePoint[];
}

export interface PersonalAccessTokenMeta {
  id: string;
  userId: string;
  name: string;
  /** 'ai' tokens work only on the MCP endpoint. Older servers leave it out. */
  kind?: 'api' | 'ai';
  tokenPrefix: string;
  scopes: string[];
  lastUsedAt: number | null;
  expiresAt: number | null;
  createdAt: number;
  revokedAt: number | null;
}

export interface McpConfig {
  enabled: boolean;
  /** Tool calls per AI token per minute. */
  perMinute: number;
  /** Tool calls per AI token per day. */
  perDay: number;
}

export interface PrivacyConfig {
  pauseLocationLogging: boolean;
  retentionDays: number | null;
}

export interface PruneResult {
  deletedSnapshots: number;
  deletedPositions: number;
  cutoffIso: string;
}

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

export interface AdvancedAnalyticsResponse {
  roadTrips: RoadTrip[];
  efficiencyMatrix: EfficiencyCell[];
  sentryCost: SentryCostReport;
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

export type MaintenanceDueStatus = 'ok' | 'due_soon' | 'overdue';

export interface EvaluatedMaintenanceReminder {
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

export interface ShareLinkMeta {
  id: string;
  vehicleId: string;
  createdByUserId: string;
  label: string;
  tokenPrefix: string;
  fuzzHomeRadiusM: number;
  expiresAt: number;
  revokedAt: number | null;
  createdAt: number;
}

export interface PublicShareResponse {
  label: string;
  expiresAt: number;
  vehicle: {
    displayName: string;
    make: string;
    model: string | null;
    color: string | null;
    state: VehicleState;
  };
  telemetry: {
    timestamp: number | null;
    soc: number | null;
    rangeKm: number | null;
    speedKmh: number | null;
    location: {
      latitude: number | null;
      longitude: number | null;
      fuzzed: boolean;
      fuzzedZoneName: string | null;
    };
  };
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

export interface YearReviewResponse {
  review: YearInReviewReport;
  heatmapPoints: Array<{ lat: number; lon: number }>;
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
  vehicleId?: string;
  title: string;
  message: string;
  stats: TelemetryDigestStats;
}

export type NavTab =
  | 'dashboard'
  | 'drives'
  | 'charges'
  | 'tax-report'
  | 'health'
  | 'maintenance'
  | 'places'
  | 'year-share'
  | 'alerts'
  | 'budget'
  | 'onboarding'
  | 'volvo-onboarding'
  | 'bmw-onboarding'
  | 'hyundai-onboarding'
  | 'ai-setup'
  | 'settings';
