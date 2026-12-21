-- Drives rebuilt from two odometer readings: their times are a window, the real duration is unknown.
ALTER TABLE drives ADD COLUMN reconstructed INTEGER NOT NULL DEFAULT 0;
-- Drives rebuilt before this flag existed carry a fixed note, perhaps with more text added.
UPDATE drives SET reconstructed = 1 WHERE notes LIKE 'Reconstructed from odometer readings:%';
