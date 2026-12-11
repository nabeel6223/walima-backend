CREATE TABLE walima_admin_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  username VARCHAR(100) NOT NULL,
  credential_version CHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX walima_admin_sessions_expiry_idx ON walima_admin_sessions(expires_at);
CREATE INDEX walima_uploads_created_at_idx ON walima_media_uploads(created_at DESC);
