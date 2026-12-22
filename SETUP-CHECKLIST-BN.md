# Admin Panel setup checklist — GitHub OAuth (no card)

কোনো secret, card detail, password, token, keystore chat/screenshot-এ দেবেন না। Zero Trust card checkout বন্ধ রাখুন। Current code is **not deployed**.

## A. GitHub OAuth App
- [ ] GitHub account `myovertimebd`-এ 2FA চালু আছে
- [ ] GitHub Settings → Developer settings → OAuth Apps → New OAuth App
- [ ] Homepage URL = temporary Worker origin for staging
- [ ] Callback URL = `<Worker origin>/auth/github/callback`
- [ ] Scope = `read:user` only
- [ ] Client ID copied only to Worker variable; Client Secret added directly to Worker Secrets (never chat)

## B. Cloudflare Worker Free
- [ ] Workers & Pages-এ Worker create/import (Workers Free; no paid plan)
- [ ] Static assets directory `public/`, binding `ASSETS`; `/auth/*` + `/api/*` Worker-first
- [ ] D1 database `myovertimebd-admin` create; `worker/schema.sql` run; binding `DB` configure
- [ ] Vars: `ADMIN_ORIGIN`, `GITHUB_CLIENT_ID`
- [ ] Secrets: `GITHUB_CLIENT_SECRET`, random 32+ character `SESSION_SECRET`
- [ ] If any payment-method/paid-plan prompt appears, stop—do not enter card; use GitHub-only manual workflow

## C. Security tests before production
- [ ] Unauthenticated API returns 401 and redirects user to GitHub sign-in
- [ ] Only immutable GitHub owner ID `356320811` can sign in
- [ ] OAuth state mismatch, wrong identity, expired/tampered session rejected
- [ ] Session cookie is Secure, HttpOnly, SameSite and expires
- [ ] Cross-origin mutation rejected; no wildcard CORS
- [ ] Owner can create drafts; approval response explicitly says `published: false`
- [ ] No personal salary/overtime/leave/PIN/name/device data sent to D1
- [ ] D1 audit events and backup/retention policy checked

## D. Production hostname and optional integrations
- [ ] Add custom domain `admin.myovertimebd.com` to Worker after staging tests
- [ ] Change `ADMIN_ORIGIN` and GitHub OAuth callback to production host; rerun auth tests
- [ ] CI/release approvals are separate; no automatic publishing
- [ ] Website/PWA deploy and rollback test
- [ ] APK install/update + backup/restore verification
- [ ] Play Store remains postponed unless owner later explicitly approves
- [ ] Analytics only after privacy notice, opt-in, and retention decision
- [ ] FCM only if requested and tested
