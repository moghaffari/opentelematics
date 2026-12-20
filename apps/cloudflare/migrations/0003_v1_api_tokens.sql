-- 0003_v1_api_tokens.sql — Read-only Personal Access Tokens (PATs)

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  scopes_json TEXT NOT NULL,
  last_used_at INTEGER,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_api_tokens_hash
  ON api_tokens (token_hash);

CREATE INDEX IF NOT EXISTS idx_api_tokens_user
  ON api_tokens (user_id, created_at DESC);
