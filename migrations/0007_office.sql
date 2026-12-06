ALTER TABLE members ADD COLUMN role_worker INTEGER NOT NULL DEFAULT 1 CHECK (role_worker IN (0,1));
ALTER TABLE members ADD COLUMN role_office INTEGER NOT NULL DEFAULT 0 CHECK (role_office IN (0,1));
ALTER TABLE members ADD COLUMN role_admin INTEGER NOT NULL DEFAULT 0 CHECK (role_admin IN (0,1));

CREATE TABLE office_pairs (
  challenge TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0 CHECK (used IN (0,1))
);
CREATE INDEX office_pairs_expiry ON office_pairs(expires_at);

CREATE TABLE office_demo_assignments (
  scene_id TEXT NOT NULL,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (scene_id,member_id)
);

CREATE TABLE office_pdf_files (
  message_id TEXT NOT NULL,
  attachment_id TEXT NOT NULL,
  drive_id TEXT NOT NULL,
  PRIMARY KEY (message_id,attachment_id)
);

CREATE TABLE office_import_lock (
  message_id TEXT PRIMARY KEY,
  holder TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
