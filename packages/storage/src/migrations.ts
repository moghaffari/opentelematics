import type { SqlDriver } from './driver.js';

export interface Migration {
  id: string;
  statements: readonly string[];
}

export const MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_initial_schema',
    statements: [
      `CREATE TABLE IF NOT EXISTS vehicles (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        external_id TEXT NOT NULL,
        vin TEXT,
        display_name TEXT NOT NULL,
        make TEXT NOT NULL,
        model TEXT,
        year INTEGER,
        trim TEXT,
        color TEXT,
        capabilities_json TEXT NOT NULL,
        online_state TEXT NOT NULL,
        state TEXT NOT NULL,
        odometer_km REAL,
        nominal_battery_capacity_kwh REAL,
        last_seen_at INTEGER,
        polling_profile TEXT NOT NULL DEFAULT 'frugal',
        polling_enabled INTEGER NOT NULL DEFAULT 1,
        extensions_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_vehicles_provider_external
        ON vehicles (provider_id, external_id)`,

      `CREATE TABLE IF NOT EXISTS snapshots (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        timestamp INTEGER NOT NULL,
        source TEXT NOT NULL,
        online_state TEXT NOT NULL,
        soc REAL,
        range_km REAL,
        odometer_km REAL,
        speed_kmh REAL,
        power_kw REAL,
        charging_state TEXT,
        latitude REAL,
        longitude REAL,
        payload_json TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_snapshots_vehicle_ts
        ON snapshots (vehicle_id, timestamp DESC)`,

      `CREATE TABLE IF NOT EXISTS positions (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        drive_id TEXT,
        timestamp INTEGER NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        heading REAL,
        speed_kmh REAL,
        power_kw REAL,
        elevation_m REAL,
        soc REAL,
        odometer_km REAL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_positions_vehicle_ts
        ON positions (vehicle_id, timestamp ASC)`,
      `CREATE INDEX IF NOT EXISTS idx_positions_drive
        ON positions (drive_id, timestamp ASC)`,

      `CREATE TABLE IF NOT EXISTS drives (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        status TEXT NOT NULL,
        start_latitude REAL,
        start_longitude REAL,
        start_address TEXT,
        end_latitude REAL,
        end_longitude REAL,
        end_address TEXT,
        start_odometer_km REAL,
        end_odometer_km REAL,
        distance_km REAL NOT NULL DEFAULT 0,
        duration_sec INTEGER NOT NULL DEFAULT 0,
        start_soc REAL,
        end_soc REAL,
        energy_used_kwh REAL,
        efficiency_wh_per_km REAL,
        max_speed_kmh REAL,
        avg_speed_kmh REAL,
        outside_temp_avg_c REAL,
        tag TEXT NOT NULL DEFAULT 'untagged',
        notes TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_drives_vehicle_started
        ON drives (vehicle_id, started_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_drives_vehicle_status
        ON drives (vehicle_id, status)`,

      `CREATE TABLE IF NOT EXISTS charge_sessions (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        status TEXT NOT NULL,
        latitude REAL,
        longitude REAL,
        address TEXT,
        geofence_id TEXT,
        start_soc REAL,
        end_soc REAL,
        energy_added_kwh REAL NOT NULL DEFAULT 0,
        energy_used_kwh REAL,
        max_power_kw REAL NOT NULL DEFAULT 0,
        avg_power_kw REAL,
        charger_type TEXT NOT NULL DEFAULT 'unknown',
        duration_sec INTEGER NOT NULL DEFAULT 0,
        cost REAL,
        currency TEXT,
        tariff_name TEXT,
        tag TEXT NOT NULL DEFAULT 'untagged',
        notes TEXT,
        invoice_number TEXT,
        receipt_filename TEXT,
        receipt_mime_type TEXT,
        receipt_data TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_charges_vehicle_started
        ON charge_sessions (vehicle_id, started_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_charges_vehicle_status
        ON charge_sessions (vehicle_id, status)`,

      `CREATE TABLE IF NOT EXISTS parking_sessions (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        status TEXT NOT NULL,
        latitude REAL,
        longitude REAL,
        address TEXT,
        geofence_id TEXT,
        start_soc REAL,
        end_soc REAL,
        soc_lost REAL,
        duration_sec INTEGER NOT NULL DEFAULT 0,
        sentry_active INTEGER NOT NULL DEFAULT 0,
        asleep_duration_sec INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_parking_vehicle_started
        ON parking_sessions (vehicle_id, started_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_parking_vehicle_status
        ON parking_sessions (vehicle_id, status)`,

      `CREATE TABLE IF NOT EXISTS command_audit (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        user_id TEXT,
        command_type TEXT NOT NULL,
        payload_json TEXT,
        ok INTEGER NOT NULL,
        message TEXT,
        error_code TEXT,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_command_audit_vehicle_created
        ON command_audit (vehicle_id, created_at DESC)`,

      `CREATE TABLE IF NOT EXISTS api_usage (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        vehicle_id TEXT,
        call_type TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 1,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        timestamp INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_api_usage_provider_ts
        ON api_usage (provider_id, timestamp DESC)`,

      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'owner',
        password_hash TEXT,
        auth_provider TEXT NOT NULL DEFAULT 'local',
        auth_subject TEXT,
        mfa_enabled INTEGER NOT NULL DEFAULT 0,
        mfa_secret_encrypted TEXT,
        mfa_recovery_hashes_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email
        ON users (email)`,
      `CREATE INDEX IF NOT EXISTS idx_users_provider_subject
        ON users (auth_provider, auth_subject)`,

      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`,

      `CREATE TABLE IF NOT EXISTS provider_credentials (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        label TEXT NOT NULL,
        encrypted_data TEXT NOT NULL,
        region TEXT,
        expires_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_provider_credentials_provider
        ON provider_credentials (provider_id)`,

      `CREATE TABLE IF NOT EXISTS tariffs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        cost_per_kwh REAL NOT NULL,
        idle_fee_per_min REAL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,

      `CREATE TABLE IF NOT EXISTS geofences (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        radius_m REAL NOT NULL,
        tariff_id TEXT REFERENCES tariffs(id) ON DELETE SET NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    ],
  },
  {
    id: '0002_v1_alerts_audit_tariffs',
    statements: [
      `CREATE TABLE IF NOT EXISTS alerts (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT,
        type TEXT NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        acknowledged INTEGER NOT NULL DEFAULT 0,
        acknowledged_at INTEGER,
        metadata_json TEXT,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_alerts_vehicle_created
        ON alerts (vehicle_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_alerts_ack
        ON alerts (acknowledged, created_at DESC)`,

      `CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        user_email TEXT,
        action TEXT NOT NULL,
        resource TEXT NOT NULL,
        detail TEXT,
        ip TEXT,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_audit_logs_created
        ON audit_logs (created_at DESC)`,

      `ALTER TABLE tariffs ADD COLUMN geofence_id TEXT`,
      `ALTER TABLE tariffs ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    id: '0003_v1_api_tokens',
    statements: [
      `CREATE TABLE IF NOT EXISTS api_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        token_prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        scopes_json TEXT NOT NULL,
        last_used_at INTEGER,
        expires_at INTEGER,
        created_at INTEGER NOT NULL,
        revoked_at INTEGER
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_api_tokens_hash
        ON api_tokens (token_hash)`,
      `CREATE INDEX IF NOT EXISTS idx_api_tokens_user
        ON api_tokens (user_id, created_at DESC)`,
    ],
  },
  {
    id: '0004_v1_security_hardening',
    statements: [
      `ALTER TABLE users ADD COLUMN mfa_last_totp_step INTEGER`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_single_owner
        ON users (role) WHERE role = 'owner'`,
      `CREATE TABLE IF NOT EXISTS revoked_tokens (
        jti TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL,
        revoked_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires
        ON revoked_tokens (expires_at)`,
      `CREATE TABLE IF NOT EXISTS rate_limits (
        bucket_key TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        reset_at INTEGER NOT NULL
      )`,
    ],
  },
  {
    id: '0005_v2_autotag_tou',
    statements: [
      `ALTER TABLE tariffs ADD COLUMN tou_schedule_json TEXT`,
      `CREATE TABLE IF NOT EXISTS auto_tag_rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        tag TEXT NOT NULL,
        start_geofence_id TEXT,
        end_geofence_id TEXT,
        days_of_week_json TEXT,
        start_hour INTEGER,
        end_hour INTEGER,
        priority INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_auto_tag_rules_priority
        ON auto_tag_rules (priority DESC)`,
    ],
  },
  {
    id: '0006_v2_features',
    statements: [
      `ALTER TABLE charge_sessions ADD COLUMN solar_share_pct REAL`,
      `CREATE TABLE IF NOT EXISTS maintenance_records (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        performed_at INTEGER NOT NULL,
        odometer_km REAL,
        cost REAL NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'EUR',
        notes TEXT,
        invoice_number TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_maintenance_records_vehicle
        ON maintenance_records (vehicle_id, performed_at DESC)`,
      `CREATE TABLE IF NOT EXISTS maintenance_reminders (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        interval_km REAL,
        interval_days INTEGER,
        last_done_odometer_km REAL,
        last_done_at INTEGER,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_maintenance_reminders_vehicle
        ON maintenance_reminders (vehicle_id)`,
      `CREATE TABLE IF NOT EXISTS share_links (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        created_by_user_id TEXT NOT NULL,
        label TEXT NOT NULL,
        token_prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        fuzz_home_radius_m REAL NOT NULL DEFAULT 500,
        expires_at INTEGER NOT NULL,
        revoked_at INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_share_links_hash
        ON share_links (token_hash)`,
      `CREATE INDEX IF NOT EXISTS idx_share_links_vehicle
        ON share_links (vehicle_id, created_at DESC)`,
    ],
  },
  {
    id: '0007_mcp_tokens',
    statements: [`ALTER TABLE api_tokens ADD COLUMN kind TEXT NOT NULL DEFAULT 'api'`],
  },
  {
    id: '0008_geofence_ai',
    statements: [
      `ALTER TABLE geofences ADD COLUMN ai_name TEXT`,
      `ALTER TABLE geofences ADD COLUMN hidden_from_ai INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    id: '0009_drive_reconstructed',
    statements: [
      `ALTER TABLE drives ADD COLUMN reconstructed INTEGER NOT NULL DEFAULT 0`,
      // Drives rebuilt before this flag existed carry a fixed note, perhaps with more text added.
      `UPDATE drives SET reconstructed = 1 WHERE notes LIKE 'Reconstructed from odometer readings:%'`,
    ],
  },
  {
    id: '0010_mfa_replacement',
    statements: [
      `ALTER TABLE users ADD COLUMN mfa_pending_secret_encrypted TEXT`,
      `ALTER TABLE users ADD COLUMN mfa_pending_recovery_hashes_json TEXT`,
      `ALTER TABLE users ADD COLUMN session_invalid_before INTEGER`,
    ],
  },
  {
    id: '0011_charge_reconstructed',
    statements: [
      `ALTER TABLE charge_sessions ADD COLUMN reconstructed INTEGER NOT NULL DEFAULT 0`,
      // Charges rebuilt before this flag existed carry a fixed note, perhaps with more text added.
      `UPDATE charge_sessions SET reconstructed = 1 WHERE notes LIKE 'Reconstructed from battery readings:%'`,
    ],
  },
  {
    id: '0012_passkeys',
    statements: [
      `CREATE TABLE IF NOT EXISTS passkeys (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        credential_id TEXT NOT NULL,
        public_key TEXT NOT NULL,
        counter INTEGER NOT NULL DEFAULT 0,
        transports_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        last_used_at INTEGER
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_passkeys_credential ON passkeys (credential_id)`,
      `CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys (user_id, created_at)`,
      `CREATE TABLE IF NOT EXISTS passkey_challenges (
        challenge TEXT PRIMARY KEY,
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_passkey_challenges_expires ON passkey_challenges (expires_at)`,
    ],
  },
];

/**
 * Runs all pending idempotent SQLite migrations against any `SqlDriver`
 * (D1, Durable Object SQLite, or Node `node:sqlite`).
 */
export async function runMigrations(driver: SqlDriver): Promise<string[]> {
  await driver.execute(
    `CREATE TABLE IF NOT EXISTS _migrations (
      id TEXT PRIMARY KEY,
      applied_at INTEGER NOT NULL
    )`,
  );

  const appliedRows = await driver.query<{ id: string }>(`SELECT id FROM _migrations`);
  const appliedIds = new Set(appliedRows.map((row) => row.id));
  const newlyApplied: string[] = [];

  for (const migration of MIGRATIONS) {
    if (appliedIds.has(migration.id)) continue;

    for (const sql of migration.statements) {
      try {
        await driver.execute(sql);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const isAddColumn = /^\s*ALTER\s+TABLE\s+.+\s+ADD\s+COLUMN\s+/i.test(sql);
        if (isAddColumn && /duplicate column name/i.test(msg)) {
          // Column already exists (e.g. pre-applied via `wrangler d1 migrations apply`)
          continue;
        }
        throw err;
      }
    }

    await driver.execute(
      `INSERT OR IGNORE INTO _migrations (id, applied_at) VALUES (?, ?)`,
      [migration.id, Date.now()],
    );
    newlyApplied.push(migration.id);
  }

  return newlyApplied;
}
