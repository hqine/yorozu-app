CREATE TABLE question_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
);
ALTER TABLE questions ADD COLUMN category_id TEXT REFERENCES question_categories(id);
ALTER TABLE questions ADD COLUMN awaiting_answer INTEGER NOT NULL DEFAULT 0 CHECK (awaiting_answer IN (0,1));
ALTER TABLE sites ADD COLUMN cautions TEXT;
ALTER TABLE smoking_spots ADD COLUMN fee TEXT CHECK (fee IN ('free','paid'));
ALTER TABLE smoking_spots ADD COLUMN setting TEXT CHECK (setting IN ('indoor','outdoor'));
ALTER TABLE smoking_spots ADD COLUMN cigarette INTEGER CHECK (cigarette IN (0,1));
ALTER TABLE smoking_spots ADD COLUMN heated INTEGER CHECK (heated IN (0,1));
ALTER TABLE smoking_spots ADD COLUMN prefecture TEXT CHECK (prefecture IN ('東京都','神奈川県','埼玉県','千葉県','茨城県','栃木県','群馬県'));
ALTER TABLE smoking_spots ADD COLUMN fallback INTEGER NOT NULL DEFAULT 0 CHECK (fallback IN (0,1));
ALTER TABLE restrooms ADD COLUMN fee TEXT CHECK (fee IN ('free','paid'));
ALTER TABLE restrooms ADD COLUMN access_notes TEXT;
ALTER TABLE restrooms ADD COLUMN cleanliness TEXT;
ALTER TABLE completion_reports ADD COLUMN body TEXT;
ALTER TABLE completion_reports ADD COLUMN delivery_state TEXT NOT NULL DEFAULT 'draft' CHECK (delivery_state IN ('draft','sending','sent','uncertain'));
CREATE TABLE stations (id TEXT PRIMARY KEY, name TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL);
CREATE TABLE admin_unlocks (
  token_hash TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE
);
