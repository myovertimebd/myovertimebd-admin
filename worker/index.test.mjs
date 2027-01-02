import test from "node:test";
import assert from "node:assert/strict";
import worker from "./index.js";

const ownerId = "356320811";
const ownerLogin = "myovertimebd";
const origin = "https://admin.example.com";
const sessionSecret = "test-only-session-secret-at-least-32-chars";
const githubState = "state-token-for-test";
const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

async function session(id = ownerId, login = ownerLogin, secret = sessionSecret, exp = Math.floor(Date.now() / 1000) + 3600) {
  const payload = b64({ sub: String(id), login, exp });
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))).toString("base64url");
  return `${payload}.${sig}`;
}
function mockDb() {
  const state = { statements: [], audit: [], passwordTries: 0 };
  return {
    state,
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              state.statements.push({ sql, values });
              if (sql.includes("INTO auth_login_attempts") && sql.includes("RETURNING attempts")) return { attempts: ++state.passwordTries };
              if (sql.includes("INSERT INTO release_drafts")) return { id: 7 };
              if (sql.includes("INSERT INTO content_drafts")) return { id: 9 };
              if (sql.includes("UPDATE content_drafts")) return { id: 9, content_key: "announcement", locale: "bn" };
              if (sql.includes("UPDATE release_drafts")) return { id: 7, channel: "apk", version: "3.7.0" };
              return null;
            },
            async run() {
              state.statements.push({ sql, values }); state.audit.push(values);
              if (sql.includes("MAX(attempts - 1, 0)")) state.passwordTries = Math.max(state.passwordTries - 1, 0);
              return { success: true };
            },
            async all() { state.statements.push({ sql, values }); return { results: [] }; },
          };
        },
      };
    },
  };
}
const env = (db = mockDb()) => ({
  ADMIN_ORIGIN: origin,
  GITHUB_CLIENT_ID: "test-client-id",
  GITHUB_CLIENT_SECRET: "test-client-secret-not-real",
  SESSION_SECRET: sessionSecret,
  DB: db,
});
function cookieHeader(cookieLine) { return cookieLine.split(";")[0]; }

// Cloudflare's production Workers reject PBKDF2 above 100,000 iterations, but Node and local
// `wrangler dev` do not. Make this test runtime behave like production so the fault cannot hide.
const nativeDeriveBits = crypto.subtle.deriveBits.bind(crypto.subtle);
crypto.subtle.deriveBits = (algorithm, ...rest) => {
  if (algorithm?.name === "PBKDF2" && algorithm.iterations > 100000) {
    return Promise.reject(new DOMException(`Pbkdf2 failed: iteration counts above 100000 are not supported (requested ${algorithm.iterations}).`, "NotSupportedError"));
  }
  return nativeDeriveBits(algorithm, ...rest);
};
async function makePasswordHash(password, iterations = 10000) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const digest = new Uint8Array(await nativeDeriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, key, 256));
  const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
  return `pbkdf2-sha256$${iterations}$${b64url(salt)}$${b64url(digest)}`;
}

async function withMockGithub(userId = ownerId, login = ownerLogin, callback) {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/login/oauth/access_token")) return new Response(JSON.stringify({ access_token: "short-lived-test-token" }), { status: 200, headers: { "content-type": "application/json" } });
    if (url === "https://api.github.com/user") return new Response(JSON.stringify({ id: Number(userId), login }), { status: 200, headers: { "content-type": "application/json" } });
    throw new Error(`Unexpected URL ${url}`);
  };
  try { await callback(); } finally { globalThis.fetch = oldFetch; }
}

test("admin API denies requests without a valid signed owner session", async () => {
  const response = await worker.fetch(new Request(`${origin}/api/admin/overview`, { headers: { Origin: origin } }), env());
  assert.equal(response.status, 401);
});

test("state-changing API requires the exact same-origin Origin", async () => {
  const token = await session();
  const response = await worker.fetch(new Request(`${origin}/api/admin/releases`, {
    method: "POST", headers: { Cookie: `__Host-admin_session=${token}`, Origin: "https://evil.example", "Content-Type": "application/json" }, body: "{}",
  }), env());
  assert.equal(response.status, 403);
});

test("GitHub login starts with a random state cookie and fixed callback", async () => {
  const response = await worker.fetch(new Request(`${origin}/auth/github`), env());
  assert.equal(response.status, 302);
  const authorize = new URL(response.headers.get("Location"));
  assert.equal(authorize.origin, "https://github.com");
  assert.equal(authorize.pathname, "/login/oauth/authorize");
  assert.equal(authorize.searchParams.get("redirect_uri"), `${origin}/auth/github/callback`);
  assert.equal(authorize.searchParams.get("allow_signup"), "false");
  assert.ok(response.headers.get("Set-Cookie").includes("__Host-admin_oauth_state="));
});

test("GitHub callback denies CSRF state mismatch without exchanging a token", async () => {
  const response = await worker.fetch(new Request(`${origin}/auth/github/callback?code=abc&state=wrong`, {
    headers: { Cookie: `__Host-admin_oauth_state=${githubState}` },
  }), env());
  assert.equal(response.status, 401);
});

test("GitHub callback rejects any account other than the immutable owner ID", async () => withMockGithub("123456", "intruder", async () => {
  const response = await worker.fetch(new Request(`${origin}/auth/github/callback?code=abc&state=${githubState}`, {
    headers: { Cookie: `__Host-admin_oauth_state=${githubState}` },
  }), env());
  assert.equal(response.status, 403);
  assert.ok(!response.headers.get("Set-Cookie").includes("__Host-admin_session="));
}));

test("owner GitHub callback creates two secure cookies; session authorizes API draft", async () => withMockGithub(ownerId, ownerLogin, async () => {
  const db = mockDb();
  const response = await worker.fetch(new Request(`${origin}/auth/github/callback?code=abc&state=${githubState}`, {
    headers: { Cookie: `__Host-admin_oauth_state=${githubState}` },
  }), env(db));
  assert.equal(response.status, 302);
  const setCookies = response.headers.getSetCookie();
  assert.equal(setCookies.length, 2);
  const sessionCookie = setCookies.find((value) => value.startsWith("__Host-admin_session="));
  assert.ok(sessionCookie.includes("HttpOnly"));
  assert.ok(sessionCookie.includes("Secure"));
  assert.ok(sessionCookie.includes("SameSite=Lax"));

  const apiResponse = await worker.fetch(new Request(`${origin}/api/admin/releases`, {
    method: "POST",
    headers: { Cookie: cookieHeader(sessionCookie), Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ channel: "apk", version: "3.7.0", notes: "QA draft" }),
  }), env(db));
  const body = await apiResponse.json();
  assert.equal(apiResponse.status, 201);
  assert.equal(body.status, "draft");
  assert.equal(body.published, false);
  assert.equal(db.state.audit.length, 1);
}));

test("expired or tampered session is rejected", async () => {
  const expired = await session(ownerId, ownerLogin, sessionSecret, Math.floor(Date.now() / 1000) - 5);
  const tampered = `${await session()}.junk`;
  for (const token of [expired, tampered]) {
    const response = await worker.fetch(new Request(`${origin}/api/admin/overview`, { headers: { Cookie: `__Host-admin_session=${token}`, Origin: origin } }), env());
    assert.equal(response.status, 401);
  }
});

test("draft approval remains explicitly unpublished", async () => {
  const db = mockDb();
  const token = await session();
  const response = await worker.fetch(new Request(`${origin}/api/admin/releases/7/approve`, {
    method: "POST", headers: { Cookie: `__Host-admin_session=${token}`, Origin: origin }, body: "{}",
  }), env(db));
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.status, "owner_approved");
  assert.equal(result.published, false);
});


test("owner email/password sign-in creates a secure owner session", async () => {
  const password = "test-only-long-password";
  const db = mockDb();
  const vars = env(db);
  vars.ADMIN_EMAIL = "myovertimebd@gmail.com";
  vars.ADMIN_PASSWORD_HASH = await makePasswordHash(password);
  const response = await worker.fetch(new Request(`${origin}/auth/password/login`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email: "MyOvertimeBD@gmail.com", password }),
  }), vars);
  assert.equal(response.status, 200);
  const sessionCookie = response.headers.get("Set-Cookie");
  assert.ok(sessionCookie.startsWith("__Host-admin_session="));
  assert.ok(sessionCookie.includes("HttpOnly"));
  assert.ok(sessionCookie.includes("Secure"));
  const me = await worker.fetch(new Request(`${origin}/auth/me`, { headers: { Cookie: cookieHeader(sessionCookie) } }), vars);
  assert.deepEqual(await me.json().then(({ login }) => ({ login })), { login: ownerLogin });
});

test("password sign-in enforces same-origin and rejects unknown owner credentials", async () => {
  const vars = env();
  vars.ADMIN_EMAIL = "myovertimebd@gmail.com";
  vars.ADMIN_PASSWORD_HASH = await makePasswordHash("test-only-long-password");
  const wrongOrigin = await worker.fetch(new Request(`${origin}/auth/password/login`, {
    method: "POST", headers: { Origin: "https://evil.example", "Content-Type": "application/json" }, body: "{}",
  }), vars);
  assert.equal(wrongOrigin.status, 403);
  const wrongPassword = await worker.fetch(new Request(`${origin}/auth/password/login`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email: "intruder@example.com", password: "wrong-password" }),
  }), vars);
  assert.equal(wrongPassword.status, 401);
});

test("a 6-digit PIN signs in, and wrong tries are capped per day across all addresses", async () => {
  const db = mockDb();
  const vars = env(db);
  vars.ADMIN_EMAIL = "myovertimebd@gmail.com";
  vars.ADMIN_PASSWORD_HASH = await makePasswordHash("482915");
  const attempt = (password, ip) => worker.fetch(new Request(`${origin}/auth/password/login`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": ip },
    body: JSON.stringify({ email: "myovertimebd@gmail.com", password }),
  }), vars);

  const good = await attempt("482915", "203.0.113.1");
  assert.equal(good.status, 200);
  assert.equal(db.state.passwordTries, 0, "a correct sign-in gives its try back");

  // Ten wrong guesses, each from a different address (so the per-address lock never triggers).
  for (let i = 0; i < 10; i++) assert.equal((await attempt(String(100000 + i), `198.51.100.${i}`)).status, 401);
  assert.equal(db.state.passwordTries, 10);

  // From here on nothing is checked any more, not even the correct PIN, from any address.
  const blockedWrong = await attempt("100099", "198.51.100.200");
  assert.equal(blockedWrong.status, 429);
  const blockedRight = await attempt("482915", "203.0.113.1");
  assert.equal(blockedRight.status, 429);
  assert.equal(blockedRight.headers.get("Set-Cookie"), null);
});

test("password sign-in fails closed when the daily counter cannot be read", async () => {
  const db = mockDb();
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => sql.includes("RETURNING attempts") ? { bind: () => ({ first: async () => null }) } : prepare(sql);
  const vars = env(db);
  vars.ADMIN_EMAIL = "myovertimebd@gmail.com";
  vars.ADMIN_PASSWORD_HASH = await makePasswordHash("482915");
  const response = await worker.fetch(new Request(`${origin}/auth/password/login`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email: "myovertimebd@gmail.com", password: "482915" }),
  }), vars);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Set-Cookie"), null);
});

test("a hash the production runtime cannot compute is reported as a setup fault, not a wrong password", async () => {
  for (const iterations of [310000, 100001]) {
    const db = mockDb();
    const vars = env(db);
    vars.ADMIN_EMAIL = "myovertimebd@gmail.com";
    vars.ADMIN_PASSWORD_HASH = await makePasswordHash("482915", iterations);
    const response = await worker.fetch(new Request(`${origin}/auth/password/login`, {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "myovertimebd@gmail.com", password: "482915" }),
    }), vars);
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /ADMIN_PASSWORD_HASH/);
    assert.equal(db.state.passwordTries, 0, "a setup fault must not use up a try");
  }
});

test("hashes at the production ceiling work, and pasted spaces or line breaks are ignored", async () => {
  const vars = env();
  vars.ADMIN_EMAIL = "myovertimebd@gmail.com";
  vars.ADMIN_PASSWORD_HASH = `  ${await makePasswordHash("482915", 100000)}\n`;
  const response = await worker.fetch(new Request(`${origin}/auth/password/login`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email: "myovertimebd@gmail.com", password: "482915" }),
  }), vars);
  assert.equal(response.status, 200);
});

test("logout clears the app session cookie", async () => {
  const response = await worker.fetch(new Request(`${origin}/auth/logout`, {
    method: "POST", headers: { Origin: origin, Cookie: `__Host-admin_session=${await session()}` },
  }), env());
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Set-Cookie"), /__Host-admin_session=.*Max-Age=0/);
});

// ---- App control: public endpoints, publishing and user counts ----
import { districtFromCf, DISTRICTS } from "./districts.js";

// Small in-memory stand-in for D1 that understands only the statements used by these routes.
function appDb(seed = {}) {
  const state = { installs: new Map(), daily: new Map(), releases: seed.releases || [], content: seed.content || [], audit: [], sql: [] };
  const exec = (sql, values, mode) => {
    state.sql.push(sql);
    if (sql.startsWith("INSERT INTO app_installs")) {
      const [key, channel, version, district, country, first, last] = values;
      const old = state.installs.get(key);
      if (!old) { state.installs.set(key, { channel, version, district, country, first_seen: first, last_seen: last }); return { success: true, meta: { changes: 1 } }; }
      if (old.last_seen < last) { Object.assign(old, { channel, version, last_seen: last, district: district === "unknown" ? old.district : district, country: country === "" ? old.country : country }); return { success: true, meta: { changes: 1 } }; }
      return { success: true, meta: { changes: 0 } };
    }
    if (sql.startsWith("INSERT INTO analytics_daily")) { const k = values.join("|"); state.daily.set(k, (state.daily.get(k) || 0) + 1); return { success: true, meta: { changes: 1 } }; }
    if (sql.startsWith("INSERT INTO audit_events")) { state.audit.push(values); return { success: true, meta: { changes: 1 } }; }
    if (sql.includes("FROM release_drafts WHERE status = ?")) return { results: state.releases.filter((r) => r.status === values[0]) };
    if (sql.includes("FROM content_drafts WHERE status = ? AND content_key = ?")) return { results: state.content.filter((c) => c.status === values[0] && c.content_key === values[1]) };
    if (sql.startsWith("UPDATE release_drafts SET status = ?")) {
      const row = state.releases.find((r) => String(r.id) === String(values[1]) && r.status === values[2]);
      if (!row) return null;
      row.status = values[0];
      return { id: row.id, channel: row.channel, version: row.version };
    }
    if (sql.startsWith("UPDATE content_drafts SET status = ?")) {
      const row = state.content.find((c) => String(c.id) === String(values[1]) && c.status === values[2] && values.slice(3).includes(c.content_key));
      if (!row) return null;
      row.status = values[0];
      return { id: row.id, content_key: row.content_key, locale: row.locale };
    }
    if (sql.startsWith("UPDATE content_drafts SET status = 'archived'")) {
      for (const c of state.content) if (c.content_key === values[0] && c.status === "published" && String(c.id) !== String(values[1])) c.status = "archived";
      return { success: true };
    }
    if (sql.includes("FROM app_installs") && sql.includes("COUNT(*) AS total, COALESCE(SUM(last_seen = ?)")) {
      const rows = [...state.installs.values()];
      const [today, week, month] = values;
      return { total: rows.length, today: rows.filter((r) => r.last_seen === today).length, week: rows.filter((r) => r.last_seen >= week).length, month: rows.filter((r) => r.last_seen >= month).length, new_today: rows.filter((r) => r.first_seen === today).length };
    }
    if (sql.includes("GROUP BY district")) {
      const groups = {};
      for (const r of state.installs.values()) { groups[r.district] ||= { district: r.district, total: 0, active: 0 }; groups[r.district].total++; if (r.last_seen >= values[0]) groups[r.district].active++; }
      return { results: Object.values(groups) };
    }
    return mode === "first" ? null : { results: [] };
  };
  return { state, prepare(sql) { return { bind(...values) { return { first: async () => exec(sql, values, "first"), run: async () => exec(sql, values, "run"), all: async () => exec(sql, values, "all") }; } }; } };
}
const ping = (body, cf, headers = {}) => {
  const request = new Request(`${origin}/api/public/ping`, { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  if (cf) Object.defineProperty(request, "cf", { value: cf });
  return request;
};
const goodPing = { id: "0123456789abcdef0123456789abcdef", channel: "apk", version: "3.6.3" };

test("district lookup returns only a district name from Cloudflare's approximate location", () => {
  assert.equal(DISTRICTS.length, 64);
  assert.deepEqual(districtFromCf({ country: "BD", city: "Gazipur" }), { district: "Gazipur", country: "BD" });
  assert.equal(districtFromCf({ country: "BD", city: "Chittagong" }).district, "Chattogram");
  assert.equal(districtFromCf({ country: "BD", city: "Cox's Bāzār" }).district, "Cox's Bazar");
  assert.equal(districtFromCf({ country: "BD", city: "Sreepur", latitude: "24.20", longitude: "90.47" }).district, "Gazipur");
  assert.equal(districtFromCf({ country: "BD", city: "Nowhere" }).district, "unknown");
  assert.deepEqual(districtFromCf({ country: "SA", city: "Riyadh" }), { district: "abroad", country: "SA" });
  assert.deepEqual(districtFromCf(undefined), { district: "unknown", country: "" });
  for (const [name, , lat, lon] of DISTRICTS) assert.equal(districtFromCf({ country: "BD", latitude: String(lat), longitude: String(lon) }).district, name);
});

test("public ping stores one row per install per day and never the IP or the raw id", async () => {
  const db = appDb();
  const cf = { country: "BD", city: "Gazipur", latitude: "24.00", longitude: "90.42" };
  const first = await worker.fetch(ping(goodPing, cf, { "CF-Connecting-IP": "203.0.113.77", Origin: "https://localhost" }), env(db));
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(first.headers.get("Set-Cookie"), null);
  await worker.fetch(ping(goodPing, cf, { "CF-Connecting-IP": "203.0.113.77" }), env(db));
  assert.equal(db.state.installs.size, 1);
  assert.deepEqual([...db.state.daily.values()], [1]);
  const [[key, row]] = [...db.state.installs.entries()];
  assert.equal(row.district, "Gazipur");
  assert.equal(row.channel, "apk");
  const stored = JSON.stringify([key, row, [...db.state.daily.keys()]]);
  assert.ok(!stored.includes("203.0.113.77"));
  assert.ok(!stored.includes(goodPing.id));
  assert.ok(!stored.includes("24.00") && !stored.includes("90.42"));
});

test("public ping rejects malformed, oversized and unknown-channel bodies without touching the database", async () => {
  const db = appDb();
  for (const body of ["not json", { ...goodPing, id: "short" }, { ...goodPing, channel: "ios" }, { ...goodPing, version: "3.6" }, { ...goodPing, extra: "x".repeat(500) }]) {
    const response = await worker.fetch(ping(body), env(db));
    assert.equal(response.status, 400);
  }
  assert.equal(db.state.installs.size, 0);
  assert.equal(db.state.sql.length, 0);
  assert.equal((await worker.fetch(new Request(`${origin}/api/public/ping`, { method: "OPTIONS" }), env(db))).status, 204);
  assert.equal((await worker.fetch(new Request(`${origin}/api/public/unknown`), env(db))).status, 404);
});

test("public app-config exposes only published releases and published in-app notices", async () => {
  const db = appDb({
    releases: [
      { id: 1, channel: "apk", version: "3.6.4", notes: "fix", status: "published", updated_at: "2027-01-02 00:00:00" },
      { id: 2, channel: "apk", version: "3.10.0", notes: "big", status: "published", updated_at: "2027-01-01 00:00:00" },
      { id: 3, channel: "pwa", version: "9.9.9", notes: "secret draft", status: "owner_approved", updated_at: "2027-01-03 00:00:00" },
    ],
    content: [
      { id: 5, content_key: "app-notice", locale: "bn", title: "নোটিশ", body: "বার্তা", status: "published", updated_at: "2027-01-02 00:00:00" },
      { id: 6, content_key: "app-notice", locale: "bn", title: "খসড়া", body: "গোপন", status: "draft", updated_at: "2027-01-02 00:00:00" },
      { id: 7, content_key: "announcement", locale: "bn", title: "সাইট", body: "ওয়েবসাইট", status: "published", updated_at: "2027-01-02 00:00:00" },
    ],
  });
  const response = await worker.fetch(new Request(`${origin}/api/public/app-config`), env(db));
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.releases.apk.version, "3.10.0"); // highest published version, not the most recent row
  assert.equal(data.releases.pwa, undefined);
  assert.deepEqual(data.notices.map((n) => n.id), [5]);
  assert.ok(!JSON.stringify(data).includes("secret draft") && !JSON.stringify(data).includes("গোপন"));
});

test("publishing needs the owner session, same origin and a prior approval", async () => {
  const db = appDb({
    releases: [{ id: 1, channel: "apk", version: "3.6.4", notes: "", status: "draft" }, { id: 2, channel: "pwa", version: "3.6.4", notes: "", status: "owner_approved" }],
    content: [{ id: 5, content_key: "app-notice", locale: "bn", title: "t", body: "b", status: "owner_approved" }, { id: 7, content_key: "announcement", locale: "bn", title: "t", body: "b", status: "owner_approved" }],
  });
  const token = await session();
  const call = (path, headers) => worker.fetch(new Request(`${origin}${path}`, { method: "POST", headers, body: "{}" }), env(db));
  const owner = { Origin: origin, Cookie: `__Host-admin_session=${token}`, "Content-Type": "application/json" };
  assert.equal((await call("/api/admin/releases/2/publish", { Origin: origin })).status, 401);
  assert.equal((await call("/api/admin/releases/2/publish", { ...owner, Origin: "https://evil.example" })).status, 403);
  assert.equal((await call("/api/admin/releases/1/publish", owner)).status, 404); // still a draft
  const published = await call("/api/admin/releases/2/publish", owner);
  assert.equal(published.status, 200);
  assert.equal((await published.json()).published, true);
  assert.equal(db.state.releases[1].status, "published");
  assert.equal((await call("/api/admin/releases/2/withdraw", owner)).status, 200);
  assert.equal(db.state.releases[1].status, "rolled_back");
  assert.equal((await call("/api/admin/content/5/publish", owner)).status, 200);
  assert.equal((await call("/api/admin/content/5/archive", owner)).status, 200);
  assert.deepEqual(db.state.audit.map((a) => a[1]), ["release.publish", "release.withdraw", "notice.publish", "notice.archive"]);
});

test("the website banner: approve, publish, one live at a time, take down; only published text is public", async () => {
  const db = appDb({
    content: [
      { id: 7, content_key: "announcement", locale: "bn", title: "পুরোনো ব্যানার", body: "আগের ঘোষণা", status: "published", updated_at: "2027-01-01 00:00:00" },
      { id: 8, content_key: "announcement", locale: "bn", title: "নতুন ব্যানার", body: "নতুন ঘোষণা", status: "owner_approved", updated_at: "2027-01-02 00:00:00" },
      { id: 9, content_key: "announcement", locale: "bn", title: "গোপন খসড়া", body: "গোপন", status: "draft", updated_at: "2027-01-03 00:00:00" },
      { id: 5, content_key: "app-notice", locale: "bn", title: "অ্যাপ নোটিশ", body: "b", status: "published", updated_at: "2027-01-02 00:00:00" },
      { id: 4, content_key: "other-key", locale: "bn", title: "t", body: "b", status: "owner_approved", updated_at: "2027-01-02 00:00:00" },
    ],
  });
  const token = await session();
  const owner = { Origin: origin, Cookie: `__Host-admin_session=${token}`, "Content-Type": "application/json" };
  const call = (path, headers) => worker.fetch(new Request(`${origin}${path}`, { method: "POST", headers, body: "{}" }), env(db));
  const banner = async () => {
    const response = await worker.fetch(new Request(`${origin}/api/public/site-banner`, { headers: { Origin: "https://myovertimebd.com" } }), env(db));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
    return (await response.json()).banner;
  };
  assert.equal((await banner()).id, 7);
  assert.equal((await call("/api/admin/content/8/publish", { Origin: origin })).status, 401); // no session
  assert.equal((await call("/api/admin/content/9/publish", owner)).status, 404); // still a draft
  assert.equal((await call("/api/admin/content/4/publish", owner)).status, 404); // unknown kind of content
  assert.equal((await call("/api/admin/content/8/publish", owner)).status, 200);
  const live = await banner();
  assert.deepEqual([live.id, live.title, live.body], [8, "নতুন ব্যানার", "নতুন ঘোষণা"]);
  assert.equal(db.state.content.find((c) => c.id === 7).status, "archived", "the earlier banner is taken down");
  assert.equal(db.state.content.find((c) => c.id === 5).status, "published", "in-app notices are not touched");
  assert.equal((await call("/api/admin/content/8/archive", owner)).status, 200);
  assert.equal(await banner(), null);
  assert.deepEqual(db.state.audit.map((a) => a[1]), ["banner.publish", "banner.archive"]);
});

test("a banner draft that is too long is refused", async () => {
  const db = mockDb();
  const token = await session();
  const post = (body) => worker.fetch(new Request(`${origin}/api/admin/content`, {
    method: "POST", headers: { Origin: origin, Cookie: `__Host-admin_session=${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), env(db));
  assert.equal((await post({ content_key: "announcement", locale: "bn", title: "ঠিক আছে", body: "ছোট বার্তা" })).status, 201);
  assert.equal((await post({ content_key: "announcement", locale: "bn", title: "ক".repeat(81), body: "ছোট বার্তা" })).status, 400);
  assert.equal((await post({ content_key: "announcement", locale: "bn", title: "ঠিক আছে", body: "ক".repeat(301) })).status, 400);
  assert.equal((await post({ content_key: "app-notice", locale: "bn", title: "ঠিক আছে", body: "ক".repeat(301) })).status, 201); // notices keep their own limit
});

test("user statistics are owner-only and report totals and districts", async () => {
  const db = appDb();
  await worker.fetch(ping(goodPing, { country: "BD", city: "Gazipur" }), env(db));
  await worker.fetch(ping({ ...goodPing, id: "ffffffffffffffffffffffffffffffff", channel: "pwa" }, { country: "BD", city: "Dhaka" }), env(db));
  assert.equal((await worker.fetch(new Request(`${origin}/api/admin/users`), env(db))).status, 401);
  const response = await worker.fetch(new Request(`${origin}/api/admin/users`, { headers: { Cookie: `__Host-admin_session=${await session()}` } }), env(db));
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data.totals, { total: 2, today: 2, week: 2, month: 2, inactive: 0, newToday: 2 });
  assert.deepEqual(data.districts.map((d) => d.name).sort(), ["গাজীপুর", "ঢাকা"]);
});

test("the app's running line: one plain line, published like a notice, one live at a time, public only when published", async () => {
  const db = appDb({
    content: [
      { id: 11, content_key: "app-ticker", locale: "bn", title: "pay=1;holiday=1", body: "পুরোনো লেখা", status: "published", updated_at: "2027-01-01 00:00:00" },
      { id: 12, content_key: "app-ticker", locale: "bn", title: "pay=1;holiday=0", body: "  নতুন   বছরের <b>শুভেচ্ছা</b> ", status: "owner_approved", updated_at: "2027-01-02 00:00:00" },
      { id: 13, content_key: "app-ticker", locale: "bn", title: "pay=1;holiday=1", body: "গোপন খসড়া", status: "draft", updated_at: "2027-01-03 00:00:00" },
      { id: 5, content_key: "app-notice", locale: "bn", title: "নোটিশ", body: "b", status: "published", updated_at: "2027-01-02 00:00:00" },
      { id: 7, content_key: "announcement", locale: "bn", title: "ব্যানার", body: "b", status: "published", updated_at: "2027-01-02 00:00:00" },
    ],
  });
  const token = await session();
  const owner = { Origin: origin, Cookie: `__Host-admin_session=${token}`, "Content-Type": "application/json" };
  const call = (path, headers) => worker.fetch(new Request(`${origin}${path}`, { method: "POST", headers, body: "{}" }), env(db));
  const config = async () => {
    const response = await worker.fetch(new Request(`${origin}/api/public/app-config`), env(db));
    assert.equal(response.status, 200);
    return response.json();
  };
  let data = await config();
  assert.deepEqual([data.ticker.id, data.ticker.text, data.ticker.pay, data.ticker.holiday], [11, "পুরোনো লেখা", true, true]);
  assert.deepEqual(data.notices.map((n) => n.id), [5], "the running line never shows up as a notice");

  assert.equal((await call("/api/admin/content/12/publish", { Origin: origin })).status, 401); // no session
  assert.equal((await call("/api/admin/content/13/publish", owner)).status, 404); // still a draft
  assert.equal((await call("/api/admin/content/12/publish", owner)).status, 200);
  data = await config();
  assert.deepEqual([data.ticker.id, data.ticker.text, data.ticker.pay, data.ticker.holiday], [12, "নতুন বছরের bশুভেচ্ছা/b", true, false]);
  assert.equal(db.state.content.find((c) => c.id === 11).status, "archived", "the earlier line is taken down");
  assert.equal(db.state.content.find((c) => c.id === 5).status, "published", "notices are not touched");
  assert.equal(db.state.content.find((c) => c.id === 7).status, "published", "the website banner is not touched");
  assert.ok(!JSON.stringify(data).includes("গোপন"));

  assert.equal((await call("/api/admin/content/12/archive", owner)).status, 200);
  assert.equal((await config()).ticker, null, "stopped: the app goes back to its built-in line");
  assert.deepEqual(db.state.audit.map((a) => a[1]), ["ticker.publish", "ticker.archive"]);
});

test("a running-line draft must be one short plain line with valid switches", async () => {
  const db = mockDb();
  const token = await session();
  const post = (body) => worker.fetch(new Request(`${origin}/api/admin/content`, {
    method: "POST", headers: { Origin: origin, Cookie: `__Host-admin_session=${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), env(db));
  const draft = (over) => ({ content_key: "app-ticker", locale: "bn", title: "pay=1;holiday=1", body: "আজকের কাজ সেভ করতে ভুলবেন না!", ...over });
  assert.equal((await post(draft())).status, 201);
  assert.equal((await post(draft({ title: "pay=0;holiday=0" }))).status, 201);
  assert.equal((await post(draft({ title: "কিছু একটা" }))).status, 400);
  assert.equal((await post(draft({ title: "pay=2;holiday=1" }))).status, 400);
  assert.equal((await post(draft({ body: "ক".repeat(161) }))).status, 400);
  assert.equal((await post(draft({ body: "ক".repeat(160) }))).status, 201);
  assert.equal((await post(draft({ body: "প্রথম লাইন\nদ্বিতীয় লাইন" }))).status, 400);
  assert.equal((await post(draft({ body: "<b>মোটা</b>" }))).status, 400);
  assert.equal((await post(draft({ body: "   " }))).status, 400);
});

test("a stored running line with broken switches is never sent to the app", async () => {
  const db = appDb({ content: [{ id: 11, content_key: "app-ticker", locale: "bn", title: "ভাঙা", body: "লেখা", status: "published", updated_at: "2027-01-01 00:00:00" }] });
  const response = await worker.fetch(new Request(`${origin}/api/public/app-config`), env(db));
  assert.equal((await response.json()).ticker, null);
});
