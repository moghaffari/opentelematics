-- A new MFA device waits here until its first code confirms it; the old one works until then.
ALTER TABLE users ADD COLUMN mfa_pending_secret_encrypted TEXT;
ALTER TABLE users ADD COLUMN mfa_pending_recovery_hashes_json TEXT;
-- Sessions issued before this time (ms) are signed out.
ALTER TABLE users ADD COLUMN session_invalid_before INTEGER;
