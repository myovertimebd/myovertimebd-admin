PRAGMA foreign_keys = ON;

-- Privacy-preserving aggregate metrics only. Never store names, payroll, OT,
-- personal entries, IP addresses, PINs, or device identifiers here.
CREATE TABLE IF NOT EXISTS analytics_daily (
  date TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('pwa', 'apk', 'play', 'web')),
  event TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (date, channel, event)
);

CREATE TABLE IF NOT EXISTS release_drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL CHECK (channel IN ('pwa', 'apk', 'play')),
  version TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  artifact_key TEXT,
  sha256 TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'owner_approved', 'building', 'preview', 'published', 'failed', 'rolled_back')),
  created_by TEXT NOT NULL,
  approved_by TEXT,
  approved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (channel, version)
);

CREATE TABLE IF NOT EXISTS content_drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_key TEXT NOT NULL,
  locale TEXT NOT NULL CHECK (locale IN ('bn', 'en')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'owner_approved', 'published', 'archived')),
  created_by TEXT NOT NULL,
  approved_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Append-only by application policy; no update/delete endpoints are exposed.
CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_releases_status ON release_drafts(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analytics_date ON analytics_daily(date DESC);


-- Temporary hashed-IP login throttle; raw IPs/passwords are never stored.
CREATE TABLE IF NOT EXISTS auth_login_attempts (
  ip_hash TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);

-- App control (v3.6.3+): anonymous install check-ins for user counts and district totals.
-- install_key is a one-way SHA-256 digest of a random number created inside the app.
-- Never stored here: IP address, coordinates, name, phone, salary, OT, entries or PIN.
CREATE TABLE IF NOT EXISTS app_installs (
  install_key TEXT PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN ('pwa', 'apk', 'play')),
  version TEXT NOT NULL,
  district TEXT NOT NULL DEFAULT 'unknown',
  country TEXT NOT NULL DEFAULT '',
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_installs_last_seen ON app_installs(last_seen);
