# My Overtime BD Admin — কার্ড ছাড়া নিরাপদ বাস্তবায়ন পরিকল্পনা

## সিদ্ধান্ত
Cloudflare Zero Trust Free checkout-এ payment method চাওয়ায় সেটি ব্যবহার করা হবে না। Admin login হবে **GitHub OAuth** দিয়ে, Cloudflare Workers Free Worker-এ; কোনো paid plan বা card লাগলে সঙ্গে সঙ্গে থামতে হবে। Owner GitHub numeric ID `356320811` (login `myovertimebd`) দিয়ে enforce করা হবে—পরিবর্তনশীল email নয়।

## বর্তমান অবস্থান
- Bengali responsive UI, Worker API scaffold ও D1 schema আছে.
- GitHub OAuth flow এখন লোকাল source-এ যোগ হয়েছে: random state cookie, GitHub identity lookup, immutable ID allowlist, 8-hour HMAC-signed Secure/HttpOnly session, exact-Origin mutation check.
- Worker tests: 8 pass; Node syntax checks pass.
- **এখনো live deploy নয়**: GitHub OAuth App, Cloudflare Worker/vars/secrets, D1 binding/migration, custom hostname, frontend login handling end-to-end setup বাকি.
- কোনো real analytics, APK/Play publishing বা notification সংযুক্ত নয়. Approval কেবল draft approval; deploy নয়.

## Architecture
1. Admin static HTML Worker static assets-এ serve হবে; `/auth/*` ও `/api/*` Worker-first.
2. `/auth/github` → GitHub consent → `/auth/github/callback`; server-side secret দিয়ে code exchange; exact numeric owner ID ছাড়া login denied.
3. GitHub access token persist হবে না. Session cookie Secure, HttpOnly, SameSite; HMAC signature; 8-hour expiration.
4. `/api/admin/*` same-origin; mutation-এর exact Origin validation. কোনো wildcard CORS নেই.
5. Cloudflare D1-এ aggregate analytics metadata, content/release drafts, audit log; salary/OT/leave/PIN/name/device records নয়.
6. Cloudflare Workers Free limits apply; no paid add-ons, no card entry, and no auto-publish.

## Setup sequence
1. Zero Trust checkout close; payment/card details দেবেন না.
2. GitHub Settings → Developer settings → OAuth Apps → New OAuth App. Homepage/callback origin প্রথমে Worker preview origin; callback `<origin>/auth/github/callback`; scope `read:user` only.
3. Workers & Pages-এ Free Worker create/import; `public/` assets; Worker `worker/index.js`; static assets binding `ASSETS`; `/auth/*` ও `/api/*` Worker-first.
4. D1 `myovertimebd-admin` create, `worker/schema.sql` apply, binding `DB` connect.
5. Nonsecret vars set: `ADMIN_ORIGIN`, `GITHUB_CLIENT_ID`. Secrets dashboard-এ directly set: `GITHUB_CLIENT_SECRET`, random 32+ character `SESSION_SECRET`; chat/repo-তে নয়.
6. Temporary Worker origin-এ test: unauth 401/login redirect, wrong GitHub ID denied, owner login allowed, expired/tampered cookie denied, CSRF mutation denied, draft unpublished. Then custom domain `admin.myovertimebd.com` attach; OAuth callback + `ADMIN_ORIGIN` production URL-এ পরিবর্তন করে retest.
7. Only after security tests: CI/release/content automation proposals; explicit owner confirmation ছাড়া production publish নয়.

## Optional features (separate consent/decision)
- Analytics: privacy notice, opt-in, retention limit, aggregate-only event contract before any app data is sent. No personal payroll record ever.
- Website content: draft → preview → QA → approval → deploy; rollback handle.
- APK: protected GitHub Actions signing secrets; key never in chat/repo; backup/install verification.
- Play Store: internal testing first; API/service account only if user later chooses; current Play submission remains postponed.
- Notifications: FCM setup only if requested; no claim of guaranteed background delivery.

## Secrets safety
Never request or send credit card, OAuth secret, session secret, Cloudflare API token, GitHub token, passwords, keystore, keystore password, or Google service-account JSON in chat/screenshots. Configure only in their provider's secret manager. If Cloudflare asks for a payment method during Worker setup, stop and use the GitHub-only manual workflow instead.
