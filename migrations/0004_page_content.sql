-- Page content edited in the dashboard: the About page activity cards and the Department page programs and
-- laboratories. Same bookkeeping columns as the other content tables (see 0001_init.sql). The single page
-- texts (hero, about intro, patron, department summary, address, ...) are rows in `settings`.
-- The starting rows are not inserted here: scripts/lib/page-seed.mjs adds them once, only into empty tables.

CREATE TABLE IF NOT EXISTS activities (
  id          TEXT PRIMARY KEY CHECK (length(id) = 32),
  title       TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT NOT NULL DEFAULT '',
  icon        TEXT NOT NULL DEFAULT 'sparkles',
  image       TEXT NOT NULL DEFAULT '',
  visible     INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  sort_order  INTEGER,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  updated_by  TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS activities_visible_order ON activities (visible, sort_order);

CREATE TABLE IF NOT EXISTS programs (
  id          TEXT PRIMARY KEY CHECK (length(id) = 32),
  name        TEXT NOT NULL CHECK (length(trim(name)) > 0),
  degree      TEXT NOT NULL DEFAULT '',
  duration    TEXT NOT NULL DEFAULT '',
  intake      TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  visible     INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  sort_order  INTEGER,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  updated_by  TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS programs_visible_order ON programs (visible, sort_order);

CREATE TABLE IF NOT EXISTS labs (
  id          TEXT PRIMARY KEY CHECK (length(id) = 32),
  name        TEXT NOT NULL CHECK (length(trim(name)) > 0),
  description TEXT NOT NULL DEFAULT '',
  image       TEXT NOT NULL DEFAULT '',
  visible     INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  sort_order  INTEGER,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  updated_by  TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS labs_visible_order ON labs (visible, sort_order);
