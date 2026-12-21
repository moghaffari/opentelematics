-- Drives rebuilt from two odometer readings: their times are a window, the real duration is unknown.
ALTER TABLE drives ADD COLUMN reconstructed INTEGER NOT NULL DEFAULT 0;
-- Drives rebuilt before this flag existed carry a fixed note.
UPDATE drives SET reconstructed = 1 WHERE notes = 'Reconstructed from odometer readings: the drive happened between two checks, so its times are approximate and it has no route.';
