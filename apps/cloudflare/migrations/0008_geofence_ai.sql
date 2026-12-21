-- MCP: a place name for AI answers, and a switch that hides the place from AI.
ALTER TABLE geofences ADD COLUMN ai_name TEXT;
ALTER TABLE geofences ADD COLUMN hidden_from_ai INTEGER NOT NULL DEFAULT 0;
