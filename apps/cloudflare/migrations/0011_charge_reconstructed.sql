-- Charges rebuilt from two battery readings: their times are a window, the real duration is unknown.
ALTER TABLE charge_sessions ADD COLUMN reconstructed INTEGER NOT NULL DEFAULT 0;
-- Charges rebuilt before this flag existed carry a fixed note, perhaps with more text added.
UPDATE charge_sessions SET reconstructed = 1 WHERE notes LIKE 'Reconstructed from battery readings:%';
