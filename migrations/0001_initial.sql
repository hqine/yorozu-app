CREATE TABLE members (
  id TEXT PRIMARY KEY,
  line_user_id TEXT UNIQUE,
  name TEXT NOT NULL,
  home_station TEXT,
  seniority INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE sites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  location TEXT,
  nearest_station TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);
CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id),
  work_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  contractor_company TEXT,
  contractor_name TEXT,
  source_message_id TEXT UNIQUE,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);
CREATE INDEX jobs_by_date ON jobs(work_date, start_time);
CREATE TABLE assignments (
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id),
  position INTEGER NOT NULL,
  PRIMARY KEY (job_id, member_id),
  UNIQUE (job_id, position)
);
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);
INSERT INTO categories (name) VALUES
  ('ラーメン'), ('ハンバーガー'), ('定食'), ('カレー'), ('中華'),
  ('和食'), ('洋食'), ('カフェ'), ('その他');
CREATE TABLE restaurants (
  id TEXT PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  member_id TEXT NOT NULL REFERENCES members(id),
  name TEXT NOT NULL,
  address TEXT,
  latitude REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5)
);
CREATE TABLE restaurant_likes (
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id),
  PRIMARY KEY (restaurant_id, member_id)
);
CREATE TRIGGER restaurant_likes_other_members
BEFORE INSERT ON restaurant_likes
WHEN NEW.member_id = (SELECT member_id FROM restaurants WHERE id = NEW.restaurant_id)
BEGIN
  SELECT RAISE(ABORT, 'Restaurant author cannot like their own entry');
END;
CREATE TABLE restaurant_favorites (
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id),
  PRIMARY KEY (restaurant_id, member_id)
);
CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  answer TEXT NOT NULL
);
CREATE TABLE site_notes (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id),
  contractor_name TEXT,
  personality TEXT,
  compatibility TEXT,
  product_known INTEGER CHECK (product_known IN (0, 1)),
  product_notes TEXT
);
CREATE TABLE completion_reports (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  member_id TEXT NOT NULL REFERENCES members(id),
  subject TEXT NOT NULL,
  start_time TEXT NOT NULL,
  lunch_break TEXT,
  countertop_wait INTEGER NOT NULL CHECK (countertop_wait IN (0, 1)),
  end_time TEXT NOT NULL,
  unpacking_assistance INTEGER NOT NULL CHECK (unpacking_assistance IN (0, 1)),
  bathtub_assistance INTEGER NOT NULL CHECK (bathtub_assistance IN (0, 1)),
  notes TEXT NOT NULL DEFAULT '',
  sent_message_id TEXT UNIQUE
);
CREATE TABLE completion_report_members (
  report_id TEXT NOT NULL REFERENCES completion_reports(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id),
  position INTEGER NOT NULL,
  PRIMARY KEY (report_id, member_id),
  UNIQUE (report_id, position)
);
CREATE TABLE smoking_spots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  latitude REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  source_url TEXT NOT NULL,
  certainty TEXT NOT NULL CHECK (certainty IN ('confirmed', 'probable', 'possibly_removed')),
  free_public INTEGER NOT NULL CHECK (free_public IN (0, 1))
);
CREATE TABLE smoking_spot_observations (
  spot_id TEXT NOT NULL REFERENCES smoking_spots(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id),
  found INTEGER NOT NULL CHECK (found IN (0, 1)),
  observed_at TEXT NOT NULL,
  PRIMARY KEY (spot_id, member_id)
);
CREATE TABLE restrooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  latitude REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  kind TEXT NOT NULL CHECK (kind IN ('public', 'park', 'convenience_store')),
  opening_hours TEXT
);
