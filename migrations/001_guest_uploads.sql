CREATE TABLE walima_guest_submissions (
  id UUID PRIMARY KEY,
  name VARCHAR(100) NOT NULL CHECK (length(trim(name)) > 0),
  relation VARCHAR(120) NOT NULL DEFAULT '',
  token_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE walima_media_uploads (
  id UUID PRIMARY KEY,
  guest_id UUID NOT NULL REFERENCES walima_guest_submissions(id),
  object_name TEXT NOT NULL UNIQUE,
  original_name VARCHAR(255) NOT NULL,
  content_type VARCHAR(100) NOT NULL,
  size_bytes BIGINT CHECK (size_bytes >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'uploading'
    CHECK (status IN ('uploading', 'uploaded', 'failed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX walima_uploads_guest_id_idx ON walima_media_uploads(guest_id);
CREATE INDEX walima_uploads_status_idx ON walima_media_uploads(status);
