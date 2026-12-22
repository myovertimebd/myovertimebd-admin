# My Overtime BD Admin Console (GitHub OAuth + Cloudflare Worker)

## Current state
- `index.html` — responsive Bengali admin console; empty analytics remain explicitly empty until a privacy-safe source is configured.
- `worker/index.js` — same-origin API and GitHub OAuth flow. It checks the immutable owner GitHub ID `356320811`, uses short-lived HMAC-signed `Secure`/`HttpOnly` cookies, checks exact `Origin` for mutations, and never persists the GitHub OAuth access token.
- `worker/index.test.mjs` — auth, CSRF, owner-only session, draft flow tests.
- `worker/schema.sql` — D1 tables for aggregate analytics metadata, release/content drafts, and audit events; no individual payroll data.
- `public/index.html` — static asset deployed with the Worker.
- `wrangler.example.toml` — non-secret deployment template.

This code is not deployed. GitHub OAuth callback, Worker secrets, D1 binding and the production hostname still need setup. Do not enter card details for Zero Trust; this design does not rely on Cloudflare Access.

## Local checks
```sh
node --test worker/index.test.mjs
node --check worker/index.js
node --check worker/index.test.mjs
```

## OAuth app settings
Create a GitHub OAuth App with:
- Homepage URL: the chosen admin origin.
- Authorization callback URL: `<admin-origin>/auth/github/callback`.
- User authorization scope is limited to `read:user`.

Store `GITHUB_CLIENT_SECRET` and a random 32+ character `SESSION_SECRET` only as Cloudflare Worker secrets. Do not put either in Git, screenshots, or chat.

## Deployment order
1. Create the GitHub OAuth App and choose a temporary Worker preview origin for initial validation.
2. Create the Worker using `wrangler.example.toml`, static assets, and the D1 binding; apply `worker/schema.sql`.
3. Set Worker vars/secrets directly in Cloudflare; verify non-owner OAuth is denied, missing/tampered/expired sessions return 401, and owner login works.
4. Add the `admin.myovertimebd.com` custom domain; update `ADMIN_ORIGIN` and GitHub callback to the production URL; retest.
5. Add deployments only after protected login is verified. Draft approval remains non-publishing until a separate CI workflow is explicitly configured.

## Data and release safety
- Do not ingest names, salaries, OT entries, leave records, PINs, or device identifiers.
- Never deploy a page that claims live data before an explicit consent-based aggregate event source exists.
- Approval is not a deploy. Keep release publishing behind separate workflow review and owner confirmation.
- Never paste API tokens, OAuth secret, session secret, passwords, keystore files/passwords, or service-account JSON into chat or source.
