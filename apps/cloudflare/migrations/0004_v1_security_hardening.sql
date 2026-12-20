-- 0004_v1_security_hardening.sql — TOTP anti-replay, single-owner uniqueness, JWT revocation, persistent rate limiting

ALTER TABLE users ADD COLUMN mfa_last_totp_step INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_single_owner
  ON users (role) WHERE role = 'owner';

CREATE TABLE IF NOT EXISTS revoked_tokens (
  jti TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires
  ON revoked_tokens (expires_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
