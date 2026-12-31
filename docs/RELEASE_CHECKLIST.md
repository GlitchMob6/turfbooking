# BookYourPlay (BYP) — Production Release Checklist

> Do **NOT** flip `APP_ENV=production` or enable live Cashfree payments until **every** blocking gate below is verified with evidence.

## 1. Code, CI & Verification Gates
- [ ] `npm run typecheck` passes (0 errors)
- [ ] `npm run lint` passes (0 errors, 0 warnings)
- [ ] `npm audit --audit-level=high` reviewed (no unresolved critical/high vulnerabilities)
- [ ] Full Vitest suite passes (`npm test`) including:
  - [ ] `tests/security-phase05.test.ts` (team escalation + auth-layer CSRF)
  - [ ] `tests/security-phase2.test.ts` (reset tokens, QR hardening, approved BR rules, fail-closed env)
  - [ ] `tests/payments-webhooks.test.ts` (Cashfree `2023-08-01` composite dedupe, currency/amount, out-of-order, refunds, notifications)
  - [ ] `tests/flutter-api-contract.test.ts` (Option B `contracts/flutter-api-contract.v1.json`)
  - [ ] `tests/reconcile-and-health.test.ts` (redacted logger, `/api/health`, `/api/ready`, reconciliation)
- [ ] **Real PostgreSQL 16 CI job green** (`tests/concurrency-pg.test.ts` **NOT skipped**, `btree_gist` verified)
- [ ] `npm run build` and `npm run cf:build` succeed
- [ ] Playwright E2E suite executed & green against real PostgreSQL 16

## 2. Security & Fail-Closed Configuration Gates
- [ ] `APP_ENV=production` configured in production Worker
- [ ] `LEGACY_ROUTES_ENABLED=false` (verified `/api/quote` and `/legacy` return `410`/`404`)
- [ ] Production secrets set securely via Wrangler secrets (NOT committed to git):
  - [ ] `JWT_SECRET` (≥ 32 random chars)
  - [ ] `QR_SIGNING_SECRET` (≥ 24 random chars)
  - [ ] `AUTH_SECRET` (≥ 24 random chars)
  - [ ] `OTP_PEPPER` (≥ 24 random chars)
  - [ ] `CRON_SECRET` (≥ 16 random chars)
- [ ] `SMS_PROVIDER` is **NOT** `mock`; `DEMO_OTP_PHONE` & `DEMO_OTP_CODE` are **UNSET**
- [ ] `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN` configured and `/api/ready` reports `rateLimiter: "ok"`
- [ ] No hardcoded `DEV_*` fallback secrets or mock payment dialogs reachable in production

## 3. External Business & Payment Gates (Live Launch Blockers)
- [ ] Cashfree merchant onboarding, live KYC & settlement routing commercially/legally verified
- [ ] Live `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET` configured + `CASHFREE_ENV=PRODUCTION`
- [ ] Cashfree `2023-08-01` webhook URL configured for `PAYMENT_SUCCESS_WEBHOOK`, `PAYMENT_FAILED_WEBHOOK`, `REFUND_STATUS_WEBHOOK`
- [ ] Live SMS provider (`MSG91` or `Twilio`) tested with real delivery
- [ ] Transactional email provider configured (until then, Super Admin displays single-use setup link once)
- [ ] Firebase Admin (`FCM_*`) credentials configured if push notifications are required at launch

## 4. Database, Backup & Reconciliation Gates
- [ ] Verified `pg_dump` backup completed before migration
- [ ] Backup restore rehearsal completed on isolated `postgres:16` with measured RTO recorded
- [ ] Forward migration `drizzle/0005_production_readiness.sql` applied cleanly
- [ ] `npx tsx scripts/reconcile-ledger.ts --json` reports `ok: true, issueCount: 0`

## 5. Post-Deploy Smoke Test
- [ ] `GET /api/health` returns `200 { status: "ok" }` (no mock flags exposed)
- [ ] `GET /api/ready` returns `200 { status: "ready" }`
- [ ] `GET /api/config` returns `brandName: "BookYourPlay"`, `shortName: "BYP"`, `platformCommissionPercent: 2`
- [ ] Guest discovery `/` loads with zero console errors
- [ ] `POST /api/auth/otp/verify` returns `410 OTP_LOGIN_DISABLED`
- [ ] Rollback target Cloudflare Worker Version ID recorded prior to deploy
