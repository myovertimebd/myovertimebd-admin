# MyOvertimeBD Admin Console

## Current production state
The owner-only admin console is deployed at `https://admin.myovertimebd.com`. GitHub OAuth, the Cloudflare Worker API, and D1 read/write draft APIs are connected. The immutable GitHub owner ID is `356320811`; signed sessions use `Secure`, `HttpOnly`, `SameSite=Lax` cookies. OAuth access tokens are not persisted.

The source currently supports both GitHub OAuth and owner email/password sign-in. Email/password requires a D1 login-attempt migration and two additional Cloudflare Worker secrets (`ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`) before enabling. Passwords are PBKDF2-SHA256 hashed locally (310,000 rounds); raw passwords are never stored in D1 or source. Failed password attempts are throttled by a temporary HMAC of the requester IP, removed after 24 hours; raw IPs are not stored. Sign-out clears only the admin session; it does not log the user out of GitHub.

Analytics collection and PWA/Android telemetry are not implemented. Release/content records are drafts; owner approval does not publish. APK signing, Cloudflare Pages publishing, Play Store, FCM, and website content publishing still require separate integrations and explicit setup.

## Project files
- `index.html`, `public/index.html` — responsive Bengali admin UI with sign-in gate, dashboard, D1 draft views, approval controls, audit export, and sign-out.
- `worker/index.js` — GitHub OAuth, owner email/password authentication, signed session cookie, origin checks, D1 APIs.
- `worker/index.test.mjs` — authentication/API tests.
- `worker/schema.sql` — full D1 schema, including rate-limit table for fresh installs.
- `worker/migrations/0002-auth-login-attempts.sql` — idempotent migration for an existing D1 database.
- `worker/tools/create-password-hash.mjs` — hidden-terminal password hash generator; never prints the raw password.
- `wrangler.example.toml` — non-secret deployment template.

## Checks
```sh
node --test worker/index.test.mjs
node --check worker/index.js
node --check worker/index.test.mjs
node --check worker/tools/create-password-hash.mjs
cmp index.html public/index.html
```

## Enable email/password without exposing credentials
1. Apply `worker/migrations/0002-auth-login-attempts.sql` once in the existing D1 database console.
2. In the Codespaces terminal, run `node worker/tools/create-password-hash.mjs`. It requests a password without echoing it and prints a PBKDF2 hash. Use a unique password of at least 14 characters.
3. In Worker Settings → Variables and Secrets → Production, add `ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH` as **Secrets**. Set the owner email to `myovertimebd@gmail.com`; paste the generated hash directly into Cloudflare. Never add either value to Git, a screenshot, or chat. Keep existing GitHub and session secrets.
4. Ensure dashboard changes have completed. Push the tested source update to `main`; the source build will deploy the email/password UI and endpoint. Preview environment stays unset.

Do not add secrets to `wrangler.toml`, GitHub source, this README, or a public issue. No card, Cloudflare Zero Trust, or Cloudflare Access setup is needed.

## App control (added 2 Jan 2027)

Public endpoints for the app (`/api/public/app-config`, `/api/public/ping`), release/notice publishing and anonymous user counts by district. Requires D1 migration `worker/migrations/0003-app-installs.sql` **before** deploying. Details, stored fields and limits: `APP-CONTROL-BN.md`.
