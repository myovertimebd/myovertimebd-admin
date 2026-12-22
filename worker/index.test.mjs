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
  const state = { statements: [], audit: [] };
  return {
    state,
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              state.statements.push({ sql, values });
              if (sql.includes("INSERT INTO release_drafts")) return { id: 7 };
              if (sql.includes("INSERT INTO content_drafts")) return { id: 9 };
              if (sql.includes("UPDATE content_drafts")) return { id: 9, content_key: "announcement", locale: "bn" };
              if (sql.includes("UPDATE release_drafts")) return { id: 7, channel: "apk", version: "3.7.0" };
              return null;
            },
            async run() { state.statements.push({ sql, values }); state.audit.push(values); return { success: true }; },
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

async function makePasswordHash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const digest = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 200000, hash: "SHA-256" }, key, 256));
  const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
  return `pbkdf2-sha256$200000$${b64url(salt)}$${b64url(digest)}`;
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

test("logout clears the app session cookie", async () => {
  const response = await worker.fetch(new Request(`${origin}/auth/logout`, {
    method: "POST", headers: { Origin: origin, Cookie: `__Host-admin_session=${await session()}` },
  }), env());
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Set-Cookie"), /__Host-admin_session=.*Max-Age=0/);
});
