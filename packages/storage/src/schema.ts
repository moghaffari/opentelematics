import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const vehiclesTable = sqliteTable(
  'vehicles',
  {
    id: text('id').primaryKey(),
    providerId: text('provider_id').notNull(),
    externalId: text('external_id').notNull(),
    vin: text('vin'),
    displayName: text('display_name').notNull(),
    make: text('make').notNull(),
    model: text('model'),
    year: integer('year'),
    trim: text('trim'),
    color: text('color'),
    capabilitiesJson: text('capabilities_json').notNull(),
    onlineState: text('online_state').notNull(),
    state: text('state').notNull(),
    odometerKm: real('odometer_km'),
    nominalBatteryCapacityKwh: real('nominal_battery_capacity_kwh'),
    lastSeenAt: integer('last_seen_at'),
    pollingProfile: text('polling_profile').notNull().default('frugal'),
    pollingEnabled: integer('polling_enabled').notNull().default(1),
    extensionsJson: text('extensions_json'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('idx_vehicles_provider_external').on(t.providerId, t.externalId)],
);

export const snapshotsTable = sqliteTable(
  'snapshots',
  {
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehiclesTable.id, { onDelete: 'cascade' }),
    timestamp: integer('timestamp').notNull(),
    source: text('source').notNull(),
    onlineState: text('online_state').notNull(),
    soc: real('soc'),
    rangeKm: real('range_km'),
    odometerKm: real('odometer_km'),
    speedKmh: real('speed_kmh'),
    powerKw: real('power_kw'),
    chargingState: text('charging_state'),
    latitude: real('latitude'),
    longitude: real('longitude'),
    payloadJson: text('payload_json').notNull(),
  },
  (t) => [index('idx_snapshots_vehicle_ts').on(t.vehicleId, t.timestamp)],
);

export const positionsTable = sqliteTable(
  'positions',
  {
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehiclesTable.id, { onDelete: 'cascade' }),
    driveId: text('drive_id'),
    timestamp: integer('timestamp').notNull(),
    latitude: real('latitude').notNull(),
    longitude: real('longitude').notNull(),
    heading: real('heading'),
    speedKmh: real('speed_kmh'),
    powerKw: real('power_kw'),
    elevationM: real('elevation_m'),
    soc: real('soc'),
    odometerKm: real('odometer_km'),
  },
  (t) => [
    index('idx_positions_vehicle_ts').on(t.vehicleId, t.timestamp),
    index('idx_positions_drive').on(t.driveId, t.timestamp),
  ],
);

export const drivesTable = sqliteTable(
  'drives',
  {
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehiclesTable.id, { onDelete: 'cascade' }),
    startedAt: integer('started_at').notNull(),
    endedAt: integer('ended_at'),
    status: text('status').notNull(),
    startLatitude: real('start_latitude'),
    startLongitude: real('start_longitude'),
    startAddress: text('start_address'),
    endLatitude: real('end_latitude'),
    endLongitude: real('end_longitude'),
    endAddress: text('end_address'),
    startOdometerKm: real('start_odometer_km'),
    endOdometerKm: real('end_odometer_km'),
    distanceKm: real('distance_km').notNull().default(0),
    durationSec: integer('duration_sec').notNull().default(0),
    startSoc: real('start_soc'),
    endSoc: real('end_soc'),
    energyUsedKwh: real('energy_used_kwh'),
    efficiencyWhPerKm: real('efficiency_wh_per_km'),
    maxSpeedKmh: real('max_speed_kmh'),
    avgSpeedKmh: real('avg_speed_kmh'),
    outsideTempAvgC: real('outside_temp_avg_c'),
    tag: text('tag').notNull().default('untagged'),
    notes: text('notes'),
    reconstructed: integer('reconstructed').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('idx_drives_vehicle_started').on(t.vehicleId, t.startedAt),
    index('idx_drives_vehicle_status').on(t.vehicleId, t.status),
  ],
);

export const chargeSessionsTable = sqliteTable(
  'charge_sessions',
  {
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehiclesTable.id, { onDelete: 'cascade' }),
    startedAt: integer('started_at').notNull(),
    endedAt: integer('ended_at'),
    status: text('status').notNull(),
    latitude: real('latitude'),
    longitude: real('longitude'),
    address: text('address'),
    geofenceId: text('geofence_id'),
    startSoc: real('start_soc'),
    endSoc: real('end_soc'),
    energyAddedKwh: real('energy_added_kwh').notNull().default(0),
    energyUsedKwh: real('energy_used_kwh'),
    maxPowerKw: real('max_power_kw').notNull().default(0),
    avgPowerKw: real('avg_power_kw'),
    chargerType: text('charger_type').notNull().default('unknown'),
    durationSec: integer('duration_sec').notNull().default(0),
    cost: real('cost'),
    currency: text('currency'),
    tariffName: text('tariff_name'),
    tag: text('tag').notNull().default('untagged'),
    notes: text('notes'),
    invoiceNumber: text('invoice_number'),
    receiptFilename: text('receipt_filename'),
    receiptMimeType: text('receipt_mime_type'),
    receiptData: text('receipt_data'),
    solarSharePct: real('solar_share_pct'),
    reconstructed: integer('reconstructed').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('idx_charges_vehicle_started').on(t.vehicleId, t.startedAt),
    index('idx_charges_vehicle_status').on(t.vehicleId, t.status),
  ],
);

export const parkingSessionsTable = sqliteTable(
  'parking_sessions',
  {
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehiclesTable.id, { onDelete: 'cascade' }),
    startedAt: integer('started_at').notNull(),
    endedAt: integer('ended_at'),
    status: text('status').notNull(),
    latitude: real('latitude'),
    longitude: real('longitude'),
    address: text('address'),
    geofenceId: text('geofence_id'),
    startSoc: real('start_soc'),
    endSoc: real('end_soc'),
    socLost: real('soc_lost'),
    durationSec: integer('duration_sec').notNull().default(0),
    sentryActive: integer('sentry_active').notNull().default(0),
    asleepDurationSec: integer('asleep_duration_sec').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('idx_parking_vehicle_started').on(t.vehicleId, t.startedAt),
    index('idx_parking_vehicle_status').on(t.vehicleId, t.status),
  ],
);

export const commandAuditTable = sqliteTable(
  'command_audit',
  {
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehiclesTable.id, { onDelete: 'cascade' }),
    userId: text('user_id'),
    commandType: text('command_type').notNull(),
    payloadJson: text('payload_json'),
    ok: integer('ok').notNull(),
    message: text('message'),
    errorCode: text('error_code'),
    estimatedCostUsd: real('estimated_cost_usd').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_command_audit_vehicle_created').on(t.vehicleId, t.createdAt)],
);

export const apiUsageTable = sqliteTable(
  'api_usage',
  {
    id: text('id').primaryKey(),
    providerId: text('provider_id').notNull(),
    vehicleId: text('vehicle_id'),
    callType: text('call_type').notNull(),
    count: integer('count').notNull().default(1),
    estimatedCostUsd: real('estimated_cost_usd').notNull().default(0),
    timestamp: integer('timestamp').notNull(),
  },
  (t) => [index('idx_api_usage_provider_ts').on(t.providerId, t.timestamp)],
);

export const usersTable = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    displayName: text('display_name').notNull(),
    role: text('role').notNull().default('owner'),
    passwordHash: text('password_hash'),
    authProvider: text('auth_provider').notNull().default('local'),
    authSubject: text('auth_subject'),
    mfaEnabled: integer('mfa_enabled').notNull().default(0),
    mfaSecretEncrypted: text('mfa_secret_encrypted'),
    mfaRecoveryHashesJson: text('mfa_recovery_hashes_json'),
    mfaLastTotpStep: integer('mfa_last_totp_step'),
    mfaPendingSecretEncrypted: text('mfa_pending_secret_encrypted'),
    mfaPendingRecoveryHashesJson: text('mfa_pending_recovery_hashes_json'),
    sessionInvalidBefore: integer('session_invalid_before'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('idx_users_email').on(t.email),
    index('idx_users_provider_subject').on(t.authProvider, t.authSubject),
  ],
);

export const settingsTable = sqliteTable('settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const providerCredentialsTable = sqliteTable(
  'provider_credentials',
  {
    id: text('id').primaryKey(),
    providerId: text('provider_id').notNull(),
    label: text('label').notNull(),
    encryptedData: text('encrypted_data').notNull(),
    region: text('region'),
    expiresAt: integer('expires_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('idx_provider_credentials_provider').on(t.providerId)],
);

export const tariffsTable = sqliteTable('tariffs', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  currency: text('currency').notNull().default('USD'),
  costPerKwh: real('cost_per_kwh').notNull(),
  idleFeePerMin: real('idle_fee_per_min'),
  geofenceId: text('geofence_id'),
  isDefault: integer('is_default').notNull().default(0),
  touScheduleJson: text('tou_schedule_json'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const geofencesTable = sqliteTable('geofences', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  latitude: real('latitude').notNull(),
  longitude: real('longitude').notNull(),
  radiusM: real('radius_m').notNull(),
  tariffId: text('tariff_id').references(() => tariffsTable.id, { onDelete: 'set null' }),
  aiName: text('ai_name'),
  hiddenFromAi: integer('hidden_from_ai').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const alertsTable = sqliteTable(
  'alerts',
  {
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id'),
    type: text('type').notNull(),
    severity: text('severity').notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    acknowledged: integer('acknowledged').notNull().default(0),
    acknowledgedAt: integer('acknowledged_at'),
    metadataJson: text('metadata_json'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('idx_alerts_vehicle_created').on(t.vehicleId, t.createdAt),
    index('idx_alerts_ack').on(t.acknowledged, t.createdAt),
  ],
);

export const auditLogsTable = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    userId: text('user_id'),
    userEmail: text('user_email'),
    action: text('action').notNull(),
    resource: text('resource').notNull(),
    detail: text('detail'),
    ip: text('ip'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_audit_logs_created').on(t.createdAt)],
);

export const apiTokensTable = sqliteTable(
  'api_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('api'),
    tokenPrefix: text('token_prefix').notNull(),
    tokenHash: text('token_hash').notNull(),
    scopesJson: text('scopes_json').notNull(),
    lastUsedAt: integer('last_used_at'),
    expiresAt: integer('expires_at'),
    createdAt: integer('created_at').notNull(),
    revokedAt: integer('revoked_at'),
  },
  (t) => [
    uniqueIndex('idx_api_tokens_hash').on(t.tokenHash),
    index('idx_api_tokens_user').on(t.userId, t.createdAt),
  ],
);

export const passkeysTable = sqliteTable(
  'passkeys',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    credentialId: text('credential_id').notNull(),
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull().default(0),
    transportsJson: text('transports_json').notNull().default('[]'),
    createdAt: integer('created_at').notNull(),
    lastUsedAt: integer('last_used_at'),
  },
  (t) => [
    uniqueIndex('idx_passkeys_credential').on(t.credentialId),
    index('idx_passkeys_user').on(t.userId, t.createdAt),
  ],
);

export const passkeyChallengesTable = sqliteTable(
  'passkey_challenges',
  {
    challenge: text('challenge').primaryKey(),
    userId: text('user_id').references(() => usersTable.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [index('idx_passkey_challenges_expires').on(t.expiresAt)],
);

export const revokedTokensTable = sqliteTable(
  'revoked_tokens',
  {
    jti: text('jti').primaryKey(),
    expiresAt: integer('expires_at').notNull(),
    revokedAt: integer('revoked_at').notNull(),
  },
  (t) => [index('idx_revoked_tokens_expires').on(t.expiresAt)],
);

export const rateLimitsTable = sqliteTable('rate_limits', {
  bucketKey: text('bucket_key').primaryKey(),
  count: integer('count').notNull(),
  resetAt: integer('reset_at').notNull(),
});

export const autoTagRulesTable = sqliteTable(
  'auto_tag_rules',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    tag: text('tag').notNull(),
    startGeofenceId: text('start_geofence_id'),
    endGeofenceId: text('end_geofence_id'),
    daysOfWeekJson: text('days_of_week_json'),
    startHour: integer('start_hour'),
    endHour: integer('end_hour'),
    priority: integer('priority').notNull().default(0),
    enabled: integer('enabled').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('idx_auto_tag_rules_priority').on(t.priority)],
);

export const maintenanceRecordsTable = sqliteTable(
  'maintenance_records',
  {
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehiclesTable.id, { onDelete: 'cascade' }),
    category: text('category').notNull(),
    title: text('title').notNull(),
    performedAt: integer('performed_at').notNull(),
    odometerKm: real('odometer_km'),
    cost: real('cost').notNull().default(0),
    currency: text('currency').notNull().default('EUR'),
    notes: text('notes'),
    invoiceNumber: text('invoice_number'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('idx_maintenance_records_vehicle').on(t.vehicleId, t.performedAt)],
);

export const maintenanceRemindersTable = sqliteTable(
  'maintenance_reminders',
  {
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehiclesTable.id, { onDelete: 'cascade' }),
    category: text('category').notNull(),
    title: text('title').notNull(),
    intervalKm: real('interval_km'),
    intervalDays: integer('interval_days'),
    lastDoneOdometerKm: real('last_done_odometer_km'),
    lastDoneAt: integer('last_done_at'),
    enabled: integer('enabled').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('idx_maintenance_reminders_vehicle').on(t.vehicleId)],
);

export const shareLinksTable = sqliteTable(
  'share_links',
  {
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehiclesTable.id, { onDelete: 'cascade' }),
    createdByUserId: text('created_by_user_id').notNull(),
    label: text('label').notNull(),
    tokenPrefix: text('token_prefix').notNull(),
    tokenHash: text('token_hash').notNull(),
    fuzzHomeRadiusM: real('fuzz_home_radius_m').notNull().default(500),
    expiresAt: integer('expires_at').notNull(),
    revokedAt: integer('revoked_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('idx_share_links_hash').on(t.tokenHash),
    index('idx_share_links_vehicle').on(t.vehicleId, t.createdAt),
  ],
);

export const schema = {
  vehiclesTable,
  snapshotsTable,
  positionsTable,
  drivesTable,
  chargeSessionsTable,
  parkingSessionsTable,
  commandAuditTable,
  apiUsageTable,
  usersTable,
  settingsTable,
  providerCredentialsTable,
  tariffsTable,
  geofencesTable,
  alertsTable,
  auditLogsTable,
  apiTokensTable,
  passkeysTable,
  passkeyChallengesTable,
  revokedTokensTable,
  rateLimitsTable,
  autoTagRulesTable,
  maintenanceRecordsTable,
  maintenanceRemindersTable,
  shareLinksTable,
};
