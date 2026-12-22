-- Stores only a keyed HMAC of the requester IP for short-lived brute-force lockout.
-- Raw IP addresses and passwords are never stored.
CREATE TABLE IF NOT EXISTS auth_login_attempts (
  ip_hash TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);
