-- WP-20: Time-of-Use tariffs and automatic drive tagging rules
ALTER TABLE tariffs ADD COLUMN tou_schedule_json TEXT;

CREATE TABLE IF NOT EXISTS auto_tag_rules (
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
);

CREATE INDEX IF NOT EXISTS idx_auto_tag_rules_priority
  ON auto_tag_rules (priority DESC);
