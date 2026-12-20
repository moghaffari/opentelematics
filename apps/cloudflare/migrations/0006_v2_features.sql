-- WP-21..WP-24: Maintenance logs/reminders, expiring share links, solar charging share
ALTER TABLE charge_sessions ADD COLUMN solar_share_pct REAL;

CREATE TABLE IF NOT EXISTS maintenance_records (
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
);

CREATE INDEX IF NOT EXISTS idx_maintenance_records_vehicle
  ON maintenance_records (vehicle_id, performed_at DESC);

CREATE TABLE IF NOT EXISTS maintenance_reminders (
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
);

CREATE INDEX IF NOT EXISTS idx_maintenance_reminders_vehicle
  ON maintenance_reminders (vehicle_id);

CREATE TABLE IF NOT EXISTS share_links (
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
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_share_links_hash
  ON share_links (token_hash);

CREATE INDEX IF NOT EXISTS idx_share_links_vehicle
  ON share_links (vehicle_id, created_at DESC);
