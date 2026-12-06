CREATE TABLE mail_candidates (
  message_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('pending','processing','ready','failed','ignored')),
  subject TEXT NOT NULL DEFAULT '',
  received_at INTEGER,
  attempted_at INTEGER,
  fields TEXT NOT NULL DEFAULT '{}',
  issues TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX mail_candidates_status ON mail_candidates(status, attempted_at);
ALTER TABLE jobs ADD COLUMN planned_end_time TEXT;
ALTER TABLE jobs ADD COLUMN engineer TEXT;
ALTER TABLE jobs ADD COLUMN instructions TEXT;
ALTER TABLE jobs ADD COLUMN job_address TEXT;
