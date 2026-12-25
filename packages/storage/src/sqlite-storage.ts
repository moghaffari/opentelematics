import type {
  AlertRecord,
  AlertSeverity,
  AlertType,
  ApiCallType,
  ApiUsageRecord,
  AppSetting,
  AuditLogEntry,
  AutoTagRule,
  CanonicalCommand,
  CanonicalSnapshot,
  Capability,
  ChargerType,
  ChargeSession,
  CommandAuditEntry,
  DateRangeQuery,
  Drive,
  DriveTag,
  Geofence,
  MaintenanceCategory,
  MaintenanceRecord,
  MaintenanceReminder,
  ParkingSession,
  Passkey,
  PersonalAccessToken,
  PollingProfileId,
  Position,
  ProviderCredential,
  ShareLink,
  StorageAdapter,
  Tariff,
  TouSlot,
  User,
  UserRole,
  Vehicle,
  VehicleOnlineState,
  VehicleState,
} from '@opentelematics/core';
import type { SqlDriver, SqlStatement, SqlValue } from './driver.js';

function appendDateRange(
  clauses: string[],
  params: SqlValue[],
  column: string,
  query?: DateRangeQuery,
): string {
  if (query?.from !== undefined) {
    clauses.push(`${column} >= ?`);
    params.push(query.from);
  }
  if (query?.to !== undefined) {
    clauses.push(`${column} <= ?`);
    params.push(query.to);
  }

  let tail = '';
  if (query?.limit !== undefined) {
    tail += ' LIMIT ?';
    params.push(query.limit);
  }
  if (query?.offset !== undefined) {
    if (query.limit === undefined) {
      tail += ' LIMIT -1';
    }
    tail += ' OFFSET ?';
    params.push(query.offset);
  }
  return tail;
}

function buildWhere(clauses: string[]): string {
  return clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || raw.length === 0) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapVehicleRow(row: Record<string, unknown>): Vehicle {
  return {
    id: String(row.id),
    providerId: String(row.provider_id),
    externalId: String(row.external_id),
    vin: (row.vin as string | null) ?? null,
    displayName: String(row.display_name),
    make: String(row.make),
    model: (row.model as string | null) ?? null,
    year: row.year != null ? Number(row.year) : null,
    trim: (row.trim as string | null) ?? null,
    color: (row.color as string | null) ?? null,
    capabilities: parseJson<Capability[]>(row.capabilities_json, []),
    onlineState: String(row.online_state) as VehicleOnlineState,
    state: String(row.state) as VehicleState,
    odometerKm: row.odometer_km != null ? Number(row.odometer_km) : null,
    nominalBatteryCapacityKwh:
      row.nominal_battery_capacity_kwh != null ? Number(row.nominal_battery_capacity_kwh) : null,
    lastSeenAt: row.last_seen_at != null ? Number(row.last_seen_at) : null,
    pollingProfile: String(row.polling_profile) as PollingProfileId,
    pollingEnabled: Number(row.polling_enabled) !== 0,
    extensions: parseJson<Record<string, unknown> | undefined>(row.extensions_json, undefined),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapPositionRow(row: Record<string, unknown>): Position {
  return {
    id: String(row.id),
    vehicleId: String(row.vehicle_id),
    driveId: (row.drive_id as string | null) ?? null,
    timestamp: Number(row.timestamp),
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    heading: row.heading != null ? Number(row.heading) : null,
    speedKmh: row.speed_kmh != null ? Number(row.speed_kmh) : null,
    powerKw: row.power_kw != null ? Number(row.power_kw) : null,
    elevationM: row.elevation_m != null ? Number(row.elevation_m) : null,
    soc: row.soc != null ? Number(row.soc) : null,
    odometerKm: row.odometer_km != null ? Number(row.odometer_km) : null,
  };
}

function mapDriveRow(row: Record<string, unknown>): Drive {
  return {
    id: String(row.id),
    vehicleId: String(row.vehicle_id),
    startedAt: Number(row.started_at),
    endedAt: row.ended_at != null ? Number(row.ended_at) : null,
    status: String(row.status) as Drive['status'],
    startLatitude: row.start_latitude != null ? Number(row.start_latitude) : null,
    startLongitude: row.start_longitude != null ? Number(row.start_longitude) : null,
    startAddress: (row.start_address as string | null) ?? null,
    endLatitude: row.end_latitude != null ? Number(row.end_latitude) : null,
    endLongitude: row.end_longitude != null ? Number(row.end_longitude) : null,
    endAddress: (row.end_address as string | null) ?? null,
    startOdometerKm: row.start_odometer_km != null ? Number(row.start_odometer_km) : null,
    endOdometerKm: row.end_odometer_km != null ? Number(row.end_odometer_km) : null,
    distanceKm: Number(row.distance_km),
    durationSec: Number(row.duration_sec),
    startSoc: row.start_soc != null ? Number(row.start_soc) : null,
    endSoc: row.end_soc != null ? Number(row.end_soc) : null,
    energyUsedKwh: row.energy_used_kwh != null ? Number(row.energy_used_kwh) : null,
    efficiencyWhPerKm: row.efficiency_wh_per_km != null ? Number(row.efficiency_wh_per_km) : null,
    maxSpeedKmh: row.max_speed_kmh != null ? Number(row.max_speed_kmh) : null,
    avgSpeedKmh: row.avg_speed_kmh != null ? Number(row.avg_speed_kmh) : null,
    outsideTempAvgC: row.outside_temp_avg_c != null ? Number(row.outside_temp_avg_c) : null,
    tag: String(row.tag) as DriveTag,
    notes: (row.notes as string | null) ?? null,
    reconstructed: Number(row.reconstructed ?? 0) === 1,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapChargeRow(row: Record<string, unknown>): ChargeSession {
  return {
    id: String(row.id),
    vehicleId: String(row.vehicle_id),
    startedAt: Number(row.started_at),
    endedAt: row.ended_at != null ? Number(row.ended_at) : null,
    status: String(row.status) as ChargeSession['status'],
    latitude: row.latitude != null ? Number(row.latitude) : null,
    longitude: row.longitude != null ? Number(row.longitude) : null,
    address: (row.address as string | null) ?? null,
    geofenceId: (row.geofence_id as string | null) ?? null,
    startSoc: row.start_soc != null ? Number(row.start_soc) : null,
    endSoc: row.end_soc != null ? Number(row.end_soc) : null,
    energyAddedKwh: Number(row.energy_added_kwh),
    energyUsedKwh: row.energy_used_kwh != null ? Number(row.energy_used_kwh) : null,
    maxPowerKw: Number(row.max_power_kw),
    avgPowerKw: row.avg_power_kw != null ? Number(row.avg_power_kw) : null,
    chargerType: String(row.charger_type) as ChargerType,
    durationSec: Number(row.duration_sec),
    cost: row.cost != null ? Number(row.cost) : null,
    currency: (row.currency as string | null) ?? null,
    tariffName: (row.tariff_name as string | null) ?? null,
    tag: (row.tag ? String(row.tag) : 'untagged') as DriveTag,
    notes: (row.notes as string | null) ?? null,
    invoiceNumber: (row.invoice_number as string | null) ?? null,
    receiptFilename: (row.receipt_filename as string | null) ?? null,
    receiptMimeType: (row.receipt_mime_type as string | null) ?? null,
    receiptData: (row.receipt_data as string | null) ?? null,
    solarSharePct: row.solar_share_pct != null ? Number(row.solar_share_pct) : null,
    reconstructed: Number(row.reconstructed ?? 0) === 1,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapParkingRow(row: Record<string, unknown>): ParkingSession {
  return {
    id: String(row.id),
    vehicleId: String(row.vehicle_id),
    startedAt: Number(row.started_at),
    endedAt: row.ended_at != null ? Number(row.ended_at) : null,
    status: String(row.status) as ParkingSession['status'],
    latitude: row.latitude != null ? Number(row.latitude) : null,
    longitude: row.longitude != null ? Number(row.longitude) : null,
    address: (row.address as string | null) ?? null,
    geofenceId: (row.geofence_id as string | null) ?? null,
    startSoc: row.start_soc != null ? Number(row.start_soc) : null,
    endSoc: row.end_soc != null ? Number(row.end_soc) : null,
    socLost: row.soc_lost != null ? Number(row.soc_lost) : null,
    durationSec: Number(row.duration_sec),
    sentryActive: Number(row.sentry_active) !== 0,
    asleepDurationSec: Number(row.asleep_duration_sec),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapCommandAuditRow(row: Record<string, unknown>): CommandAuditEntry {
  return {
    id: String(row.id),
    vehicleId: String(row.vehicle_id),
    userId: (row.user_id as string | null) ?? null,
    commandType: String(row.command_type) as CanonicalCommand['type'],
    payloadJson: (row.payload_json as string | null) ?? null,
    ok: Number(row.ok) !== 0,
    message: (row.message as string | null) ?? null,
    errorCode: (row.error_code as string | null) ?? null,
    estimatedCostUsd: Number(row.estimated_cost_usd),
    createdAt: Number(row.created_at),
  };
}

function mapApiUsageRow(row: Record<string, unknown>): ApiUsageRecord {
  return {
    id: String(row.id),
    providerId: String(row.provider_id),
    vehicleId: (row.vehicle_id as string | null) ?? null,
    callType: String(row.call_type) as ApiCallType,
    count: Number(row.count),
    estimatedCostUsd: Number(row.estimated_cost_usd),
    timestamp: Number(row.timestamp),
  };
}

function mapUserRow(row: Record<string, unknown>): User {
  return {
    id: String(row.id),
    email: String(row.email),
    displayName: String(row.display_name),
    role: String(row.role) as UserRole,
    passwordHash: (row.password_hash as string | null) ?? null,
    authProvider: row.auth_provider ? String(row.auth_provider) : 'local',
    authSubject: (row.auth_subject as string | null) ?? null,
    mfaEnabled: Number(row.mfa_enabled ?? 0) !== 0,
    mfaSecretEncrypted: (row.mfa_secret_encrypted as string | null) ?? null,
    mfaRecoveryHashesJson: (row.mfa_recovery_hashes_json as string | null) ?? null,
    mfaLastTotpStep: row.mfa_last_totp_step != null ? Number(row.mfa_last_totp_step) : null,
    mfaPendingSecretEncrypted: (row.mfa_pending_secret_encrypted as string | null) ?? null,
    mfaPendingRecoveryHashesJson: (row.mfa_pending_recovery_hashes_json as string | null) ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapCredentialRow(row: Record<string, unknown>): ProviderCredential {
  return {
    id: String(row.id),
    providerId: String(row.provider_id),
    label: String(row.label),
    encryptedData: String(row.encrypted_data),
    region: (row.region as string | null) ?? null,
    expiresAt: row.expires_at != null ? Number(row.expires_at) : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapGeofenceRow(row: Record<string, unknown>): Geofence {
  return {
    id: String(row.id),
    name: String(row.name),
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    radiusM: Number(row.radius_m),
    tariffId: (row.tariff_id as string | null) ?? null,
    aiName: (row.ai_name as string | null) ?? null,
    hiddenFromAi: Number(row.hidden_from_ai ?? 0) === 1,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapTariffRow(row: Record<string, unknown>): Tariff {
  const touSchedule = parseJson<TouSlot[] | undefined>(row.tou_schedule_json, undefined);
  return {
    id: String(row.id),
    name: String(row.name),
    currency: String(row.currency),
    costPerKwh: Number(row.cost_per_kwh),
    idleFeePerMin: row.idle_fee_per_min != null ? Number(row.idle_fee_per_min) : null,
    geofenceId: (row.geofence_id as string | null) ?? null,
    isDefault: Number(row.is_default ?? 0) !== 0,
    ...(touSchedule !== undefined ? { touSchedule } : {}),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapAutoTagRuleRow(row: Record<string, unknown>): AutoTagRule {
  return {
    id: String(row.id),
    name: String(row.name),
    tag: String(row.tag) as AutoTagRule['tag'],
    startGeofenceId: (row.start_geofence_id as string | null) ?? null,
    endGeofenceId: (row.end_geofence_id as string | null) ?? null,
    daysOfWeek: parseJson<number[] | null>(row.days_of_week_json, null),
    startHour: row.start_hour != null ? Number(row.start_hour) : null,
    endHour: row.end_hour != null ? Number(row.end_hour) : null,
    priority: Number(row.priority ?? 0),
    enabled: Number(row.enabled ?? 1) !== 0,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapMaintenanceRecordRow(row: Record<string, unknown>): MaintenanceRecord {
  return {
    id: String(row.id),
    vehicleId: String(row.vehicle_id),
    category: String(row.category) as MaintenanceCategory,
    title: String(row.title),
    performedAt: Number(row.performed_at),
    odometerKm: row.odometer_km != null ? Number(row.odometer_km) : null,
    cost: Number(row.cost ?? 0),
    currency: String(row.currency ?? 'EUR'),
    notes: (row.notes as string | null) ?? null,
    invoiceNumber: (row.invoice_number as string | null) ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapMaintenanceReminderRow(row: Record<string, unknown>): MaintenanceReminder {
  return {
    id: String(row.id),
    vehicleId: String(row.vehicle_id),
    category: String(row.category) as MaintenanceCategory,
    title: String(row.title),
    intervalKm: row.interval_km != null ? Number(row.interval_km) : null,
    intervalDays: row.interval_days != null ? Number(row.interval_days) : null,
    lastDoneOdometerKm: row.last_done_odometer_km != null ? Number(row.last_done_odometer_km) : null,
    lastDoneAt: row.last_done_at != null ? Number(row.last_done_at) : null,
    enabled: Number(row.enabled ?? 1) !== 0,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapShareLinkRow(row: Record<string, unknown>): ShareLink {
  return {
    id: String(row.id),
    vehicleId: String(row.vehicle_id),
    createdByUserId: String(row.created_by_user_id),
    label: String(row.label),
    tokenPrefix: String(row.token_prefix),
    tokenHash: String(row.token_hash),
    fuzzHomeRadiusM: Number(row.fuzz_home_radius_m ?? 500),
    expiresAt: Number(row.expires_at),
    revokedAt: row.revoked_at != null ? Number(row.revoked_at) : null,
    createdAt: Number(row.created_at),
  };
}

function mapAlertRow(row: Record<string, unknown>): AlertRecord {
  return {
    id: String(row.id),
    vehicleId: (row.vehicle_id as string | null) ?? null,
    type: String(row.type) as AlertType,
    severity: String(row.severity) as AlertSeverity,
    title: String(row.title),
    message: String(row.message),
    acknowledged: Number(row.acknowledged ?? 0) !== 0,
    acknowledgedAt: row.acknowledged_at != null ? Number(row.acknowledged_at) : null,
    metadataJson: (row.metadata_json as string | null) ?? null,
    createdAt: Number(row.created_at),
  };
}

function mapAuditLogRow(row: Record<string, unknown>): AuditLogEntry {
  return {
    id: String(row.id),
    userId: (row.user_id as string | null) ?? null,
    userEmail: (row.user_email as string | null) ?? null,
    action: String(row.action),
    resource: String(row.resource),
    detail: (row.detail as string | null) ?? null,
    ip: (row.ip as string | null) ?? null,
    createdAt: Number(row.created_at),
  };
}

function mapApiTokenRow(row: Record<string, unknown>): PersonalAccessToken {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    kind: row.kind === 'ai' ? 'ai' : 'api',
    tokenPrefix: String(row.token_prefix),
    tokenHash: String(row.token_hash),
    scopes: parseJson<string[]>(row.scopes_json, []),
    lastUsedAt: row.last_used_at != null ? Number(row.last_used_at) : null,
    expiresAt: row.expires_at != null ? Number(row.expires_at) : null,
    createdAt: Number(row.created_at),
    revokedAt: row.revoked_at != null ? Number(row.revoked_at) : null,
  };
}

function mapPasskeyRow(row: Record<string, unknown>): Passkey {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    credentialId: String(row.credential_id),
    publicKey: String(row.public_key),
    counter: Number(row.counter),
    transports: parseJson<string[]>(row.transports_json, []),
    createdAt: Number(row.created_at),
    lastUsedAt: row.last_used_at != null ? Number(row.last_used_at) : null,
  };
}

function safeParseSnapshot(raw: unknown): CanonicalSnapshot | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  try {
    return JSON.parse(raw) as CanonicalSnapshot;
  } catch {
    return null;
  }
}

function toEpochMs(input: string | number): number {
  const ms = typeof input === 'string' ? Date.parse(input) : input;
  if (!Number.isFinite(ms)) {
    throw new Error(`Invalid timestamp: "${String(input)}"`);
  }
  return ms;
}

export class SqliteStorageAdapter implements StorageAdapter {
  constructor(private readonly driver: SqlDriver) {}

  // -------------------------------------------------------------------------
  // Vehicles
  // -------------------------------------------------------------------------

  async renameVehicle(id: string, displayName: string, updatedAt: number): Promise<void> {
    await this.driver.execute(
      'UPDATE vehicles SET display_name = ?, updated_at = ? WHERE id = ?',
      [displayName, updatedAt, id],
    );
  }

  async setBatteryCapacity(
    id: string,
    capacityKwh: number | null,
    updatedAt: number,
  ): Promise<void> {
    const previous = (await this.getVehicle(id))?.nominalBatteryCapacityKwh ?? null;
    await this.driver.execute(
      'UPDATE vehicles SET nominal_battery_capacity_kwh = ?, updated_at = ? WHERE id = ?',
      [capacityKwh, updatedAt, id],
    );
    // One statement, because D1 limits how many queries a request may run.
    // Same formula as the state machine. Imported energy differs from it, so it is kept.
    // A charge during a rebuilt drive hides how much the drive itself used.
    await this.driver.execute(
      `UPDATE drives SET
        energy_used_kwh = ROUND(MAX(0, start_soc - end_soc) / 100.0 * ?, 3),
        efficiency_wh_per_km = CASE WHEN distance_km > 0.05
          THEN ROUND(MAX(0, start_soc - end_soc) * 10.0 * ? / distance_km, 1) END,
        updated_at = ?
      WHERE vehicle_id = ? AND status = 'completed'
        AND start_soc IS NOT NULL AND end_soc IS NOT NULL
        AND (energy_used_kwh IS NULL
          OR ABS(energy_used_kwh - MAX(0, start_soc - end_soc) / 100.0 * ?) < 0.001)
        AND NOT (reconstructed = 1 AND (end_soc > start_soc OR EXISTS (
          SELECT 1 FROM charge_sessions c
          WHERE c.vehicle_id = drives.vehicle_id
            AND c.started_at < drives.ended_at
            AND COALESCE(c.ended_at, drives.ended_at) > drives.started_at)))`,
      [capacityKwh, capacityKwh, updatedAt, id, previous],
    );
  }

  /**
   * Inserts a car, or updates everything except its display name. Names change
   * only through `renameVehicle`, so a poll holding an older copy of the car
   * cannot write back a name that was changed meanwhile. For the same reason a
   * missing battery capacity keeps the stored one.
   */
  async upsertVehicle(v: Vehicle): Promise<void> {
    await this.driver.execute(
      `INSERT INTO vehicles (
        id, provider_id, external_id, vin, display_name, make, model, year, trim, color,
        capabilities_json, online_state, state, odometer_km, nominal_battery_capacity_kwh,
        last_seen_at, polling_profile, polling_enabled, extensions_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        provider_id = excluded.provider_id,
        external_id = excluded.external_id,
        vin = excluded.vin,
        make = excluded.make,
        model = excluded.model,
        year = excluded.year,
        trim = excluded.trim,
        color = excluded.color,
        capabilities_json = excluded.capabilities_json,
        online_state = excluded.online_state,
        state = excluded.state,
        odometer_km = excluded.odometer_km,
        nominal_battery_capacity_kwh = COALESCE(excluded.nominal_battery_capacity_kwh, vehicles.nominal_battery_capacity_kwh),
        last_seen_at = excluded.last_seen_at,
        polling_profile = excluded.polling_profile,
        polling_enabled = excluded.polling_enabled,
        extensions_json = excluded.extensions_json,
        updated_at = excluded.updated_at`,
      [
        v.id,
        v.providerId,
        v.externalId,
        v.vin ?? null,
        v.displayName,
        v.make,
        v.model ?? null,
        v.year ?? null,
        v.trim ?? null,
        v.color ?? null,
        JSON.stringify(v.capabilities),
        v.onlineState,
        v.state,
        v.odometerKm ?? null,
        v.nominalBatteryCapacityKwh ?? null,
        v.lastSeenAt ?? null,
        v.pollingProfile,
        v.pollingEnabled,
        v.extensions ? JSON.stringify(v.extensions) : null,
        v.createdAt,
        v.updatedAt,
      ],
    );
  }

  async getVehicle(id: string): Promise<Vehicle | null> {
    const rows = await this.driver.query(`SELECT * FROM vehicles WHERE id = ? LIMIT 1`, [id]);
    return rows[0] ? mapVehicleRow(rows[0]) : null;
  }

  async getVehicleByExternalId(providerId: string, externalId: string): Promise<Vehicle | null> {
    const rows = await this.driver.query(
      `SELECT * FROM vehicles WHERE provider_id = ? AND external_id = ? LIMIT 1`,
      [providerId, externalId],
    );
    return rows[0] ? mapVehicleRow(rows[0]) : null;
  }

  async listVehicles(): Promise<Vehicle[]> {
    const rows = await this.driver.query(`SELECT * FROM vehicles ORDER BY created_at ASC`);
    return rows.map(mapVehicleRow);
  }

  async deleteVehicle(id: string): Promise<void> {
    await this.driver.execute(`DELETE FROM vehicles WHERE id = ?`, [id]);
  }

  // -------------------------------------------------------------------------
  // Snapshots
  // -------------------------------------------------------------------------

  async saveSnapshot(snapshot: CanonicalSnapshot): Promise<void> {
    const id = snapshot.id ?? crypto.randomUUID();
    const record: CanonicalSnapshot = { ...snapshot, id };
    await this.driver.execute(
      `INSERT OR REPLACE INTO snapshots (
        id, vehicle_id, timestamp, source, online_state, soc, range_km, odometer_km,
        speed_kmh, power_kw, charging_state, latitude, longitude, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        snapshot.vehicleId,
        snapshot.timestamp,
        snapshot.source,
        snapshot.onlineState,
        snapshot.battery?.soc ?? null,
        snapshot.battery?.rangeKm ?? null,
        snapshot.drive?.odometerKm ?? null,
        snapshot.drive?.speedKmh ?? null,
        snapshot.drive?.powerKw ?? snapshot.charging?.powerKw ?? null,
        snapshot.charging?.state ?? null,
        snapshot.location?.latitude ?? null,
        snapshot.location?.longitude ?? null,
        JSON.stringify(record),
      ],
    );
  }

  async getLatestSnapshot(vehicleId: string): Promise<CanonicalSnapshot | null> {
    const rows = await this.driver.query<{ payload_json: string }>(
      `SELECT payload_json FROM snapshots WHERE vehicle_id = ? ORDER BY timestamp DESC LIMIT 1`,
      [vehicleId],
    );
    return rows[0] ? safeParseSnapshot(rows[0].payload_json) : null;
  }

  async listSnapshots(vehicleId: string, query?: DateRangeQuery): Promise<CanonicalSnapshot[]> {
    const clauses: string[] = ['vehicle_id = ?'];
    const params: SqlValue[] = [vehicleId];
    const tail = appendDateRange(clauses, params, 'timestamp', query);
    const rows = await this.driver.query<{ payload_json: string }>(
      `SELECT payload_json FROM snapshots${buildWhere(clauses)} ORDER BY timestamp DESC${tail}`,
      params,
    );
    return rows
      .map((row) => safeParseSnapshot(row.payload_json))
      .filter((s): s is CanonicalSnapshot => s !== null);
  }

  async listDailyRangeEstimates(
    vehicleId: string,
    query: { from: number; to: number },
  ): Promise<Array<{ dayStartMs: number; estimatedFullRangeKm: number; samples: number }>> {
    const rows = await this.driver.query<{ day: number; estimate: number; samples: number }>(
      `SELECT CAST(timestamp / 86400000 AS INTEGER) AS day,
              AVG(range_km * 100.0 / soc) AS estimate,
              COUNT(*) AS samples
         FROM snapshots
        WHERE vehicle_id = ? AND timestamp >= ? AND timestamp <= ?
          AND soc >= 20 AND range_km > 0
        GROUP BY day
        ORDER BY day ASC`,
      [vehicleId, query.from, query.to],
    );
    return rows.map((row) => ({
      dayStartMs: Number(row.day) * 86_400_000,
      estimatedFullRangeKm: Math.round(Number(row.estimate) * 10) / 10,
      samples: Number(row.samples),
    }));
  }

  async listSnapshotsBetween(
    vehicleId: string,
    fromIso: string | number,
    toIso: string | number,
  ): Promise<CanonicalSnapshot[]> {
    const fromMs = toEpochMs(fromIso);
    const toMs = toEpochMs(toIso);
    const rows = await this.driver.query<{ payload_json: string }>(
      `SELECT payload_json FROM snapshots
       WHERE vehicle_id = ? AND timestamp >= ? AND timestamp <= ?
       ORDER BY timestamp ASC`,
      [vehicleId, fromMs, toMs],
    );
    return rows
      .map((row) => safeParseSnapshot(row.payload_json))
      .filter((s): s is CanonicalSnapshot => s !== null);
  }

  // -------------------------------------------------------------------------
  // Positions
  // -------------------------------------------------------------------------

  async savePosition(position: Position): Promise<void> {
    const id = position.id ?? crypto.randomUUID();
    await this.driver.execute(
      `INSERT OR REPLACE INTO positions (
        id, vehicle_id, drive_id, timestamp, latitude, longitude,
        heading, speed_kmh, power_kw, elevation_m, soc, odometer_km
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        position.vehicleId,
        position.driveId ?? null,
        position.timestamp,
        position.latitude,
        position.longitude,
        position.heading ?? null,
        position.speedKmh ?? null,
        position.powerKw ?? null,
        position.elevationM ?? null,
        position.soc ?? null,
        position.odometerKm ?? null,
      ],
    );
  }

  async savePositions(positions: Position[]): Promise<void> {
    if (positions.length === 0) return;
    const statements: SqlStatement[] = positions.map((p) => ({
      sql: `INSERT OR REPLACE INTO positions (
        id, vehicle_id, drive_id, timestamp, latitude, longitude,
        heading, speed_kmh, power_kw, elevation_m, soc, odometer_km
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        p.id ?? crypto.randomUUID(),
        p.vehicleId,
        p.driveId ?? null,
        p.timestamp,
        p.latitude,
        p.longitude,
        p.heading ?? null,
        p.speedKmh ?? null,
        p.powerKw ?? null,
        p.elevationM ?? null,
        p.soc ?? null,
        p.odometerKm ?? null,
      ],
    }));
    await this.driver.batch(statements);
  }

  async listPositions(
    vehicleId: string,
    query?: DateRangeQuery & { driveId?: string },
  ): Promise<Position[]> {
    const clauses: string[] = ['vehicle_id = ?'];
    const params: SqlValue[] = [vehicleId];
    if (query?.driveId !== undefined) {
      clauses.push('drive_id = ?');
      params.push(query.driveId);
    }
    const tail = appendDateRange(clauses, params, 'timestamp', query);
    const rows = await this.driver.query(
      `SELECT * FROM positions${buildWhere(clauses)} ORDER BY timestamp ASC${tail}`,
      params,
    );
    return rows.map(mapPositionRow);
  }

  async listPositionsForYear(
    vehicleId: string,
    fromMs: number,
    toMs: number,
    limit = 5000,
  ): Promise<Position[]> {
    const safeLimit = Math.max(1, Math.floor(limit));
    // [HIGH-02] Downsample at the SQL layer via ROW_NUMBER() + stride to avoid loading unbounded rows into Worker memory
    const countRows = await this.driver.query<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM positions
       WHERE vehicle_id = ? AND timestamp >= ? AND timestamp < ?`,
      [vehicleId, fromMs, toMs],
    );
    const total = Number(countRows[0]?.cnt ?? 0);
    if (total === 0) return [];

    const stride = Math.max(1, Math.ceil(total / safeLimit));
    const rows = await this.driver.query(
      `SELECT id, vehicle_id, drive_id, timestamp, latitude, longitude,
              heading, speed_kmh, power_kw, elevation_m, soc, odometer_km
       FROM (
         SELECT id, vehicle_id, drive_id, timestamp, latitude, longitude,
                heading, speed_kmh, power_kw, elevation_m, soc, odometer_km,
                ROW_NUMBER() OVER (ORDER BY timestamp ASC) AS rn
         FROM positions
         WHERE vehicle_id = ? AND timestamp >= ? AND timestamp < ?
       )
       WHERE ((rn - 1) % ?) = 0
       LIMIT ?`,
      [vehicleId, fromMs, toMs, stride, safeLimit],
    );
    return rows.map(mapPositionRow);
  }

  // -------------------------------------------------------------------------
  // Drives
  // -------------------------------------------------------------------------

  async upsertDrive(d: Drive): Promise<void> {
    await this.driver.execute(
      `INSERT INTO drives (
        id, vehicle_id, started_at, ended_at, status,
        start_latitude, start_longitude, start_address,
        end_latitude, end_longitude, end_address,
        start_odometer_km, end_odometer_km, distance_km, duration_sec,
        start_soc, end_soc, energy_used_kwh, efficiency_wh_per_km,
        max_speed_kmh, avg_speed_kmh, outside_temp_avg_c,
        tag, notes, reconstructed, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        ended_at = excluded.ended_at,
        status = excluded.status,
        start_latitude = excluded.start_latitude,
        start_longitude = excluded.start_longitude,
        start_address = excluded.start_address,
        end_latitude = excluded.end_latitude,
        end_longitude = excluded.end_longitude,
        end_address = excluded.end_address,
        start_odometer_km = excluded.start_odometer_km,
        end_odometer_km = excluded.end_odometer_km,
        distance_km = excluded.distance_km,
        duration_sec = excluded.duration_sec,
        start_soc = excluded.start_soc,
        end_soc = excluded.end_soc,
        energy_used_kwh = excluded.energy_used_kwh,
        efficiency_wh_per_km = excluded.efficiency_wh_per_km,
        max_speed_kmh = excluded.max_speed_kmh,
        avg_speed_kmh = excluded.avg_speed_kmh,
        outside_temp_avg_c = excluded.outside_temp_avg_c,
        tag = excluded.tag,
        notes = excluded.notes,
        reconstructed = MAX(drives.reconstructed, excluded.reconstructed),
        updated_at = excluded.updated_at`,
      [
        d.id,
        d.vehicleId,
        d.startedAt,
        d.endedAt ?? null,
        d.status,
        d.startLatitude ?? null,
        d.startLongitude ?? null,
        d.startAddress ?? null,
        d.endLatitude ?? null,
        d.endLongitude ?? null,
        d.endAddress ?? null,
        d.startOdometerKm ?? null,
        d.endOdometerKm ?? null,
        d.distanceKm,
        d.durationSec,
        d.startSoc ?? null,
        d.endSoc ?? null,
        d.energyUsedKwh ?? null,
        d.efficiencyWhPerKm ?? null,
        d.maxSpeedKmh ?? null,
        d.avgSpeedKmh ?? null,
        d.outsideTempAvgC ?? null,
        d.tag,
        d.notes ?? null,
        d.reconstructed ? 1 : 0,
        d.createdAt,
        d.updatedAt,
      ],
    );
  }

  async getDrive(id: string): Promise<Drive | null> {
    const rows = await this.driver.query(`SELECT * FROM drives WHERE id = ? LIMIT 1`, [id]);
    return rows[0] ? mapDriveRow(rows[0]) : null;
  }

  async getActiveDrive(vehicleId: string): Promise<Drive | null> {
    const rows = await this.driver.query(
      `SELECT * FROM drives WHERE vehicle_id = ? AND status = 'in_progress' ORDER BY started_at DESC LIMIT 1`,
      [vehicleId],
    );
    return rows[0] ? mapDriveRow(rows[0]) : null;
  }

  async listDrives(
    vehicleId: string,
    query?: DateRangeQuery & { tag?: DriveTag },
  ): Promise<Drive[]> {
    const clauses: string[] = ['vehicle_id = ?'];
    const params: SqlValue[] = [vehicleId];
    if (query?.tag !== undefined) {
      clauses.push('tag = ?');
      params.push(query.tag);
    }
    const tail = appendDateRange(clauses, params, 'started_at', query);
    const rows = await this.driver.query(
      `SELECT * FROM drives${buildWhere(clauses)} ORDER BY started_at DESC${tail}`,
      params,
    );
    return rows.map(mapDriveRow);
  }

  async updateDriveLogbook(
    id: string,
    patch: { tag?: DriveTag; notes?: string | null },
  ): Promise<void> {
    const sets: string[] = [];
    const params: SqlValue[] = [];
    if (patch.tag !== undefined) {
      sets.push('tag = ?');
      params.push(patch.tag);
    }
    if (patch.notes !== undefined) {
      sets.push('notes = ?');
      params.push(patch.notes);
    }
    if (sets.length === 0) return;
    sets.push('updated_at = ?');
    params.push(Date.now());
    params.push(id);
    await this.driver.execute(`UPDATE drives SET ${sets.join(', ')} WHERE id = ?`, params);
  }

  // -------------------------------------------------------------------------
  // Charge Sessions
  // -------------------------------------------------------------------------

  async upsertChargeSession(s: ChargeSession): Promise<void> {
    await this.driver.execute(
      `INSERT INTO charge_sessions (
        id, vehicle_id, started_at, ended_at, status,
        latitude, longitude, address, geofence_id,
        start_soc, end_soc, energy_added_kwh, energy_used_kwh,
        max_power_kw, avg_power_kw, charger_type, duration_sec,
        cost, currency, tariff_name, tag, notes,
        invoice_number, receipt_filename, receipt_mime_type, receipt_data, solar_share_pct, reconstructed,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        ended_at = excluded.ended_at,
        status = excluded.status,
        latitude = excluded.latitude,
        longitude = excluded.longitude,
        address = excluded.address,
        geofence_id = excluded.geofence_id,
        start_soc = excluded.start_soc,
        end_soc = excluded.end_soc,
        energy_added_kwh = excluded.energy_added_kwh,
        energy_used_kwh = excluded.energy_used_kwh,
        max_power_kw = excluded.max_power_kw,
        avg_power_kw = excluded.avg_power_kw,
        charger_type = excluded.charger_type,
        duration_sec = excluded.duration_sec,
        cost = excluded.cost,
        currency = excluded.currency,
        tariff_name = excluded.tariff_name,
        tag = excluded.tag,
        notes = excluded.notes,
        invoice_number = excluded.invoice_number,
        receipt_filename = excluded.receipt_filename,
        receipt_mime_type = excluded.receipt_mime_type,
        receipt_data = excluded.receipt_data,
        solar_share_pct = excluded.solar_share_pct,
        reconstructed = MAX(charge_sessions.reconstructed, excluded.reconstructed),
        updated_at = excluded.updated_at`,
      [
        s.id,
        s.vehicleId,
        s.startedAt,
        s.endedAt ?? null,
        s.status,
        s.latitude ?? null,
        s.longitude ?? null,
        s.address ?? null,
        s.geofenceId ?? null,
        s.startSoc ?? null,
        s.endSoc ?? null,
        s.energyAddedKwh,
        s.energyUsedKwh ?? null,
        s.maxPowerKw,
        s.avgPowerKw ?? null,
        s.chargerType,
        s.durationSec,
        s.cost ?? null,
        s.currency ?? null,
        s.tariffName ?? null,
        s.tag ?? 'untagged',
        s.notes ?? null,
        s.invoiceNumber ?? null,
        s.receiptFilename ?? null,
        s.receiptMimeType ?? null,
        s.receiptData ?? null,
        s.solarSharePct ?? null,
        s.reconstructed ? 1 : 0,
        s.createdAt,
        s.updatedAt,
      ],
    );
  }

  async correctChargeSession(s: ChargeSession): Promise<void> {
    await this.driver.execute(
      `UPDATE charge_sessions SET
        started_at = ?, ended_at = ?, status = ?, latitude = ?, longitude = ?, address = ?,
        geofence_id = ?, start_soc = ?, end_soc = ?, energy_added_kwh = ?, energy_used_kwh = ?,
        max_power_kw = ?, avg_power_kw = ?, charger_type = ?, duration_sec = ?,
        cost = ?, currency = ?, tariff_name = ?, reconstructed = 0,
        notes = CASE WHEN notes LIKE 'Reconstructed from battery readings:%' THEN NULL ELSE notes END,
        updated_at = ?
       WHERE id = ?`,
      [
        s.startedAt,
        s.endedAt ?? null,
        s.status,
        s.latitude ?? null,
        s.longitude ?? null,
        s.address ?? null,
        s.geofenceId ?? null,
        s.startSoc ?? null,
        s.endSoc ?? null,
        s.energyAddedKwh,
        s.energyUsedKwh ?? null,
        s.maxPowerKw,
        s.avgPowerKw ?? null,
        s.chargerType,
        s.durationSec,
        s.cost ?? null,
        s.currency ?? null,
        s.tariffName ?? null,
        s.updatedAt,
        s.id,
      ],
    );
  }

  async deleteChargeSession(id: string): Promise<void> {
    await this.driver.execute(`DELETE FROM charge_sessions WHERE id = ?`, [id]);
  }

  async getChargeSession(id: string): Promise<ChargeSession | null> {
    const rows = await this.driver.query(`SELECT * FROM charge_sessions WHERE id = ? LIMIT 1`, [
      id,
    ]);
    return rows[0] ? mapChargeRow(rows[0]) : null;
  }

  async getChargeSessionById(id: string): Promise<ChargeSession | null> {
    return this.getChargeSession(id);
  }

  async getActiveChargeSession(vehicleId: string): Promise<ChargeSession | null> {
    const rows = await this.driver.query(
      `SELECT * FROM charge_sessions WHERE vehicle_id = ? AND status = 'in_progress' ORDER BY started_at DESC LIMIT 1`,
      [vehicleId],
    );
    return rows[0] ? mapChargeRow(rows[0]) : null;
  }

  async listChargeSessions(
    vehicleId: string,
    query?: DateRangeQuery & { tag?: DriveTag },
  ): Promise<ChargeSession[]> {
    const clauses: string[] = ['vehicle_id = ?'];
    const params: SqlValue[] = [vehicleId];
    if (query?.tag !== undefined) {
      clauses.push('tag = ?');
      params.push(query.tag);
    }
    const tail = appendDateRange(clauses, params, 'started_at', query);
    // [MED-07] Omit receipt_data blob from list queries to prevent Worker OOM; fetch full receipt via getChargeSessionById
    const rows = await this.driver.query(
      `SELECT id, vehicle_id, started_at, ended_at, status,
        latitude, longitude, address, geofence_id,
        start_soc, end_soc, energy_added_kwh, energy_used_kwh,
        max_power_kw, avg_power_kw, charger_type, duration_sec,
        cost, currency, tariff_name, tag, notes,
        invoice_number, receipt_filename, receipt_mime_type, solar_share_pct, reconstructed,
        created_at, updated_at
       FROM charge_sessions${buildWhere(clauses)} ORDER BY started_at DESC${tail}`,
      params,
    );
    return rows.map((row) => ({ ...mapChargeRow(row), receiptData: undefined }));
  }

  async updateChargeSession(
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
  ): Promise<void> {
    const sets: string[] = [];
    const params: SqlValue[] = [];
    if (patch.cost !== undefined) {
      sets.push('cost = ?');
      params.push(patch.cost);
    }
    if (patch.currency !== undefined) {
      sets.push('currency = ?');
      params.push(patch.currency);
    }
    if (patch.tariffName !== undefined) {
      sets.push('tariff_name = ?');
      params.push(patch.tariffName);
    }
    if (patch.tag !== undefined) {
      sets.push('tag = ?');
      params.push(patch.tag);
    }
    if (patch.notes !== undefined) {
      sets.push('notes = ?');
      params.push(patch.notes);
    }
    if (patch.invoiceNumber !== undefined) {
      sets.push('invoice_number = ?');
      params.push(patch.invoiceNumber);
    }
    if (patch.receiptFilename !== undefined) {
      sets.push('receipt_filename = ?');
      params.push(patch.receiptFilename);
    }
    if (patch.receiptMimeType !== undefined) {
      sets.push('receipt_mime_type = ?');
      params.push(patch.receiptMimeType);
    }
    if (patch.receiptData !== undefined) {
      sets.push('receipt_data = ?');
      params.push(patch.receiptData);
    }
    if (patch.solarSharePct !== undefined) {
      sets.push('solar_share_pct = ?');
      params.push(patch.solarSharePct);
    }
    if (sets.length === 0) return;
    sets.push('updated_at = ?');
    params.push(Date.now());
    params.push(id);
    await this.driver.execute(`UPDATE charge_sessions SET ${sets.join(', ')} WHERE id = ?`, params);
  }

  // -------------------------------------------------------------------------
  // Parking Sessions
  // -------------------------------------------------------------------------

  async upsertParkingSession(s: ParkingSession): Promise<void> {
    await this.driver.execute(
      `INSERT INTO parking_sessions (
        id, vehicle_id, started_at, ended_at, status,
        latitude, longitude, address, geofence_id,
        start_soc, end_soc, soc_lost, duration_sec,
        sentry_active, asleep_duration_sec, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        ended_at = excluded.ended_at,
        status = excluded.status,
        latitude = excluded.latitude,
        longitude = excluded.longitude,
        address = excluded.address,
        geofence_id = excluded.geofence_id,
        start_soc = excluded.start_soc,
        end_soc = excluded.end_soc,
        soc_lost = excluded.soc_lost,
        duration_sec = excluded.duration_sec,
        sentry_active = excluded.sentry_active,
        asleep_duration_sec = excluded.asleep_duration_sec,
        updated_at = excluded.updated_at`,
      [
        s.id,
        s.vehicleId,
        s.startedAt,
        s.endedAt ?? null,
        s.status,
        s.latitude ?? null,
        s.longitude ?? null,
        s.address ?? null,
        s.geofenceId ?? null,
        s.startSoc ?? null,
        s.endSoc ?? null,
        s.socLost ?? null,
        s.durationSec,
        s.sentryActive,
        s.asleepDurationSec,
        s.createdAt,
        s.updatedAt,
      ],
    );
  }

  async getActiveParkingSession(vehicleId: string): Promise<ParkingSession | null> {
    const rows = await this.driver.query(
      `SELECT * FROM parking_sessions WHERE vehicle_id = ? AND status = 'in_progress' ORDER BY started_at DESC LIMIT 1`,
      [vehicleId],
    );
    return rows[0] ? mapParkingRow(rows[0]) : null;
  }

  async listParkingSessions(
    vehicleId: string,
    query?: DateRangeQuery | number,
  ): Promise<ParkingSession[]> {
    const normalized: DateRangeQuery | undefined =
      typeof query === 'number' ? { limit: query } : query;
    const clauses: string[] = ['vehicle_id = ?'];
    const params: SqlValue[] = [vehicleId];
    const tail = appendDateRange(clauses, params, 'started_at', normalized);
    const rows = await this.driver.query(
      `SELECT * FROM parking_sessions${buildWhere(clauses)} ORDER BY started_at DESC${tail}`,
      params,
    );
    return rows.map(mapParkingRow);
  }

  // -------------------------------------------------------------------------
  // Alerts
  // -------------------------------------------------------------------------

  async insertAlert(alert: AlertRecord): Promise<void> {
    await this.driver.execute(
      `INSERT INTO alerts (
        id, vehicle_id, type, severity, title, message,
        acknowledged, acknowledged_at, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        alert.id,
        alert.vehicleId ?? null,
        alert.type,
        alert.severity,
        alert.title,
        alert.message,
        alert.acknowledged,
        alert.acknowledgedAt ?? null,
        alert.metadataJson ?? null,
        alert.createdAt,
      ],
    );
  }

  async listAlerts(
    vehicleId?: string,
    opts?: DateRangeQuery & { unacknowledgedOnly?: boolean },
  ): Promise<AlertRecord[]> {
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (vehicleId !== undefined) {
      clauses.push('vehicle_id = ?');
      params.push(vehicleId);
    }
    if (opts?.unacknowledgedOnly) {
      clauses.push('acknowledged = 0');
    }
    const tail = appendDateRange(clauses, params, 'created_at', opts);
    const rows = await this.driver.query(
      `SELECT * FROM alerts${buildWhere(clauses)} ORDER BY created_at DESC${tail}`,
      params,
    );
    return rows.map(mapAlertRow);
  }

  async acknowledgeAlert(id: string, acknowledgedAt: number = Date.now()): Promise<void> {
    await this.driver.execute(
      `UPDATE alerts SET acknowledged = 1, acknowledged_at = ? WHERE id = ?`,
      [acknowledgedAt, id],
    );
  }

  // -------------------------------------------------------------------------
  // Audit Logs
  // -------------------------------------------------------------------------

  async insertAuditLog(entry: AuditLogEntry): Promise<void> {
    await this.driver.execute(
      `INSERT INTO audit_logs (
        id, user_id, user_email, action, resource, detail, ip, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.id,
        entry.userId ?? null,
        entry.userEmail ?? null,
        entry.action,
        entry.resource,
        entry.detail ?? null,
        entry.ip ?? null,
        entry.createdAt,
      ],
    );
  }

  async listAuditLogs(query?: DateRangeQuery | number): Promise<AuditLogEntry[]> {
    const normalized: DateRangeQuery | undefined =
      typeof query === 'number' ? { limit: query } : query;
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    const tail = appendDateRange(clauses, params, 'created_at', normalized);
    const rows = await this.driver.query(
      `SELECT * FROM audit_logs${buildWhere(clauses)} ORDER BY created_at DESC, rowid DESC${tail}`,
      params,
    );
    return rows.map(mapAuditLogRow);
  }

  // -------------------------------------------------------------------------
  // Personal Access Tokens (API Tokens)
  // -------------------------------------------------------------------------

  async insertApiToken(token: PersonalAccessToken): Promise<void> {
    await this.driver.execute(
      `INSERT INTO api_tokens (
        id, user_id, name, token_prefix, token_hash, scopes_json,
        last_used_at, expires_at, created_at, revoked_at, kind
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        token.id,
        token.userId,
        token.name,
        token.tokenPrefix,
        token.tokenHash,
        JSON.stringify(token.scopes),
        token.lastUsedAt ?? null,
        token.expiresAt ?? null,
        token.createdAt,
        token.revokedAt ?? null,
        token.kind ?? 'api',
      ],
    );
  }

  async listApiTokens(userId: string): Promise<PersonalAccessToken[]> {
    const rows = await this.driver.query(
      `SELECT * FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC`,
      [userId],
    );
    return rows.map(mapApiTokenRow);
  }

  async getApiTokenByHash(tokenHash: string): Promise<PersonalAccessToken | null> {
    const rows = await this.driver.query(
      `SELECT * FROM api_tokens WHERE token_hash = ? LIMIT 1`,
      [tokenHash],
    );
    return rows[0] ? mapApiTokenRow(rows[0]) : null;
  }

  async touchApiToken(id: string, usedAt: number = Date.now()): Promise<void> {
    await this.driver.execute(`UPDATE api_tokens SET last_used_at = ? WHERE id = ?`, [usedAt, id]);
  }

  async revokeApiToken(
    id: string,
    revokedAt: number = Date.now(),
    userId?: string,
  ): Promise<boolean> {
    const res =
      userId !== undefined
        ? await this.driver.execute(
            `UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
            [revokedAt, id, userId],
          )
        : await this.driver.execute(
            `UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`,
            [revokedAt, id],
          );
    return res.changes > 0;
  }

  // -------------------------------------------------------------------------
  // Passkeys
  // -------------------------------------------------------------------------

  async insertPasskey(passkey: Passkey): Promise<void> {
    await this.driver.execute(
      `INSERT INTO passkeys (
        id, user_id, name, credential_id, public_key, counter,
        transports_json, created_at, last_used_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        passkey.id,
        passkey.userId,
        passkey.name,
        passkey.credentialId,
        passkey.publicKey,
        passkey.counter,
        JSON.stringify(passkey.transports),
        passkey.createdAt,
        passkey.lastUsedAt,
      ],
    );
  }

  async listPasskeys(userId: string): Promise<Passkey[]> {
    const rows = await this.driver.query(
      `SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at ASC`,
      [userId],
    );
    return rows.map(mapPasskeyRow);
  }

  async getPasskeyByCredentialId(credentialId: string): Promise<Passkey | null> {
    const rows = await this.driver.query(
      `SELECT * FROM passkeys WHERE credential_id = ? LIMIT 1`,
      [credentialId],
    );
    return rows[0] ? mapPasskeyRow(rows[0]) : null;
  }

  async recordPasskeyUse(
    id: string,
    use: { previousCounter: number; counter: number; usedAt: number },
  ): Promise<boolean> {
    const res = await this.driver.execute(
      `UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ? AND counter = ?`,
      [use.counter, use.usedAt, id, use.previousCounter],
    );
    return res.changes > 0;
  }

  async renamePasskey(id: string, userId: string, name: string): Promise<boolean> {
    const res = await this.driver.execute(
      `UPDATE passkeys SET name = ? WHERE id = ? AND user_id = ?`,
      [name, id, userId],
    );
    return res.changes > 0;
  }

  async deletePasskey(id: string, userId: string, now: number = Date.now()): Promise<boolean> {
    const res = await this.driver.execute(`DELETE FROM passkeys WHERE id = ? AND user_id = ?`, [
      id,
      userId,
    ]);
    if (res.changes === 0) return false;
    // Sessions carry their issue time in whole seconds
    await this.driver.execute(`UPDATE users SET session_invalid_before = ? WHERE id = ?`, [
      Math.floor(now / 1000) * 1000,
      userId,
    ]);
    return true;
  }

  async savePasskeyChallenge(
    challenge: string,
    userId: string | null,
    expiresAt: number,
    now: number = Date.now(),
  ): Promise<void> {
    await this.driver.execute(`DELETE FROM passkey_challenges WHERE expires_at <= ?`, [now]);
    await this.driver.execute(
      `INSERT INTO passkey_challenges (challenge, user_id, expires_at) VALUES (?, ?, ?)`,
      [challenge, userId, expiresAt],
    );
  }

  async consumePasskeyChallenge(
    challenge: string,
    userId: string | null,
    now: number = Date.now(),
  ): Promise<boolean> {
    // One statement, so two answers at the same time cannot both succeed
    const res = await this.driver.execute(
      `DELETE FROM passkey_challenges WHERE challenge = ? AND user_id IS ? AND expires_at > ?`,
      [challenge, userId, now],
    );
    return res.changes > 0;
  }

  // -------------------------------------------------------------------------
  // Security Hardening (TOTP anti-replay, JWT revocation, persistent rate limiting)
  // -------------------------------------------------------------------------

  async recordTotpStepIfNewer(
    userId: string,
    step: number,
    now: number = Date.now(),
  ): Promise<boolean> {
    const res = await this.driver.execute(
      `UPDATE users
       SET mfa_enabled = 1, mfa_last_totp_step = ?, updated_at = ?
       WHERE id = ? AND (mfa_last_totp_step IS NULL OR mfa_last_totp_step < ?)`,
      [step, now, userId, step],
    );
    return res.changes > 0;
  }

  async revokeSessionJti(
    jti: string,
    expiresAt: number,
    now: number = Date.now(),
  ): Promise<void> {
    await this.driver.execute(
      `INSERT OR REPLACE INTO revoked_tokens (jti, expires_at, revoked_at) VALUES (?, ?, ?)`,
      [jti, expiresAt, now],
    );
    // Opportunistically purge expired revocations
    await this.driver.execute(`DELETE FROM revoked_tokens WHERE expires_at <= ?`, [now]);
  }

  async isSessionJtiRevoked(
    jti: string,
    now: number = Date.now(),
    session?: { userId: string; issuedAtSec: number },
  ): Promise<boolean> {
    const rows = await this.driver.query<{ found: number }>(
      `SELECT 1 AS found FROM revoked_tokens WHERE jti = ? AND expires_at > ?
       UNION ALL
       SELECT 1 AS found FROM users WHERE id = ? AND session_invalid_before > ?
       LIMIT 1`,
      [jti, now, session?.userId ?? null, (session?.issuedAtSec ?? 0) * 1000],
    );
    return rows.length > 0;
  }

  async consumeRateLimit(
    key: string,
    maxAttempts: number,
    windowMs: number,
    now: number = Date.now(),
  ): Promise<{ allowed: boolean; retryAfterSec: number }> {
    const nextResetAt = now + Math.max(1000, windowMs);
    await this.driver.execute(
      `INSERT INTO rate_limits (bucket_key, count, reset_at)
       VALUES (?, 1, ?)
       ON CONFLICT(bucket_key) DO UPDATE SET
         count = CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
         reset_at = CASE WHEN rate_limits.reset_at <= ? THEN ? ELSE rate_limits.reset_at END`,
      [key, nextResetAt, now, now, nextResetAt],
    );

    const rows = await this.driver.query<{ count: number; reset_at: number }>(
      `SELECT count, reset_at FROM rate_limits WHERE bucket_key = ? LIMIT 1`,
      [key],
    );
    const row = rows[0];
    if (!row) {
      return { allowed: true, retryAfterSec: 0 };
    }

    const count = Number(row.count);
    const resetAt = Number(row.reset_at);
    // Purge expired buckets when a window opens, not on every request: each delete costs D1 quota
    if (count === 1) {
      await this.driver.execute(`DELETE FROM rate_limits WHERE reset_at <= ?`, [now]);
    }
    if (count > maxAttempts) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((resetAt - now) / 1000)),
      };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  // -------------------------------------------------------------------------
  // Data Retention / Privacy
  // -------------------------------------------------------------------------

  async pruneTelemetryBefore(
    cutoffIso: string | number,
  ): Promise<{ deletedSnapshots: number; deletedPositions: number }> {
    const cutoffMs = toEpochMs(cutoffIso);
    const snapRes = await this.driver.execute(`DELETE FROM snapshots WHERE timestamp < ?`, [
      cutoffMs,
    ]);
    const posRes = await this.driver.execute(`DELETE FROM positions WHERE timestamp < ?`, [
      cutoffMs,
    ]);
    return {
      deletedSnapshots: snapRes.changes,
      deletedPositions: posRes.changes,
    };
  }

  // -------------------------------------------------------------------------
  // Command Audit
  // -------------------------------------------------------------------------

  async saveCommandAudit(entry: CommandAuditEntry): Promise<void> {
    await this.driver.execute(
      `INSERT INTO command_audit (
        id, vehicle_id, user_id, command_type, payload_json,
        ok, message, error_code, estimated_cost_usd, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.id,
        entry.vehicleId,
        entry.userId ?? null,
        entry.commandType,
        entry.payloadJson ?? null,
        entry.ok,
        entry.message ?? null,
        entry.errorCode ?? null,
        entry.estimatedCostUsd,
        entry.createdAt,
      ],
    );
  }

  async listCommandAudit(vehicleId?: string, query?: DateRangeQuery): Promise<CommandAuditEntry[]> {
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (vehicleId !== undefined) {
      clauses.push('vehicle_id = ?');
      params.push(vehicleId);
    }
    const tail = appendDateRange(clauses, params, 'created_at', query);
    const rows = await this.driver.query(
      `SELECT * FROM command_audit${buildWhere(clauses)} ORDER BY created_at DESC${tail}`,
      params,
    );
    return rows.map(mapCommandAuditRow);
  }

  // -------------------------------------------------------------------------
  // API Usage
  // -------------------------------------------------------------------------

  async recordApiUsage(record: ApiUsageRecord): Promise<void> {
    await this.driver.execute(
      `INSERT INTO api_usage (
        id, provider_id, vehicle_id, call_type, count, estimated_cost_usd, timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.providerId,
        record.vehicleId ?? null,
        record.callType,
        record.count,
        record.estimatedCostUsd,
        record.timestamp,
      ],
    );
  }

  async listApiUsage(providerId: string, query?: DateRangeQuery): Promise<ApiUsageRecord[]> {
    const clauses: string[] = ['provider_id = ?'];
    const params: SqlValue[] = [providerId];
    const tail = appendDateRange(clauses, params, 'timestamp', query);
    const rows = await this.driver.query(
      `SELECT * FROM api_usage${buildWhere(clauses)} ORDER BY timestamp DESC${tail}`,
      params,
    );
    return rows.map(mapApiUsageRow);
  }

  // -------------------------------------------------------------------------
  // Users
  // -------------------------------------------------------------------------

  async createUser(user: User): Promise<void> {
    await this.driver.execute(
      `INSERT INTO users (
        id, email, display_name, role, password_hash,
        auth_provider, auth_subject, mfa_enabled,
        mfa_secret_encrypted, mfa_recovery_hashes_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        user.id,
        user.email,
        user.displayName,
        user.role,
        user.passwordHash ?? null,
        user.authProvider,
        user.authSubject ?? null,
        user.mfaEnabled,
        user.mfaSecretEncrypted ?? null,
        user.mfaRecoveryHashesJson ?? null,
        user.createdAt,
        user.updatedAt,
      ],
    );
  }

  async upsertUser(user: User): Promise<void> {
    await this.driver.execute(
      `INSERT INTO users (
        id, email, display_name, role, password_hash,
        auth_provider, auth_subject, mfa_enabled,
        mfa_secret_encrypted, mfa_recovery_hashes_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        email = excluded.email,
        display_name = excluded.display_name,
        role = excluded.role,
        password_hash = excluded.password_hash,
        auth_provider = excluded.auth_provider,
        auth_subject = excluded.auth_subject,
        mfa_enabled = excluded.mfa_enabled,
        mfa_secret_encrypted = excluded.mfa_secret_encrypted,
        mfa_recovery_hashes_json = excluded.mfa_recovery_hashes_json,
        updated_at = excluded.updated_at`,
      [
        user.id,
        user.email,
        user.displayName,
        user.role,
        user.passwordHash ?? null,
        user.authProvider,
        user.authSubject ?? null,
        user.mfaEnabled,
        user.mfaSecretEncrypted ?? null,
        user.mfaRecoveryHashesJson ?? null,
        user.createdAt,
        user.updatedAt,
      ],
    );
  }

  async getUserById(id: string): Promise<User | null> {
    const rows = await this.driver.query(`SELECT * FROM users WHERE id = ? LIMIT 1`, [id]);
    return rows[0] ? mapUserRow(rows[0]) : null;
  }

  async getUserByEmail(email: string): Promise<User | null> {
    const rows = await this.driver.query(`SELECT * FROM users WHERE email = ? LIMIT 1`, [email]);
    return rows[0] ? mapUserRow(rows[0]) : null;
  }

  async getUserByProviderSubject(authProvider: string, authSubject: string): Promise<User | null> {
    const rows = await this.driver.query(
      `SELECT * FROM users WHERE auth_provider = ? AND auth_subject = ? LIMIT 1`,
      [authProvider, authSubject],
    );
    return rows[0] ? mapUserRow(rows[0]) : null;
  }

  async updateUserMfa(
    userId: string,
    mfa: {
      mfaEnabled: boolean;
      mfaSecretEncrypted: string | null;
      mfaRecoveryHashesJson: string | null;
      updatedAt?: number;
    },
  ): Promise<void> {
    await this.driver.execute(
      `UPDATE users
       SET mfa_enabled = ?,
           mfa_secret_encrypted = ?,
           mfa_recovery_hashes_json = ?,
           updated_at = ?
       WHERE id = ?`,
      [
        mfa.mfaEnabled,
        mfa.mfaSecretEncrypted,
        mfa.mfaRecoveryHashesJson,
        mfa.updatedAt ?? Date.now(),
        userId,
      ],
    );
  }

  async setPendingMfa(
    userId: string,
    pending: { secretEncrypted: string; recoveryHashesJson: string },
    now: number = Date.now(),
  ): Promise<void> {
    await this.driver.execute(
      `UPDATE users
       SET mfa_pending_secret_encrypted = ?, mfa_pending_recovery_hashes_json = ?, updated_at = ?
       WHERE id = ?`,
      [pending.secretEncrypted, pending.recoveryHashesJson, now, userId],
    );
  }

  async confirmPendingMfa(
    userId: string,
    secretEncrypted: string,
    options: { signOutOthers: boolean; now?: number },
  ): Promise<boolean> {
    const now = options.now ?? Date.now();
    // Sessions carry their issue time in whole seconds
    const invalidBefore = options.signOutOthers ? Math.floor(now / 1000) * 1000 : null;
    const res = await this.driver.execute(
      `UPDATE users
       SET mfa_enabled = 1,
           mfa_secret_encrypted = mfa_pending_secret_encrypted,
           mfa_recovery_hashes_json = mfa_pending_recovery_hashes_json,
           mfa_pending_secret_encrypted = NULL,
           mfa_pending_recovery_hashes_json = NULL,
           session_invalid_before = COALESCE(?, session_invalid_before),
           updated_at = ?
       WHERE id = ? AND mfa_pending_secret_encrypted = ?`,
      [invalidBefore, now, userId, secretEncrypted],
    );
    return res.changes > 0;
  }

  async listUsers(): Promise<User[]> {
    const rows = await this.driver.query(`SELECT * FROM users ORDER BY created_at ASC`);
    return rows.map(mapUserRow);
  }

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  async getSetting(key: string): Promise<AppSetting | null> {
    const rows = await this.driver.query(`SELECT * FROM settings WHERE key = ? LIMIT 1`, [key]);
    if (!rows[0]) return null;
    return {
      key: String(rows[0].key),
      valueJson: String(rows[0].value_json),
      updatedAt: Number(rows[0].updated_at),
    };
  }

  async setSetting(key: string, valueJson: string, updatedAt: number = Date.now()): Promise<void> {
    await this.driver.execute(
      `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at = excluded.updated_at`,
      [key, valueJson, updatedAt],
    );
  }

  async deleteSetting(key: string): Promise<void> {
    await this.driver.execute(`DELETE FROM settings WHERE key = ?`, [key]);
  }

  // -------------------------------------------------------------------------
  // Provider Credentials
  // -------------------------------------------------------------------------

  async upsertProviderCredential(cred: ProviderCredential): Promise<void> {
    await this.driver.execute(
      `INSERT INTO provider_credentials (
        id, provider_id, label, encrypted_data, region, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        provider_id = excluded.provider_id,
        label = excluded.label,
        encrypted_data = excluded.encrypted_data,
        region = excluded.region,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at`,
      [
        cred.id,
        cred.providerId,
        cred.label,
        cred.encryptedData,
        cred.region ?? null,
        cred.expiresAt ?? null,
        cred.createdAt,
        cred.updatedAt,
      ],
    );
  }

  async getProviderCredential(id: string): Promise<ProviderCredential | null> {
    const rows = await this.driver.query(
      `SELECT * FROM provider_credentials WHERE id = ? LIMIT 1`,
      [id],
    );
    return rows[0] ? mapCredentialRow(rows[0]) : null;
  }

  async listProviderCredentials(providerId?: string): Promise<ProviderCredential[]> {
    const rows =
      providerId !== undefined
        ? await this.driver.query(
            `SELECT * FROM provider_credentials WHERE provider_id = ? ORDER BY created_at ASC`,
            [providerId],
          )
        : await this.driver.query(`SELECT * FROM provider_credentials ORDER BY created_at ASC`);
    return rows.map(mapCredentialRow);
  }

  async deleteProviderCredential(id: string): Promise<void> {
    await this.driver.execute(`DELETE FROM provider_credentials WHERE id = ?`, [id]);
  }

  // -------------------------------------------------------------------------
  // Geofences
  // -------------------------------------------------------------------------

  async upsertGeofence(g: Geofence): Promise<void> {
    await this.driver.execute(
      `INSERT INTO geofences (id, name, latitude, longitude, radius_m, tariff_id, ai_name, hidden_from_ai, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         latitude = excluded.latitude,
         longitude = excluded.longitude,
         radius_m = excluded.radius_m,
         tariff_id = excluded.tariff_id,
         ai_name = excluded.ai_name,
         hidden_from_ai = excluded.hidden_from_ai,
         updated_at = excluded.updated_at`,
      [
        g.id,
        g.name,
        g.latitude,
        g.longitude,
        g.radiusM,
        g.tariffId ?? null,
        g.aiName ?? null,
        g.hiddenFromAi ? 1 : 0,
        g.createdAt,
        g.updatedAt,
      ],
    );
  }

  async listGeofences(): Promise<Geofence[]> {
    const rows = await this.driver.query(`SELECT * FROM geofences ORDER BY name ASC`);
    return rows.map(mapGeofenceRow);
  }

  async deleteGeofence(id: string): Promise<void> {
    await this.driver.execute(`DELETE FROM geofences WHERE id = ?`, [id]);
  }

  // -------------------------------------------------------------------------
  // Tariffs
  // -------------------------------------------------------------------------

  async upsertTariff(t: Tariff): Promise<void> {
    await this.driver.execute(
      `INSERT INTO tariffs (
        id, name, currency, cost_per_kwh, idle_fee_per_min,
        geofence_id, is_default, tou_schedule_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         currency = excluded.currency,
         cost_per_kwh = excluded.cost_per_kwh,
         idle_fee_per_min = excluded.idle_fee_per_min,
         geofence_id = excluded.geofence_id,
         is_default = excluded.is_default,
         tou_schedule_json = excluded.tou_schedule_json,
         updated_at = excluded.updated_at`,
      [
        t.id,
        t.name,
        t.currency,
        t.costPerKwh,
        t.idleFeePerMin ?? null,
        t.geofenceId ?? null,
        Boolean(t.isDefault),
        t.touSchedule ? JSON.stringify(t.touSchedule) : null,
        t.createdAt,
        t.updatedAt,
      ],
    );
  }

  async listTariffs(): Promise<Tariff[]> {
    const rows = await this.driver.query(`SELECT * FROM tariffs ORDER BY name ASC`);
    return rows.map(mapTariffRow);
  }

  async deleteTariff(id: string): Promise<void> {
    await this.driver.execute(`DELETE FROM tariffs WHERE id = ?`, [id]);
  }

  // -------------------------------------------------------------------------
  // Auto-Tag Rules
  // -------------------------------------------------------------------------

  async listAutoTagRules(): Promise<AutoTagRule[]> {
    const rows = await this.driver.query(
      `SELECT * FROM auto_tag_rules ORDER BY priority DESC, created_at ASC`,
    );
    return rows.map(mapAutoTagRuleRow);
  }

  async upsertAutoTagRule(r: AutoTagRule): Promise<void> {
    await this.driver.execute(
      `INSERT INTO auto_tag_rules (
        id, name, tag, start_geofence_id, end_geofence_id,
        days_of_week_json, start_hour, end_hour, priority, enabled,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        tag = excluded.tag,
        start_geofence_id = excluded.start_geofence_id,
        end_geofence_id = excluded.end_geofence_id,
        days_of_week_json = excluded.days_of_week_json,
        start_hour = excluded.start_hour,
        end_hour = excluded.end_hour,
        priority = excluded.priority,
        enabled = excluded.enabled,
        updated_at = excluded.updated_at`,
      [
        r.id,
        r.name,
        r.tag,
        r.startGeofenceId ?? null,
        r.endGeofenceId ?? null,
        r.daysOfWeek ? JSON.stringify(r.daysOfWeek) : null,
        r.startHour ?? null,
        r.endHour ?? null,
        r.priority,
        r.enabled,
        r.createdAt,
        r.updatedAt,
      ],
    );
  }

  async deleteAutoTagRule(id: string): Promise<void> {
    await this.driver.execute(`DELETE FROM auto_tag_rules WHERE id = ?`, [id]);
  }

  // -------------------------------------------------------------------------
  // Maintenance Records & Reminders
  // -------------------------------------------------------------------------

  async listMaintenanceRecords(vehicleId: string): Promise<MaintenanceRecord[]> {
    const rows = await this.driver.query(
      `SELECT * FROM maintenance_records WHERE vehicle_id = ? ORDER BY performed_at DESC`,
      [vehicleId],
    );
    return rows.map(mapMaintenanceRecordRow);
  }

  async upsertMaintenanceRecord(r: MaintenanceRecord): Promise<void> {
    await this.driver.execute(
      `INSERT INTO maintenance_records (
        id, vehicle_id, category, title, performed_at, odometer_km,
        cost, currency, notes, invoice_number, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        category = excluded.category,
        title = excluded.title,
        performed_at = excluded.performed_at,
        odometer_km = excluded.odometer_km,
        cost = excluded.cost,
        currency = excluded.currency,
        notes = excluded.notes,
        invoice_number = excluded.invoice_number,
        updated_at = excluded.updated_at`,
      [
        r.id,
        r.vehicleId,
        r.category,
        r.title,
        r.performedAt,
        r.odometerKm ?? null,
        r.cost,
        r.currency,
        r.notes ?? null,
        r.invoiceNumber ?? null,
        r.createdAt,
        r.updatedAt,
      ],
    );
  }

  async deleteMaintenanceRecord(id: string, vehicleId: string): Promise<boolean> {
    const res = await this.driver.execute(
      `DELETE FROM maintenance_records WHERE id = ? AND vehicle_id = ?`,
      [id, vehicleId],
    );
    return res.changes > 0;
  }

  async listMaintenanceReminders(vehicleId: string): Promise<MaintenanceReminder[]> {
    const rows = await this.driver.query(
      `SELECT * FROM maintenance_reminders WHERE vehicle_id = ? ORDER BY created_at ASC`,
      [vehicleId],
    );
    return rows.map(mapMaintenanceReminderRow);
  }

  async upsertMaintenanceReminder(r: MaintenanceReminder): Promise<void> {
    await this.driver.execute(
      `INSERT INTO maintenance_reminders (
        id, vehicle_id, category, title, interval_km, interval_days,
        last_done_odometer_km, last_done_at, enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        category = excluded.category,
        title = excluded.title,
        interval_km = excluded.interval_km,
        interval_days = excluded.interval_days,
        last_done_odometer_km = excluded.last_done_odometer_km,
        last_done_at = excluded.last_done_at,
        enabled = excluded.enabled,
        updated_at = excluded.updated_at`,
      [
        r.id,
        r.vehicleId,
        r.category,
        r.title,
        r.intervalKm ?? null,
        r.intervalDays ?? null,
        r.lastDoneOdometerKm ?? null,
        r.lastDoneAt ?? null,
        r.enabled,
        r.createdAt,
        r.updatedAt,
      ],
    );
  }

  async deleteMaintenanceReminder(id: string, vehicleId: string): Promise<boolean> {
    const res = await this.driver.execute(
      `DELETE FROM maintenance_reminders WHERE id = ? AND vehicle_id = ?`,
      [id, vehicleId],
    );
    return res.changes > 0;
  }

  // -------------------------------------------------------------------------
  // Expiring Share Links
  // -------------------------------------------------------------------------

  async insertShareLink(link: ShareLink): Promise<void> {
    await this.driver.execute(
      `INSERT INTO share_links (
        id, vehicle_id, created_by_user_id, label, token_prefix, token_hash,
        fuzz_home_radius_m, expires_at, revoked_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        link.id,
        link.vehicleId,
        link.createdByUserId,
        link.label,
        link.tokenPrefix,
        link.tokenHash,
        link.fuzzHomeRadiusM,
        link.expiresAt,
        link.revokedAt ?? null,
        link.createdAt,
      ],
    );
  }

  async listShareLinks(vehicleId: string): Promise<ShareLink[]> {
    const rows = await this.driver.query(
      `SELECT * FROM share_links WHERE vehicle_id = ? ORDER BY created_at DESC`,
      [vehicleId],
    );
    return rows.map(mapShareLinkRow);
  }

  async getShareLinkByHash(tokenHash: string): Promise<ShareLink | null> {
    const rows = await this.driver.query(
      `SELECT * FROM share_links WHERE token_hash = ? LIMIT 1`,
      [tokenHash],
    );
    return rows[0] ? mapShareLinkRow(rows[0]) : null;
  }

  async revokeShareLink(
    id: string,
    revokedAt: number = Date.now(),
    vehicleId?: string,
  ): Promise<boolean> {
    const res =
      vehicleId !== undefined
        ? await this.driver.execute(
            `UPDATE share_links SET revoked_at = ? WHERE id = ? AND vehicle_id = ? AND revoked_at IS NULL`,
            [revokedAt, id, vehicleId],
          )
        : await this.driver.execute(
            `UPDATE share_links SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`,
            [revokedAt, id],
          );
    return res.changes > 0;
  }
}
