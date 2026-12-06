ALTER TABLE completion_reports ADD COLUMN countertop_assistance INTEGER NOT NULL DEFAULT 0 CHECK (countertop_assistance IN (0,1));
ALTER TABLE completion_reports ADD COLUMN craftsman_name TEXT;
CREATE TABLE site_note_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
);
ALTER TABLE site_notes ADD COLUMN category_id TEXT REFERENCES site_note_categories(id);
ALTER TABLE site_notes ADD COLUMN content TEXT;
ALTER TABLE restaurants ADD COLUMN google_maps_url TEXT;
ALTER TABLE restaurants ADD COLUMN opening_hours TEXT;
