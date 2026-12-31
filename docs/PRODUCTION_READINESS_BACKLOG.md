# BookYourPlay (BYP) — Production Readiness Backlog

> **Status:** Phase 0 Baseline Backlog (per approved Production Readiness Plan V3)  
> **Date:** 2026-12-30  
> **Companion Audit:** `docs/PRODUCTION_READINESS_AUDIT.md`  
> **Baseline:** `d:\turfbooking` `main @ cb081eb` | `d:\turfbookingapp` `main @ ac88b77`

---

## 1. Release Blockers (Must Complete Before Any Production Candidate)

### Phase 0.5 — Security Containment (COMPLETED on `chore/production-readiness`)
| ID | Task | Target Files | Status & Acceptance Criteria | Class |
|---|---|---|---|---|
| `BLK-01` | Remove owner/manager account creation & arbitrary email binding from venue team endpoint | `src/app/api/owner/venues/[id]/team/route.ts` | **IMPLEMENTED & TESTED** — `POST` restricted to `SUPER_ADMIN` only (`403` otherwise); rejects binding `SUPER_ADMIN`, `OWNER`, inactive, role-mismatched, or cross-owner accounts; password provisioning removed; `GET` remains read-only for authorized Owner/Manager | `REQUIRED` |
| `BLK-02` | Enforce auth-layer CSRF / Same-Origin check on cookie mutations (never bypass solely on Bearer header presence) | `src/lib/http.ts`, `src/lib/marketplace/auth-guard.ts`, `src/app/api/auth/{google,otp/request,phone/link,profile}/route.ts` | **IMPLEMENTED & TESTED** — `assertSameOrigin(req)` rejects missing/mismatched/invalid `Origin` (unless `Sec-Fetch-Site: same-origin`); enforced strictly when `authMode === "COOKIE"` on mutations; invalid Bearer returns `401` immediately with zero cookie fallback; premature top-level CSRF checks removed from Bearer-capable customer endpoints | `REQUIRED` |
| `BLK-03` | Phase 0.5 regression test suite | `tests/security-phase05.test.ts` | **IMPLEMENTED & TESTED** — 7 test suites passing covering owner/manager/staff `POST` blocks, cross-owner/`SUPER_ADMIN`/`OWNER`/unprovisioned/role-mismatch binds, valid multi-venue bind, cookie-only same/cross/missing/null/bad-protocol origins, valid Bearer no-origin, invalid/malformed Bearer + valid cookie -> `401`, mixed valid Bearer + cookie strict principal | `REQUIRED` |

### Phase 1 — Database Hardening & Real PostgreSQL Verification
| ID | Task | Target Files | Status & Acceptance Criteria | Class |
|---|---|---|---|---|
| `BLK-04` | Additive Drizzle migrations: `admin_users.{must_change_password,last_login_at,password_changed_at}`, `password_reset_tokens`, `webhook_events`, `refund_attempts`, `notification_logs`, composite indexes | `src/db/schema.ts`, `src/db/bootstrap.ts`, `drizzle/0005_production_readiness.sql`, `drizzle/rollback/0005_production_readiness_down.sql` | **IMPLEMENTED & PGLITE-TESTED** — additive forward + compensating rollback SQL created; real `postgres:16` execution pending CI runner (`psql`/`docker` unavailable locally) | `REQUIRED` |
| `BLK-05` | Real PostgreSQL `btree_gist` migration & 8-case concurrency test suite | `tests/concurrency-pg.test.ts` | **IMPLEMENTED — REAL PG EXECUTION PENDING CI** — runs when `TEST_REAL_POSTGRES_URL` points to `postgres:16` (skips cleanly locally) | `REQUIRED` |

### Phase 2 — Auth, QR Hardening & Fail-Closed Production Config (COMPLETED on `chore/production-readiness`)
| ID | Task | Target Files | Status & Acceptance Criteria | Class |
|---|---|---|---|---|
| `BLK-06` | Single-use SHA-256 hashed invite/reset tokens (`1h` reset / `24h` invite) + session revocation + forced `/portal/change-password` | `src/lib/admin-tokens.ts`, `/api/admin/owners/[id]/invite`, `/api/admin/staff/[id]/reset-password`, `/api/admin/auth/reset-password`, `/portal/change-password` | **IMPLEMENTED & TESTED** — zero plaintext temp passwords stored/logged; single-use atomic consumption; immediate session revocation; one-time setup link displayed once per Decision #9 | `REQUIRED` |
| `BLK-07` | Add rate limiting to `/api/auth/staff/login`, `/api/auth/refresh`, `/api/marketplace/quote`, `/api/admin/auth/login`, `/api/admin/auth/reset-password` | `src/lib/rate-limit.ts` + auth & quote routes | **IMPLEMENTED & TESTED** — Upstash Redis primary backend; `failClosed: true` in strict production without Postgres fallback (Decision #7) | `REQUIRED` |
| `BLK-08` | Fix `env.ts` & cookie `secure` Hyperdrive-only prod fail-closed checks + `wrangler.jsonc` env split | `src/lib/env.ts`, `src/lib/admin-auth.ts`, `src/lib/auth.ts`, `wrangler.jsonc` | **IMPLEMENTED & TESTED** — `APP_ENV`, `assertProductionConfig()`, `env.useSecureCookies`, `DEMO_OTP_*` & mock hard-disabled in production; `env.staging` & `env.production` split (no deploy) | `REQUIRED` |
| `BLK-09` | Harden `BYT1` QR check-in validation & atomic one-time consumption | `src/lib/marketplace/booking-lifecycle.ts`, `src/app/api/staff/bookings/[id]/check-in/route.ts`, `tests/security-phase2.test.ts` | **IMPLEMENTED & TESTED** — timing-safe HMAC; canonical `bookingCode` compare; venue binding; `[startAt - 30m, endAt + lateArrivalGraceMinutes]` window (Decision #8); atomic conditional `UPDATE ... RETURNING`; `CHECK_IN_QR` vs `CHECK_IN_MANUAL_FALLBACK` audit; zero raw QR sig logging | `REQUIRED` |
| `BLK-10` | Security headers & audit report | `next.config.ts`, `docs/SECURITY_AUDIT.md` | **IMPLEMENTED & TESTED** — `Permissions-Policy: camera=(self), microphone=(), geolocation=(self)`; `docs/SECURITY_AUDIT.md` written | `REQUIRED` |

### Phase 7 — Cashfree PG `2023-08-01` Payment, Webhook & Refund Integrity (COMPLETED on `chore/production-readiness`)
| ID | Task | Target Files | Status & Acceptance Criteria | Class |
|---|---|---|---|---|
| `BLK-11` | Composite webhook dedupe (`webhook_events`), `INR` currency check, exact amount check, out-of-order safety & late-capture refund queueing | `src/app/api/webhooks/cashfree/route.ts`, `tests/payments-webhooks.test.ts` | **IMPLEMENTED & TESTED** — uses real `2023-08-01` fields (no assumed `event_id`); duplicates return `200 { deduplicated: true }`; stale failures ignored; currency/amount mismatches blocked; late captures queue `refund_attempts`; never auto-approves | `REQUIRED` |
| `BLK-12` | Idempotent refund orchestrator (`refund_attempts`) + reconciliation sweep | `src/lib/cashfree.ts`, `src/app/api/internal/expire-holds/route.ts` | **IMPLEMENTED & TESTED** — deterministic `refund_id`, exponential retry backoff, non-fatal cron sweep, `REFUND_STATUS_WEBHOOK` reconciliation | `REQUIRED` |

### Phase 9 — Automated CI, Real PostgreSQL & Flutter API Contract Tests (IMPLEMENTED on `chore/production-readiness`)
| ID | Task | Target Files | Status & Acceptance Criteria | Class |
|---|---|---|---|---|
| `BLK-13` | GitHub Actions CI with `postgres:16`, `btree_gist`, typecheck, lint, audit, migrations, tests, build, `cf:build`, Playwright E2E | `.github/workflows/ci.yml`, `playwright.config.ts`, `tests/e2e/full-marketplace.spec.ts` | **IMPLEMENTED — REAL PG & CI EXECUTION PENDING** (`psql`/`docker` unavailable locally; CI fails if `concurrency-pg.test.ts` is skipped) | `REQUIRED` |
| `BLK-14` | Flutter API contract snapshot & test suite (Option B versioned snapshot per Decision #6) | `contracts/flutter-api-contract.v1.json`, `tests/flutter-api-contract.test.ts` | **IMPLEMENTED & TESTED** — 4/4 tests passing covering config, venues+quickSlots, `BYT1:` QR regex/verify, mobile role gates & `410 OTP_LOGIN_DISABLED` | `REQUIRED` |

---

## 2. High-Priority Portal & Operational Work (Phases 3–6, 8, 10)

| ID | Phase | Task | Acceptance Criteria | Class |
|---|---|---|---|---|
| `HI-01` | Phase 3 | Replace all 10 native `alert`/`confirm`/`prompt` dialogs with accessible modal components | Zero matches for `(window\.)?(confirm|prompt|alert)\(` across `src/` | `REQUIRED` |
| `HI-02` | Phase 3 | Complete Customer Website: `/bookings` tabs, countdowns, QR pass, receipt modal + ack, disputes, verified review, venue holidays/policies, `/account` | Full E2E customer journey passes on mobile & desktop | `REQUIRED` |
| `HI-03` | Phase 4 | Modularize Owner Portal (`src/components/portal/owner/`) + real KPI `GET /api/owner/dashboard` (gross vs collected separated) | Zero fabricated KPIs; cross-owner isolation tested | `REQUIRED` |
| `HI-04` | Phase 4 | Complete Owner venue ops (resources, packages, schedules, holidays, maintenance blocks, pricing history, policies — **no create-venue**), read-only team view, ledger & CSV exports | All updates respect platform caps & write audit logs | `REQUIRED` |
| `HI-05` | Phase 5 | Complete mobile-first Staff Portal (`src/components/portal/staff/`): venue/date switcher, Web QR scanner (`BarcodeDetector` + manual fallback), accessible check-in/collection/variance/no-show modals | Strict assigned-venue & permission enforcement | `REQUIRED` |
| `HI-06` | Phase 6 | Complete Super Admin Control Plane: `GET /api/admin/overview`, invite/reset UI, venue readiness gate (`PAUSED -> ACTIVE`), refund reconciliation queue, dispute resolution & manual ledger adjustments (reason required), validated policy editor, CSV exports | Incomplete venues cannot publish; all mutations audited | `REQUIRED` |
| `HI-07` | Phase 8 | Deduplicated `notification_logs` + non-transactional retry-safe dispatch + cron status visibility | **IMPLEMENTED & TESTED** — deterministic `dedupeKey` in `expire-holds` & `notifications.ts` | `REQUIRED` |
| `HI-08` | Phase 10 | Redacted JSON logger (`src/lib/logger.ts`), `X-Request-Id` in `src/proxy.ts`, split `/api/health` (liveness, no `razorpayMock` leak) & `/api/ready` (`503` on DB/Redis failure) | **IMPLEMENTED & TESTED** — `tests/reconcile-and-health.test.ts` passing | `REQUIRED` |
| `HI-09` | Phase 10 | Ledger reconciliation (`scripts/reconcile-ledger.ts`), `docs/PRODUCTION_RUNBOOK.md`, `docs/RELEASE_CHECKLIST.md`; backup restore rehearsal & load test pending real `postgres:16` host | **IMPLEMENTED & UNIT-TESTED** — real PG backup rehearsal & load test pending target host | `REQUIRED` |
| `HI-10` | Phase 1–2 | Enforce `limit <= 100` pagination caps across list/ledger/audit endpoints | Zero unbounded query endpoints | `REQUIRED` |
| `HI-11` | Phase 2 | Gate legacy routes (`/legacy`, `/api/availability`, `/api/quote`, `/api/bookings/*`, `/api/webhooks/razorpay`) behind `LEGACY_ROUTES_ENABLED=false` in prod (Decision #5) | **IMPLEMENTED & TESTED** — returns `410 LEGACY_ROUTE_DISABLED` when `APP_ENV=production` | `REQUIRED` |
| `HI-12` | Phase 2 | Apply approved Decisions #1–#4: `BR-01` (2% on total collected), `BR-03` (explicit `bookings.approve`), `BR-07` (forfeiture), `BR-08` (`<60m` skip both) | **IMPLEMENTED & TESTED** in `booking-lifecycle.ts`, `permissions.ts`, `security-phase2.test.ts`, `marketplace-lifecycle.test.ts` | `REQUIRED` |

---

## 3. Non-Blocking Enhancements

| ID | Task | Notes | Class |
|---|---|---|---|
| `ENH-01` | Add `html5-qrcode` fallback scanner for browsers lacking `BarcodeDetector` | Manual booking-code fallback already covers all devices | `OPTIONAL` |
| `ENH-02` | Clean remaining internal `GreenPitch` strings in dev secret defaults/labels (without breaking JWT issuer/audience, package IDs, or `BYT1:` QR) | Keep backward compatibility strictly | `RECOMMENDED` |
| `ENH-03` | Remove `'unsafe-eval'` from `next.config.ts` `script-src` in production builds | Verify Cashfree & Google GIS scripts still load | `RECOMMENDED` |
| `ENH-04` | Add Postgres-backed rate-limiter fallback alongside Upstash Redis | Protects rate limits even if Redis experiences transient outages | `OPTIONAL` |

---

## 4. External Dependencies (Required Before Live Launch)
- **Cashfree Live Merchant / KYC / Settlement Verification** + live `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET` (keep live payments **OFF** until commercially/legally verified).
- **SMS OTP Provider** (`MSG91` or `Twilio`) credentials replacing `SMS_PROVIDER="mock"`.
- **Upstash Redis** (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) for distributed Worker rate limiting.
- **Transactional Email Provider** (Resend / SES / SMTP) for automated Owner/Staff invite & password-reset delivery.
- **Firebase Admin Credentials** (`FCM_PROJECT_ID`, `FCM_SERVER_ACCESS_TOKEN`) for real push notifications.
- **Production Cloudflare Secrets** & authorization for Hyperdrive caching policy / env split deployment.

---

## 5. Exact Phase 0.5 Completion Criteria (All 7 Required)
1. Local branch `chore/production-readiness` created from verified `cb081eb` (**only after** Phase 0 sign-off).
2. `POST /api/owner/venues/[id]/team` returns `403` for `OWNER`, `MANAGER` (even with `staff.manage`), and `STAFF`, and rejects binding `SUPER_ADMIN`, `OWNER`, or cross-owner accounts.
3. Password provisioning completely removed from `src/app/api/owner/venues/[id]/team/route.ts`.
4. Auth-layer CSRF guard enforces `assertSameOrigin` strictly on cookie-authenticated mutations and **never** bypasses based solely on `Authorization: Bearer` header presence.
5. `tests/security-phase05.test.ts` passes all required cases (owner/manager creation, cross-owner bind, super-admin bind, cookie-only same/cross-origin, valid Bearer no-origin, invalid Bearer + valid cookie -> `401`, mixed valid Bearer + cookie).
6. `npm.cmd run typecheck`, `npm.cmd run lint`, and full existing `npm.cmd test` (60/60 + new Phase 0.5 tests) pass with zero failures.
7. Clean diff reviewed with zero secrets, zero unrequested behavioral changes, and zero pushes/deploys.
