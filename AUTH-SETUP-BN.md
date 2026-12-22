# GitHub + Email/Password owner sign-in update

এই update-এ GitHub OAuth fallback থাকবে, এবং owner email/password login যোগ হবে। Password Worker secret থেকে verify হয় PBKDF2-SHA256 (310,000 iterations) দিয়ে; plain password কোনো ফাইলে/D1-এ রাখা হয় না। UI logout-এর পর আর GitHub-এ নীরবে auto-login করবে না—sign-in পছন্দ করার gate দেখাবে। পাঁচটি ভুল password attempt হলে ওই requester 15 মিনিট lock হয়; rate-limit table-এ raw IP নয়, session-secret HMAC রাখা হয় এবং stale record 24 ঘণ্টায় মুছে যায়।

## Deploy-এর আগে যা করতে হবে
1. Worker code এখনো push/deploy কোরো না। প্রথমে D1 Console-এ নিচের migration SQL একবার চালাও:

```sql
CREATE TABLE IF NOT EXISTS auth_login_attempts (
  ip_hash TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);
```

2. Codespaces repository root terminal-এ চালাও:

```bash
node worker/tools/create-password-hash.mjs
```

Terminal-এ password hidden থাকবে। At least 14-character unique password ব্যবহার করো। Script থেকে আসা hash-টি secret—কোনো chat/screenshot-এ দিও না।

3. Cloudflare Worker → Settings → Variables and Secrets → Production-এ **Secret** হিসেবে যোগ করো:
   - `ADMIN_EMAIL` = `myovertimebd@gmail.com`
   - `ADMIN_PASSWORD_HASH` = script-এর output

GitHub OAuth secrets ও `SESSION_SECRET` রেখে দাও। Preview environment-এ কিছু সেট কোরো না। Secrets save করার সময় Cloudflare config-only version তৈরি করতে পারে; তারপর source push-এ একবার final code build হবে।

4. Bundle files repo-র একই relative path-এ overwrite করে check করো:

```bash
cmp index.html public/index.html
node --test worker/index.test.mjs
node --check worker/index.js
node --check worker/tools/create-password-hash.mjs
git diff --check
```

সব পাস হলে শুধু listed files commit/push করো. Green Cloudflare build হলে `/auth/me`-এ authenticated session দেখা, sign-out-এ login gate আসা, GitHub button দিয়ে ঢোকা, এবং email/password দিয়ে ঢোকা—এই চারটি যাচাই করো। Password/hash কোনো screenshot-এ থাকবে না।

## Bundle contents
- `index.html`, `public/index.html`
- `worker/index.js`, `worker/index.test.mjs`, `worker/schema.sql`
- `worker/migrations/0002-auth-login-attempts.sql`
- `worker/tools/create-password-hash.mjs`
- `README.md`
