-- 0002_v1_alerts_audit_tariffs.sql — Alerts, persistent audit logs, and geofence-linked tariffs

CREATE TABLE IF NOT EXISTS alerts (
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
);

CREATE INDEX IF NOT EXISTS idx_alerts_vehicle_created
  ON alerts (vehicle_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_alerts_ack
  ON alerts (acknowledged, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  user_email TEXT,
  action TEXT NOT NULL,
  resource TEXT NOT NULL,
  detail TEXT,
  ip TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created
  ON audit_logs (created_at DESC);

ALTER TABLE tariffs ADD COLUMN geofence_id TEXT;
ALTER TABLE tariffs ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0;
