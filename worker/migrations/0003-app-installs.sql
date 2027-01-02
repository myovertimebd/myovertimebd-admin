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
