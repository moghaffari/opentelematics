-- 0001_initial.sql — Initial OpenTelematics D1/SQLite schema

CREATE TABLE IF NOT EXISTS vehicles (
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
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_vehicles_provider_external
  ON vehicles (provider_id, external_id);

CREATE TABLE IF NOT EXISTS snapshots (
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
);

CREATE INDEX IF NOT EXISTS idx_snapshots_vehicle_ts
  ON snapshots (vehicle_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS positions (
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
);

CREATE INDEX IF NOT EXISTS idx_positions_vehicle_ts
  ON positions (vehicle_id, timestamp ASC);

CREATE INDEX IF NOT EXISTS idx_positions_drive
  ON positions (drive_id, timestamp ASC);

CREATE TABLE IF NOT EXISTS drives (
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
);

CREATE INDEX IF NOT EXISTS idx_drives_vehicle_started
  ON drives (vehicle_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_drives_vehicle_status
  ON drives (vehicle_id, status);

CREATE TABLE IF NOT EXISTS charge_sessions (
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
);

CREATE INDEX IF NOT EXISTS idx_charges_vehicle_started
  ON charge_sessions (vehicle_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_charges_vehicle_status
  ON charge_sessions (vehicle_id, status);

CREATE TABLE IF NOT EXISTS parking_sessions (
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
);

CREATE INDEX IF NOT EXISTS idx_parking_vehicle_started
  ON parking_sessions (vehicle_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_parking_vehicle_status
  ON parking_sessions (vehicle_id, status);

CREATE TABLE IF NOT EXISTS command_audit (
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
);

CREATE INDEX IF NOT EXISTS idx_command_audit_vehicle_created
  ON command_audit (vehicle_id, created_at DESC);

CREATE TABLE IF NOT EXISTS api_usage (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  vehicle_id TEXT,
  call_type TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  timestamp INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_usage_provider_ts
  ON api_usage (provider_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS users (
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
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email
  ON users (email);

CREATE INDEX IF NOT EXISTS idx_users_provider_subject
  ON users (auth_provider, auth_subject);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_credentials (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  label TEXT NOT NULL,
  encrypted_data TEXT NOT NULL,
  region TEXT,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_provider_credentials_provider
  ON provider_credentials (provider_id);

CREATE TABLE IF NOT EXISTS tariffs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  cost_per_kwh REAL NOT NULL,
  idle_fee_per_min REAL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS geofences (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  radius_m REAL NOT NULL,
  tariff_id TEXT REFERENCES tariffs(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
