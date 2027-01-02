import { districtFromCf, DISTRICT_BN } from "./districts.js";

const CHANNELS = new Set(["pwa", "apk", "play"]);
const VERSION_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const OWNER_GITHUB_ID = "356320811"; // immutable numeric ID for the approved owner account
const SESSION_COOKIE = "__Host-admin_session";
const STATE_COOKIE = "__Host-admin_oauth_state";
// 30 days: the owner signs in about once a month on a trusted device. Sign out ends it at once.
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const enc = new TextEncoder();

// ---- Public app endpoints (/api/public/*) ----------------------------------
// Called by the web app and the APK. They never read cookies or sessions and
// return only information that is meant for every user, so any origin may call them.
const NOTICE_KEY = "app-notice";
// Announcement banner shown at the top of the main website (myovertimebd.com). One is live at a time.
const BANNER_KEY = "announcement";
const BANNER_MAX_TITLE = 80;
const BANNER_MAX_BODY = 300;
// The running line on the app's home screen. The title stores the two switches, the body the owner's sentence.
const TICKER_KEY = "app-ticker";
const TICKER_MAX_TEXT = 160;
const TICKER_FLAGS_RE = /^pay=([01]);holiday=([01])$/;
const INSTALL_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const PUBLIC_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};
function compareVersions(a, b) {
  const pa = String(a).split(/[-+]/)[0].split(".").map(Number);
  const pb = String(b).split(/[-+]/)[0].split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}
// Calendar day in Bangladesh (UTC+6), optionally shifted by whole days.
function bdDay(offsetDays = 0, now = Date.now()) {
  return new Date(now + 6 * 3600 * 1000 + offsetDays * 86400 * 1000).toISOString().slice(0, 10);
}
async function publicAppConfig(env) {
  const [released, notices, tickers] = await Promise.all([
    env.DB.prepare("SELECT channel, version, notes, updated_at FROM release_drafts WHERE status = ? ORDER BY updated_at DESC LIMIT 60").bind("published").all(),
    env.DB.prepare("SELECT id, locale, title, body, updated_at FROM content_drafts WHERE status = ? AND content_key = ? ORDER BY updated_at DESC, id DESC LIMIT 5").bind("published", NOTICE_KEY).all(),
    env.DB.prepare("SELECT id, title, body, updated_at FROM content_drafts WHERE status = ? AND content_key = ? ORDER BY updated_at DESC, id DESC LIMIT 1").bind("published", TICKER_KEY).all(),
  ]);
  const tickerRow = (tickers.results || [])[0];
  const tickerFlags = tickerRow ? TICKER_FLAGS_RE.exec(String(tickerRow.title || "")) : null;
  const tickerText = tickerRow ? String(tickerRow.body || "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, TICKER_MAX_TEXT) : "";
  const ticker = tickerFlags && tickerText ? { id: tickerRow.id, text: tickerText, pay: tickerFlags[1] === "1", holiday: tickerFlags[2] === "1", at: tickerRow.updated_at } : null;
  const releases = {};
  for (const row of released.results || []) {
    if (!CHANNELS.has(row.channel) || !VERSION_RE.test(String(row.version))) continue;
    if (!releases[row.channel] || compareVersions(row.version, releases[row.channel].version) > 0) {
      releases[row.channel] = { version: row.version, notes: String(row.notes || "").slice(0, 600), at: row.updated_at };
    }
  }
  return json({
    releases,
    ticker,
    notices: (notices.results || []).map((n) => ({ id: n.id, locale: n.locale, title: n.title, body: String(n.body || "").slice(0, 1500), at: n.updated_at })),
  }, 200, PUBLIC_CORS);
}
async function publicPing(request, env) {
  let body;
  try {
    const text = await request.text();
    if (text.length > 400) return json({ error: "Invalid request" }, 400, PUBLIC_CORS);
    body = JSON.parse(text);
  } catch { return json({ error: "Invalid request" }, 400, PUBLIC_CORS); }
  const id = String(body?.id || "");
  const channel = String(body?.channel || "");
  const version = String(body?.version || "");
  if (!INSTALL_ID_RE.test(id) || !CHANNELS.has(channel) || version.length > 24 || !VERSION_RE.test(version)) return json({ error: "Invalid request" }, 400, PUBLIC_CORS);

  // Only a one-way digest of the random install id is stored; the IP address is never read or stored.
  const installKey = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(id)))).slice(0, 32);
  const place = districtFromCf(request.cf);
  const today = bdDay();
  const result = await env.DB.prepare(
    "INSERT INTO app_installs (install_key, channel, version, district, country, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?) " +
    "ON CONFLICT(install_key) DO UPDATE SET channel = excluded.channel, version = excluded.version, " +
    "district = CASE WHEN excluded.district = 'unknown' THEN app_installs.district ELSE excluded.district END, " +
    "country = CASE WHEN excluded.country = '' THEN app_installs.country ELSE excluded.country END, " +
    "last_seen = excluded.last_seen WHERE app_installs.last_seen < excluded.last_seen"
  ).bind(installKey, channel, version, place.district, place.country, today, today).run();
  // First check-in of the day for this install: add one to the daily aggregate (used by the trend numbers).
  if (Number(result?.meta?.changes) > 0) {
    try {
      await env.DB.prepare(
        "INSERT INTO analytics_daily (date, channel, event, count) VALUES (?, ?, 'active', 1) ON CONFLICT(date, channel, event) DO UPDATE SET count = analytics_daily.count + 1"
      ).bind(today, channel).run();
    } catch { /* the aggregate is best-effort; the install row above is the source of truth */ }
  }
  return json({ ok: true }, 200, PUBLIC_CORS);
}
// The main website reads this to show its announcement banner. Plain text only; the site never
// inserts it as HTML. Browsers may keep the answer for two minutes to spare the Worker.
async function publicSiteBanner(env) {
  const found = await env.DB.prepare("SELECT id, title, body, updated_at FROM content_drafts WHERE status = ? AND content_key = ? ORDER BY updated_at DESC, id DESC LIMIT 1").bind("published", BANNER_KEY).all();
  const row = (found.results || [])[0];
  const banner = row ? { id: row.id, title: String(row.title || "").slice(0, BANNER_MAX_TITLE), body: String(row.body || "").slice(0, BANNER_MAX_BODY), at: row.updated_at } : null;
  return json({ banner }, 200, { ...PUBLIC_CORS, "Cache-Control": "public, max-age=120" });
}
async function handlePublic(request, env, url) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: PUBLIC_CORS });
  try {
    if (url.pathname === "/api/public/app-config" && request.method === "GET") return await publicAppConfig(env);
    if (url.pathname === "/api/public/site-banner" && request.method === "GET") return await publicSiteBanner(env);
    if (url.pathname === "/api/public/ping" && request.method === "POST") return await publicPing(request, env);
    return json({ error: "Not found" }, 404, PUBLIC_CORS);
  } catch {
    return json({ error: "Service temporarily unavailable" }, 503, PUBLIC_CORS);
  }
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });
}
function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function decodeBase64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
function readCookie(request, name) {
  const source = request.headers.get("Cookie") || "";
  for (const part of source.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}
function cookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
}
function clearCookie(name) {
  return `${name}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;
}
function redirect(url, headers = {}) {
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store", ...headers } });
}
async function hmacKey(secret) {
  if (typeof secret !== "string" || secret.length < 32) throw new Error("Session signing key is not configured");
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function signSession(user, secret) {
  const payload = base64url(enc.encode(JSON.stringify({
    sub: String(user.id), login: String(user.login), exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  })));
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(payload)));
  return `${payload}.${base64url(signature)}`;
}
async function verifySession(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || !env.SESSION_SECRET) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  try {
    const payloadBytes = decodeBase64url(parts[0]);
    const claims = JSON.parse(new TextDecoder().decode(payloadBytes));
    const valid = await crypto.subtle.verify("HMAC", await hmacKey(env.SESSION_SECRET), decodeBase64url(parts[1]), enc.encode(parts[0]));
    if (!valid || claims.exp <= Math.floor(Date.now() / 1000) || String(claims.sub) !== OWNER_GITHUB_ID || typeof claims.login !== "string") return null;
    return claims;
  } catch {
    return null;
  }
}
function exactOrigin(request, env) {
  return Boolean(env.ADMIN_ORIGIN) && request.headers.get("Origin") === env.ADMIN_ORIGIN;
}
function randomState() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return base64url(bytes);
}
// Cloudflare's production Workers refuse PBKDF2 above 100,000 iterations (local `wrangler dev` does not),
// so a hash outside this range can never be checked there. Such a hash is reported as a setup
// problem (503) instead of "wrong password".
const PBKDF2_MIN_ITERATIONS = 10000;
const PBKDF2_MAX_ITERATIONS = 100000;
const PASSWORD_HASH_INVALID_MESSAGE = "Cloudflare-\u098f \u09b0\u09be\u0996\u09be ADMIN_PASSWORD_HASH \u098f\u0987 server-\u098f \u099a\u09b2\u09c7 \u09a8\u09be\u0964 admin-PIN-tool-v2 \u09a6\u09bf\u09af\u09bc\u09c7 \u09a8\u09a4\u09c1\u09a8 hash \u09ac\u09be\u09a8\u09bf\u09af\u09bc\u09c7 \u0986\u09ac\u09be\u09b0 \u09ac\u09b8\u09be\u09a8\u0964";
function parsePasswordHash(encoded) {
  if (typeof encoded !== "string") return null;
  const [scheme, iterationsText, saltText, digestText, extra] = encoded.trim().split("$");
  const iterations = Number(iterationsText);
  if (scheme !== "pbkdf2-sha256" || extra !== undefined || !Number.isInteger(iterations) || iterations < PBKDF2_MIN_ITERATIONS || iterations > PBKDF2_MAX_ITERATIONS || !saltText || !digestText) return null;
  try {
    const salt = decodeBase64url(saltText);
    const expected = decodeBase64url(digestText);
    if (salt.length < 8 || expected.length !== 32) return null;
    return { iterations, salt, expected };
  } catch { return null; }
}
// Throws when the runtime cannot compute the hash at all; returns true/false otherwise.
async function verifyPasswordHash(password, parsed) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: parsed.salt, iterations: parsed.iterations, hash: "SHA-256" }, key, 256);
  const actual = new Uint8Array(bits);
  if (actual.length !== parsed.expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < actual.length; i++) mismatch |= actual[i] ^ parsed.expected[i];
  return mismatch === 0;
}
// Wrong email/password tries allowed per 24 hours, counted over every address together.
// With a 6-digit PIN (1,000,000 combinations) this keeps guessing impractical.
const PASSWORD_TRIES_PER_DAY = 10;
const PASSWORD_TRIES_WINDOW_SECONDS = 24 * 60 * 60;
const PASSWORD_TRIES_KEY = "all-addresses";
const PASSWORD_TRIES_MESSAGE = "\u0986\u099c \u0985\u09a8\u09c7\u0995\u09ac\u09be\u09b0 \u09ad\u09c1\u09b2 password \u09a6\u09c7\u0993\u09df\u09be \u09b9\u09df\u09c7\u099b\u09c7\u0964 \u09e8\u09ea \u0998\u09a3\u09cd\u099f\u09be password sign-in \u09ac\u09a8\u09cd\u09a7; GitHub \u09a6\u09bf\u09df\u09c7 sign in \u0995\u09b0\u09c1\u09a8\u0964";
async function passwordLogin(request, env) {
  if (!exactOrigin(request, env)) return json({ error: "Origin not allowed" }, 403);
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD_HASH || !env.SESSION_SECRET) return json({ error: "Email/password sign-in is not configured" }, 503);
  const parsedHash = parsePasswordHash(env.ADMIN_PASSWORD_HASH);
  if (!parsedHash) return json({ error: PASSWORD_HASH_INVALID_MESSAGE }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!email || !password || password.length > 1024) return json({ error: "Email and password are required" }, 400);
  const now = Math.floor(Date.now() / 1000);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const ipMac = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(env.SESSION_SECRET), enc.encode(ip)));
  const ipHash = base64url(ipMac);
  try {
    await env.DB.prepare("DELETE FROM auth_login_attempts WHERE window_started < ?").bind(now - 86400).run();
    const attempt = await env.DB.prepare("SELECT attempts, window_started, locked_until FROM auth_login_attempts WHERE ip_hash = ?").bind(ipHash).first();
    if (attempt?.locked_until > now) return json({ error: "Too many attempts. Try again in 15 minutes." }, 429);
    // Daily cap over ALL addresses together, so a short PIN cannot be guessed by switching IPs.
    // The try is counted atomically BEFORE the password is checked (parallel requests cannot slip past);
    // a correct sign-in gives its try back. GitHub sign-in is not affected by this cap.
    const reserved = await env.DB.prepare("INSERT INTO auth_login_attempts (ip_hash, attempts, window_started, locked_until) VALUES (?1, 1, ?2, 0) ON CONFLICT(ip_hash) DO UPDATE SET attempts = CASE WHEN window_started < ?3 THEN 1 ELSE attempts + 1 END, window_started = CASE WHEN window_started < ?3 THEN ?2 ELSE window_started END RETURNING attempts").bind(PASSWORD_TRIES_KEY, now, now - PASSWORD_TRIES_WINDOW_SECONDS).first();
    const usedTries = Number(reserved?.attempts);
    if (!Number.isInteger(usedTries) || usedTries > PASSWORD_TRIES_PER_DAY) return json({ error: PASSWORD_TRIES_MESSAGE }, 429);
    let passwordValid;
    try { passwordValid = await verifyPasswordHash(password, parsedHash); } catch {
      // The server could not compute the hash: a setup fault, not a wrong guess, so the try is given back.
      await env.DB.prepare("UPDATE auth_login_attempts SET attempts = MAX(attempts - 1, 0) WHERE ip_hash = ?").bind(PASSWORD_TRIES_KEY).run();
      return json({ error: PASSWORD_HASH_INVALID_MESSAGE }, 503);
    }
    if (email !== env.ADMIN_EMAIL.trim().toLowerCase() || !passwordValid) {
      const attempts = !attempt || attempt.window_started < now - 900 ? 1 : Number(attempt.attempts) + 1;
      const windowStarted = attempts === 1 ? now : attempt.window_started;
      const lockedUntil = attempts >= 5 ? now + 900 : 0;
      await env.DB.prepare("INSERT INTO auth_login_attempts (ip_hash, attempts, window_started, locked_until) VALUES (?, ?, ?, ?) ON CONFLICT(ip_hash) DO UPDATE SET attempts = excluded.attempts, window_started = excluded.window_started, locked_until = excluded.locked_until").bind(ipHash, attempts, windowStarted, lockedUntil).run();
      return json({ error: attempts >= 5 ? "Too many attempts. Try again in 15 minutes." : "Email or password is incorrect" }, attempts >= 5 ? 429 : 401);
    }
    await env.DB.prepare("DELETE FROM auth_login_attempts WHERE ip_hash = ?").bind(ipHash).run();
    await env.DB.prepare("UPDATE auth_login_attempts SET attempts = MAX(attempts - 1, 0) WHERE ip_hash = ?").bind(PASSWORD_TRIES_KEY).run();
    const session = await signSession({ id: OWNER_GITHUB_ID, login: "myovertimebd" }, env.SESSION_SECRET);
    const headers = new Headers({ "Cache-Control": "no-store" });
    headers.append("Set-Cookie", cookie(SESSION_COOKIE, session, SESSION_TTL_SECONDS));
    return json({ ok: true }, 200, Object.fromEntries(headers.entries()));
  } catch { return json({ error: "Sign-in service temporarily unavailable" }, 503); }
}

async function beginGithubLogin(request, env) {
  if (!env.GITHUB_CLIENT_ID || !env.ADMIN_ORIGIN) return json({ error: "GitHub OAuth is not configured" }, 503);
  const state = randomState();
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", `${env.ADMIN_ORIGIN}/auth/github/callback`);
  authorize.searchParams.set("scope", "read:user");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("allow_signup", "false");
  return redirect(authorize.toString(), { "Set-Cookie": cookie(STATE_COOKIE, state, 300) });
}

async function finishGithubLogin(request, env) {
  const clearState = clearCookie(STATE_COOKIE);
  const fail = (status = 401) => json({ error: "GitHub sign-in failed; owner account was not authenticated" }, status, { "Set-Cookie": clearState });
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.SESSION_SECRET || !env.ADMIN_ORIGIN) return fail(503);
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const stateCookie = readCookie(request, STATE_COOKIE);
  if (url.searchParams.has("error") || !code || !state || !stateCookie || state !== stateCookie) return fail(401);

  try {
    const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "MyOvertimeBD-Admin" },
      body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: `${env.ADMIN_ORIGIN}/auth/github/callback` }),
    });
    if (!tokenResponse.ok) return fail();
    const tokenBody = await tokenResponse.json();
    if (typeof tokenBody.access_token !== "string") return fail();

    const userResponse = await fetch("https://api.github.com/user", {
      headers: { Authorization: `Bearer ${tokenBody.access_token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "MyOvertimeBD-Admin" },
    });
    if (!userResponse.ok) return fail();
    const user = await userResponse.json();
    if (String(user.id) !== OWNER_GITHUB_ID || typeof user.login !== "string") return fail(403);

    const session = await signSession(user, env.SESSION_SECRET);
    const headers = new Headers({ Location: env.ADMIN_ORIGIN, "Cache-Control": "no-store" });
    headers.append("Set-Cookie", clearState);
    headers.append("Set-Cookie", cookie(SESSION_COOKIE, session, SESSION_TTL_SECONDS));
    return new Response(null, { status: 302, headers });
  } catch {
    return fail(502);
  }
}

async function audit(env, actor, action, target, result = "ok") {
  await env.DB.prepare(
    "INSERT INTO audit_events (actor, action, target, result, created_at) VALUES (?, ?, ?, ?, datetime('now'))"
  ).bind(actor, action, target, result).run();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/auth/password/login" && request.method === "POST") return passwordLogin(request, env);
    if (url.pathname === "/auth/github" && request.method === "GET") return beginGithubLogin(request, env);
    if (url.pathname === "/auth/github/callback" && request.method === "GET") return finishGithubLogin(request, env);
    if (url.pathname === "/auth/logout" && request.method === "POST") {
      if (!exactOrigin(request, env)) return json({ error: "Origin not allowed" }, 403);
      return json({ ok: true }, 200, { "Set-Cookie": clearCookie(SESSION_COOKIE) });
    }
    if (url.pathname === "/auth/me" && request.method === "GET") {
      const session = await verifySession(request, env);
      return session ? json({ login: session.login, expiresAt: session.exp }) : json({ error: "Unauthorized" }, 401);
    }

    // Public, read-only app endpoints. They are handled before (and separately from) the admin API.
    if (url.pathname.startsWith("/api/public/")) return handlePublic(request, env, url);

    // The admin API is same-origin with the admin UI. Never enable permissive CORS here.
    if (!url.pathname.startsWith("/api/admin/")) return env.ASSETS ? env.ASSETS.fetch(request) : json({ error: "Not found" }, 404);
    if (request.method !== "GET" && !exactOrigin(request, env)) return json({ error: "Origin not allowed" }, 403);
    const origin = request.headers.get("Origin");
    if (origin && origin !== env.ADMIN_ORIGIN) return json({ error: "Origin not allowed" }, 403);

    const claims = await verifySession(request, env);
    if (!claims) return json({ error: "Unauthorized" }, 401);
    const actor = claims.login;

    try {
      if (url.pathname === "/api/admin/overview" && request.method === "GET") {
        const [analytics, releases, recentAudit] = await Promise.all([
          env.DB.prepare("SELECT date, channel, event, SUM(count) AS count FROM analytics_daily WHERE date >= date('now', '-29 days') GROUP BY date, channel, event ORDER BY date ASC").all(),
          env.DB.prepare("SELECT id, channel, version, notes, status, created_at, updated_at FROM release_drafts ORDER BY created_at DESC LIMIT 10").all(),
          env.DB.prepare("SELECT id, actor, action, target, result, created_at FROM audit_events ORDER BY id DESC LIMIT 20").all(),
        ]);
        return json({ analytics: analytics.results, releases: releases.results, audit: recentAudit.results });
      }

      if (url.pathname === "/api/admin/users" && request.method === "GET") {
        const today = bdDay(), week = bdDay(-6), month = bdDay(-29);
        const [totals, byChannel, byVersion, byDistrict, daily] = await Promise.all([
          env.DB.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(last_seen = ?), 0) AS today, COALESCE(SUM(last_seen >= ?), 0) AS week, COALESCE(SUM(last_seen >= ?), 0) AS month, COALESCE(SUM(first_seen = ?), 0) AS new_today FROM app_installs").bind(today, week, month, today).first(),
          env.DB.prepare("SELECT channel, COUNT(*) AS total, COALESCE(SUM(last_seen >= ?), 0) AS active FROM app_installs GROUP BY channel ORDER BY total DESC").bind(month).all(),
          env.DB.prepare("SELECT version, channel, COUNT(*) AS total FROM app_installs WHERE last_seen >= ? GROUP BY version, channel ORDER BY total DESC LIMIT 30").bind(month).all(),
          env.DB.prepare("SELECT district, COUNT(*) AS total, COALESCE(SUM(last_seen >= ?), 0) AS active FROM app_installs GROUP BY district ORDER BY total DESC, district ASC LIMIT 80").bind(month).all(),
          env.DB.prepare("SELECT date, SUM(count) AS count FROM analytics_daily WHERE event = 'active' AND date >= ? GROUP BY date ORDER BY date ASC").bind(month).all(),
        ]);
        const total = Number(totals?.total) || 0, activeMonth = Number(totals?.month) || 0;
        return json({
          day: today,
          totals: { total, today: Number(totals?.today) || 0, week: Number(totals?.week) || 0, month: activeMonth, inactive: Math.max(0, total - activeMonth), newToday: Number(totals?.new_today) || 0 },
          channels: byChannel.results || [],
          versions: byVersion.results || [],
          districts: (byDistrict.results || []).map((d) => ({ ...d, name: DISTRICT_BN[d.district] || d.district })),
          daily: daily.results || [],
        });
      }

      if (url.pathname === "/api/admin/releases" && request.method === "GET") {
        const result = await env.DB.prepare("SELECT id, channel, version, notes, status, created_at, updated_at FROM release_drafts ORDER BY created_at DESC LIMIT 100").all();
        return json({ releases: result.results });
      }
      if (url.pathname === "/api/admin/releases" && request.method === "POST") {
        const body = await request.json();
        if (!CHANNELS.has(body.channel) || !VERSION_RE.test(String(body.version || "")) || typeof body.notes !== "string" || body.notes.length > 4000) return json({ error: "Invalid channel, semantic version, or release notes" }, 400);
        const inserted = await env.DB.prepare(
          "INSERT INTO release_drafts (channel, version, notes, status, created_by, created_at, updated_at) VALUES (?, ?, ?, 'draft', ?, datetime('now'), datetime('now')) RETURNING id"
        ).bind(body.channel, body.version, body.notes, actor).first();
        await audit(env, actor, "release.draft.create", `${body.channel}:${body.version}`);
        return json({ id: inserted.id, status: "draft", published: false }, 201);
      }

      const approvalMatch = url.pathname.match(/^\/api\/admin\/releases\/(\d+)\/approve$/);
      if (approvalMatch && request.method === "POST") {
        const result = await env.DB.prepare(
          "UPDATE release_drafts SET status = 'owner_approved', approved_by = ?, approved_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND status = 'draft' RETURNING id, channel, version"
        ).bind(actor, approvalMatch[1]).first();
        if (!result) return json({ error: "Draft not found or not approvable" }, 404);
        await audit(env, actor, "release.draft.approve", `${result.channel}:${result.version}`);
        return json({ ...result, status: "owner_approved", published: false });
      }

      // Publishing is a separate, explicit owner action after approval. A published release is what
      // the app's update prompt reads; it does NOT build or upload anything by itself.
      const releaseAction = url.pathname.match(/^\/api\/admin\/releases\/(\d+)\/(publish|withdraw)$/);
      if (releaseAction && request.method === "POST") {
        const publish = releaseAction[2] === "publish";
        const result = await env.DB.prepare(
          "UPDATE release_drafts SET status = ?, updated_at = datetime('now') WHERE id = ? AND status = ? RETURNING id, channel, version"
        ).bind(publish ? "published" : "rolled_back", releaseAction[1], publish ? "owner_approved" : "published").first();
        if (!result) return json({ error: publish ? "Release not found or not approved yet" : "Release not found or not published" }, 404);
        await audit(env, actor, publish ? "release.publish" : "release.withdraw", `${result.channel}:${result.version}`);
        return json({ ...result, status: publish ? "published" : "rolled_back", published: publish });
      }

      if (url.pathname === "/api/admin/content" && request.method === "GET") {
        const result = await env.DB.prepare("SELECT id, content_key, locale, title, body, status, created_by, approved_by, created_at, updated_at FROM content_drafts ORDER BY updated_at DESC LIMIT 100").all();
        return json({ drafts: result.results });
      }
      if (url.pathname === "/api/admin/content" && request.method === "POST") {
        const body = await request.json();
        const key = String(body.content_key || "");
        const locale = String(body.locale || "");
        const title = String(body.title || "").trim();
        const text = String(body.body || "").trim();
        if (!/^[a-z0-9._-]{2,80}$/i.test(key) || !["bn", "en"].includes(locale) || !title || title.length > 160 || !text || text.length > 5000) return json({ error: "Invalid content key, locale, title, or body" }, 400);
        if (key === TICKER_KEY && (!TICKER_FLAGS_RE.test(title) || text.length > TICKER_MAX_TEXT || /[<>\n\r]/.test(text))) return json({ error: `Ticker text must be one plain line of at most ${TICKER_MAX_TEXT} characters` }, 400);
        if (key === BANNER_KEY && (title.length > BANNER_MAX_TITLE || text.length > BANNER_MAX_BODY)) return json({ error: `Banner is too long (title ${BANNER_MAX_TITLE}, text ${BANNER_MAX_BODY} characters at most)` }, 400);
        const inserted = await env.DB.prepare(
          "INSERT INTO content_drafts (content_key, locale, title, body, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'draft', ?, datetime('now'), datetime('now')) RETURNING id"
        ).bind(key, locale, title, text, actor).first();
        await audit(env, actor, "content.draft.create", `${key}:${locale}`);
        return json({ id: inserted.id, status: "draft", published: false }, 201);
      }

      const contentApproval = url.pathname.match(/^\/api\/admin\/content\/(\d+)\/approve$/);
      if (contentApproval && request.method === "POST") {
        const result = await env.DB.prepare(
          "UPDATE content_drafts SET status = 'owner_approved', approved_by = ?, updated_at = datetime('now') WHERE id = ? AND status = 'draft' RETURNING id, content_key, locale"
        ).bind(actor, contentApproval[1]).first();
        if (!result) return json({ error: "Draft not found or not approvable" }, 404);
        await audit(env, actor, "content.draft.approve", `${result.content_key}:${result.locale}`);
        return json({ ...result, status: "owner_approved", published: false });
      }

      // In-app notices, the website announcement banner and the app's running line are published the same way:
      // draft -> owner approval -> publish. "archive" takes a published one down again.
      const contentAction = url.pathname.match(/^\/api\/admin\/content\/(\d+)\/(publish|archive)$/);
      if (contentAction && request.method === "POST") {
        const publish = contentAction[2] === "publish";
        const result = await env.DB.prepare(
          "UPDATE content_drafts SET status = ?, updated_at = datetime('now') WHERE id = ? AND status = ? AND content_key IN (?, ?, ?) RETURNING id, content_key, locale"
        ).bind(publish ? "published" : "archived", contentAction[1], publish ? "owner_approved" : "published", NOTICE_KEY, BANNER_KEY, TICKER_KEY).first();
        if (!result) return json({ error: publish ? "Not found or not approved yet" : "Not found or not published" }, 404);
        const kind = result.content_key === BANNER_KEY ? "banner" : result.content_key === TICKER_KEY ? "ticker" : "notice";
        // Only one banner and one running line are live at a time: publishing a new one takes the earlier ones down.
        if (publish && kind !== "notice") await env.DB.prepare("UPDATE content_drafts SET status = 'archived', updated_at = datetime('now') WHERE content_key = ? AND status = 'published' AND id != ?").bind(result.content_key, result.id).run();
        await audit(env, actor, `${kind}.${publish ? "publish" : "archive"}`, `${result.content_key}:${result.locale}:${result.id}`);
        return json({ ...result, status: publish ? "published" : "archived", published: publish });
      }

      if (url.pathname === "/api/admin/audit" && request.method === "GET") {
        const result = await env.DB.prepare("SELECT id, actor, action, target, result, created_at FROM audit_events ORDER BY id DESC LIMIT 200").all();
        return json({ events: result.results });
      }
      return json({ error: "Not found" }, 404);
    } catch {
      return json({ error: "Internal service error" }, 500);
    }
  },
};
