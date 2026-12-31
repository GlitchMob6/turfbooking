# BookYourPlay (BYP) — Production Readiness Audit (Phase 0 Baseline)

> **Status:** Read-Only Phase 0 Baseline Audit (per approved Production Readiness Plan V3)  
> **Date:** 2026-12-30  
> **Primary Scope:** Four Web Portals in `d:\turfbooking` (Customer Website, Venue Owner Portal, Ground Staff Portal, Super Admin Portal)  
> **Companion Scope:** Flutter Android client in `d:\turfbookingapp` (API compatibility & `BYT1:` QR protocol preserved)  
> **Verified Repository Baselines (Clean Working Trees, Zero Branches Created):**
> - `d:\turfbooking` — branch `main`, HEAD `cb081eb`, working tree **clean**
> - `d:\turfbookingapp` — branch `main`, HEAD `ac88b77`, working tree **clean**
>
> **Audit Counts (Direct Static Inspection):**
> - Web pages (`src/app/**/page.tsx`): **18**
> - API route handlers (`src/app/api/**/route.ts`): **78** (**54** contain mutation methods `POST`/`PUT`/`PATCH`/`DELETE`)
> - Mutation route files missing `assertSameOrigin`: **36 / 54**
> - Mutation route files missing `checkRateLimit`: **48 / 54**
> - Native browser dialogs (`alert`/`confirm`/`prompt`): **10 occurrences** across 5 files
> - Drizzle SQL migrations (`drizzle/`): **4** (`0001_gist_and_indexes.sql` .. `0004_phase3_auth_and_cashfree.sql`)
> - Backend test files (`tests/`): **14** (last recorded run: 60/60 passed; not re-executed in read-only Phase 0)
> - CI workflows (`.github/workflows/`): **MISSING**

---

## 1. Classification Legend

| Status | Meaning |
|---|---|
| `COMPLETE` | Implemented end-to-end with adequate automated verification |
| `PARTIAL` | Core implementation exists, but workflow, hardening, or tests are incomplete |
| `MISSING` | No meaningful implementation exists |
| `BROKEN` | Existing implementation has a verified defect, security flaw, or violates business rules |
| `UNVERIFIED` | Source exists, but behavior has not been demonstrated against target environment (e.g., real PostgreSQL 16 / live gateway) |

V3 Change Classification: `REQUIRED` | `RECOMMENDED` | `OPTIONAL` | `REQUIRES MY APPROVAL`

---

## 2. Area-by-Area Audit Matrix (A–P)

### A. Customer Website
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Discovery & venue browsing | `PARTIAL` | `src/app/page.tsx`, `src/components/marketplace/DiscoveryClient.tsx`, `GET /api/venues`, `GET /api/config` | `venues`, `venue_packages`, `venue_resources`, `platform_policies` | `tests/marketplace-api.test.ts` | No pagination cap proof; verify all filter combinations (amenities, rating, distance, availability) & map view | MEDIUM | Add `limit <= 100`, configurable filter parity, error/empty states | Guest browses/filters/sorts without login; empty/error states render cleanly | `REQUIRED` |
| Venue detail, schedules, pricing & quote | `PARTIAL` | `src/app/venues/[idOrSlug]/page.tsx`, `VenueDetailClient.tsx`, `GET /api/venues/[idOrSlug]`, `GET /api/venues/[idOrSlug]/availability`, `POST /api/marketplace/quote` | `venues`, `venue_schedules`, `venue_closures`, `pricing_rules`, `venue_packages` | `tests/pricing.test.ts`, `tests/time.test.ts` | Holidays/closures visibility & cancellation policy table need full UI completeness; quote lacks rate limit | MEDIUM | Render venue closures/holidays, cancellation tier table; rate-limit quote | Accurate server-side quote & effective slot rates in venue timezone | `REQUIRED` |
| Checkout & booking request | `PARTIAL` | `src/app/checkout/page.tsx`, `CheckoutClient.tsx`, `POST /api/marketplace/bookings`, `POST /api/marketplace/bookings/[id]/verify-payment`, `mock-pay` | `marketplace_bookings`, `resource_allocations`, `financial_ledger` | `tests/checkout-payment.test.ts` | Missing CSRF on booking mutations; live Cashfree merchant/settlement unverified | HIGH | Phase 0.5 CSRF + Phase 7 webhook hardening; keep live payments disabled | Request -> payment -> `PENDING_APPROVAL` (never auto-approved) | `REQUIRED` |
| Customer bookings, receipts, disputes, reviews & account | `PARTIAL` | `src/app/bookings/page.tsx`, `/api/marketplace/bookings/[id]/{cancel,confirm-attendance,receipt/acknowledge,disputes,review}`, `/api/auth/account` | `marketplace_bookings`, `receipts`, `disputes`, `reviews`, `users`, `sessions` | `tests/marketplace-lifecycle.test.ts`, `tests/marketplace-phase3.test.ts` | Native `confirm()` at `src/app/bookings/page.tsx:91`; dedicated `/account` management & tabbed `/bookings` (`Pending`/`Upcoming`/`Past`/`Cancelled`) incomplete | MEDIUM | Replace native dialogs with accessible modals; complete tabs, receipt modal, dispute & review UX, `/account` | Full self-service lifecycle with zero native dialogs | `REQUIRED` |

### B. Venue Owner Portal
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Owner dashboard & KPIs | `PARTIAL` | `src/app/portal/owner/page.tsx`, `OwnerPortalClient.tsx`, `GET /api/owner/finance` | `marketplace_bookings`, `financial_ledger`, `commission_ledger` | Partial | No dedicated `GET /api/owner/dashboard` KPI summary separating gross booking value from actual collected revenue | MEDIUM | Add real-data KPI dashboard endpoint & UI | All counts/revenue/commission figures match ledger strictly; zero fabricated stats | `REQUIRED` |
| Venue, ground, package, schedule, holiday & pricing management | `PARTIAL` | `/api/owner/venues/[id]/{resources,packages,schedules,pricing}` | `venues`, `venue_resources`, `venue_packages`, `venue_schedules`, `venue_closures`, `pricing_rules` | `tests/marketplace-rbac.test.ts` | Missing CSRF; incomplete UI for holidays/maintenance blocks, pricing history view, photos/amenities & policy editing; must forbid venue creation | MEDIUM | Modularize `src/components/portal/owner/`; complete CRUD within platform bounds; add pricing history read | Owner edits owned venues only; cannot register new venues or bypass platform caps | `REQUIRED` |
| Booking approval inbox | `PARTIAL` | `OwnerPortalClient.tsx`, `POST /api/owner/bookings/[id]/{approve,reject}` | `marketplace_bookings`, `resource_allocations`, `financial_ledger` | `tests/marketplace-lifecycle.test.ts` | Native `window.prompt()`/`window.confirm()` (`OwnerPortalClient.tsx:259,312,324,334,370`); missing CSRF; expired approval UX needs countdown & lock | MEDIUM | Accessible modals; countdown timer; enforce server expiry check | Expired requests cannot be approved; rejection triggers 100% refund queue | `REQUIRED` |
| **Team management (`team/route.ts`)** | **`BROKEN`** | `src/app/api/owner/venues/[id]/team/route.ts:57-114` | `admin_users`, `role_assignments`, `audit_logs` | Missing regression test | **CRITICAL:** `OWNER`/`MANAGER` (`staff.manage`) can create `admin_users` with passwords AND silently bind **any** existing `admin_users` email (including `SUPER_ADMIN` or another Owner) | **CRITICAL** | **Phase 0.5:** Restrict `POST` to `SUPER_ADMIN` only; remove password provisioning; forbid binding `SUPER_ADMIN`/`OWNER`/cross-owner accounts; make `GET` read-only for Owner/Manager | `OWNER`/`MANAGER`/`STAFF` receive `403`; zero cross-owner or `SUPER_ADMIN` binding possible | `REQUIRED` |
| Financial statements & exports | `PARTIAL` | `GET /api/owner/finance` | `financial_ledger`, `commission_ledger`, `settlements` | Partial | No CSV export; commission basis ambiguity (`BR-01`) | HIGH | Add export endpoint; reflect approved `BR-01` basis clearly | No cross-owner leakage; gross vs collected vs commission clearly separated | `REQUIRED` |

### C. Ground Staff Portal
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Staff dashboard & venue/date switcher | `PARTIAL` | `src/app/portal/staff/page.tsx`, `GET /api/staff/me`, `GET /api/staff/bookings` | `role_assignments`, `venues`, `marketplace_bookings` | `tests/marketplace-api.test.ts` | Needs fast mobile-first operational summary, multi-venue/date picker, and clear status counts | MEDIUM | Modularize `src/components/portal/staff/` for rapid ops | Works cleanly on mobile & desktop; scoped strictly to assigned venues | `REQUIRED` |
| **QR scan & check-in** | **`BROKEN`** | `src/lib/marketplace/qr.ts`, `POST /api/staff/bookings/[id]/check-in`, `POST /api/staff/bookings/lookup` | `marketplace_bookings`, `audit_logs` | Missing QR security tests | `check-in/route.ts:7-20` ignores `qrPayload`, omits canonical `bookingCode` & check-in window/expiry validation, and does not audit `QR` vs `MANUAL`. `next.config.ts:24` blocks `camera=()` | **HIGH** | Phase 2: validate `BYT1:<bookingCode>:<sig12>` (timing-safe), venue binding, check-in window, atomic conditional `UPDATE ... RETURNING` (no `UPDATE ... FOR UPDATE`), audit `CHECK_IN_QR` vs `CHECK_IN_MANUAL_FALLBACK`, set `Permissions-Policy: camera=(self)` | Invalid sig, wrong venue, expired, too-early & concurrent duplicate scans all fail safely; 1 of 2 concurrent scans wins | `REQUIRED` |
| Completion, collection, variance & no-show | `PARTIAL` | `POST /api/staff/bookings/[id]/{complete,no-show}` | `marketplace_bookings`, `financial_ledger`, `commission_ledger`, `receipts` | `tests/marketplace-lifecycle.test.ts` | Missing CSRF; native `prompt()`/`confirm()` when shared via `OwnerPortalClient.tsx`; permission bypass for `bookings.approve` (`permissions.ts:189-192`) pending Decision #2 | HIGH | Accessible collection/variance/no-show modals; enforce explicit RBAC per Decision #2 | Mandatory variance reason enforced; audit logged; no unauthorized actions | `REQUIRED` |

### D. Super Admin Portal
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Platform overview KPIs | `PARTIAL` | `src/app/admin/page.tsx`, `src/app/admin/marketplace/page.tsx`, `SuperAdminMarketplaceClient.tsx` | All core tables | Partial | Missing consolidated `GET /api/admin/overview` (customers, owners, venues active/paused, bookings by status, commission, refunds, open disputes, alerts) | MEDIUM | Add real-data overview API + dashboard cards | Every KPI reflects live DB queries with no hardcoded/demo values | `REQUIRED` |
| Owner & Staff provisioning / User DB | `PARTIAL` | `src/app/admin/staff/page.tsx`, `src/app/admin/users/page.tsx`, `/api/admin/{owners,staff,users}/*` | `admin_users`, `owners`, `role_assignments`, `users`, `sessions` | `tests/admin-users.test.ts` | No single-use invite/reset token flow (`password_reset_tokens` missing); native `window.confirm()` at `src/app/admin/staff/page.tsx:102`; missing CSRF on `/api/admin/owners*`, `/api/admin/venues*` | **HIGH** | Phase 2: single-use SHA-256 hashed tokens + `must_change_password` + session revocation; Phase 6: UI & accessible modals | Zero plaintext temporary passwords stored/logged; reset revokes all sessions | `REQUIRED` |
| Venue registration & readiness gate | `PARTIAL` | `/api/admin/venues`, `/api/admin/venues/[id]` | `venues`, `venue_resources`, `venue_packages`, `venue_schedules`, `pricing_rules` | Partial | No explicit readiness checklist gating `PAUSED -> ACTIVE` transition; missing CSRF | MEDIUM | Enforce server-side readiness checks (resources, packages, hours, valid pricing, location) | Incomplete venues cannot publish (`ACTIVE`) | `REQUIRED` |
| Disputes, refunds, ledger adjustments & policies | `PARTIAL` | `/api/admin/disputes/[id]/resolve`, `/api/admin/owners/[id]/commission-settlements`, `/api/admin/platform-policies` | `disputes`, `financial_ledger`, `commission_ledger`, `platform_policies` | Partial | Native `window.confirm`/`prompt` at `SuperAdminMarketplaceClient.tsx:231,249`; no refund reconciliation queue (`refund_attempts` missing); missing CSRF | HIGH | Phase 6/7: accessible dispute/adjustment modals, refund queue, validated policy editor, audit trail | All financial mutations transaction-safe, reason-required, audited | `REQUIRED` |

### E. Authentication & Authorization
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Dual auth (Cookie + Bearer JWT) & refresh rotation | `PARTIAL` | `src/lib/marketplace/auth-guard.ts`, `src/lib/marketplace/jwt.ts`, `src/lib/admin-auth.ts`, `POST /api/auth/refresh` | `sessions`, `users`, `admin_users` | `tests/marketplace-phase3.test.ts`, `tests/google-auth.test.ts` | `jwt.ts:355-368` already rejects invalid Bearer strictly (no cookie fallback), **but** `requireCustomerAuth`/`requireAdminActorAuth` do not enforce CSRF for `authMode === "COOKIE"`. `admin-auth.ts:59,70` ties cookie `secure` flag to `env.hasExternalPostgres` (`DATABASE_URL`), risking `secure=false` on Hyperdrive-only Workers | **HIGH** | Phase 0.5: enforce auth-layer CSRF when `authMode === "COOKIE"`. Phase 2: set cookie `secure` properly in prod Workers regardless of `DATABASE_URL` | Cookie CSRF enforced; invalid Bearer returns `401` even with valid cookie; prod cookies always `Secure; HttpOnly; SameSite=Strict` | `REQUIRED` |
| Staff login rate limiting | **`BROKEN`** | `src/app/api/auth/staff/login/route.ts:19-108` | `admin_users`, `sessions` | Missing brute-force test | **No `checkRateLimit()` call** (unlike `/api/admin/auth/login`); relies only on per-account 5-attempt lockout (vulnerable to email enumeration/spray) | **HIGH** | Add IP + email rate limiting; keep lockout; audit failures | Rapid credential stuffing throttled with `429` | `REQUIRED` |
| OTP verify & refresh rate limiting | **`BROKEN`** | `src/app/api/auth/otp/verify/route.ts`, `src/app/api/auth/refresh/route.ts` | `otp_challenges`, `sessions` | Missing brute-force test | Neither endpoint invokes `checkRateLimit()` or `assertSameOrigin()` | **HIGH** | Add distributed rate limiting & auth-layer CSRF | OTP brute-forcing blocked at API layer | `REQUIRED` |
| Password reset / invite tokens & session revocation | `MISSING` | N/A | Needs `password_reset_tokens` & `admin_users.must_change_password` | None | No single-use invite/reset flow or forced first-login password change | **HIGH** | Phase 1 schema + Phase 2 endpoints + `/portal/change-password` | Tokens single-use, hashed, expiring (`1h`/`24h`), revoke all active sessions | `REQUIRED` |
| Role isolation & implicit `STAFF` approval | `PARTIAL` | `src/lib/marketplace/permissions.ts:189-192` | `role_assignments`, `owners`, `venues` | `tests/marketplace-rbac.test.ts` | Implicit `STAFF` `bookings.approve` grant when `bookings.view` exists conflicts with `docs/PRD.md:104` (Decision #2) | HIGH | Reconcile per Decision #2 (`OWNER`/`MANAGER` only vs explicit opt-in `STAFF` grant) | Strict server-side RBAC matches approved policy | `REQUIRES MY APPROVAL` |

### F. Booking Engine & Concurrency
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Atomic physical resource locking (`btree_gist`) | `UNVERIFIED` | `drizzle/0001_gist_and_indexes.sql`, `drizzle/0002_marketplace_foundation.sql`, `src/lib/marketplace/booking-lifecycle.ts` | `resource_allocations`, `marketplace_bookings` | `tests/concurrency.test.ts`, `tests/marketplace-allocation.test.ts` (PGlite-focused) | **Not verified in CI on real `postgres:16`** (PGlite cannot be the sole authority for exclusion constraints & multi-connection races) | **HIGH** | Phase 1: run all 8 concurrency combinations on real `postgres:16` service container in CI | Zero overlapping allocations across `A vs A`, `A vs Whole`, multi-ground, checkout, approve/pay, expired hold, cross-customer, QR race | `REQUIRED` |
| Attendance reminders & auto-cancel (`BR-06`/`BR-07`/`BR-08`) | `PARTIAL` | `src/lib/marketplace/booking-lifecycle.ts:1095-1208` | `marketplace_bookings`, `financial_ledger`, `resource_allocations` | `tests/marketplace-lifecycle.test.ts` | Line 1122 filters `skipAttendanceReminders = false`, causing `<60m` bookings to skip **both** reminders and 5m auto-cancel (`BR-08`). Line 1157 forfeits paid fee (`BR-07`) — awaiting sign-off | HIGH | Resolve Decisions #3 & #4; add 59m/60m/61m boundary tests | Behavior matches approved BR matrix with boundary coverage | `REQUIRES MY APPROVAL` |

### G. Database & Migrations
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Drizzle schema & additive migrations | `PARTIAL` | `drizzle/0001..0004`, `src/db/schema.ts` | All tables | None in CI | Missing tables: `password_reset_tokens`, `webhook_events`, `refund_attempts`, `notification_logs`; missing `admin_users.{must_change_password,last_login_at,password_changed_at}`; missing composite query indexes | HIGH | Phase 1 additive migrations tested forward + compensating rollback on real `postgres:16` | Clean migration from empty DB & baseline snapshot; zero destructive resets | `REQUIRED` |

### H. Payments & Refunds (Cashfree PG `2023-08-01`)
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Webhook signature, dedupe, currency & amount checks | `PARTIAL` | `src/app/api/webhooks/cashfree/route.ts:17-79`, `src/lib/cashfree.ts` | `marketplace_bookings`, `financial_ledger` | `tests/checkout-payment.test.ts` | **Verified Cashfree `2023-08-01` fact:** NO generic `event_id` exists; headers are `x-webhook-{timestamp,signature,attempt}` and `data.payment.cf_payment_id` is a string. Route lacks persistent `webhook_events` composite dedupe, `payment_currency === "INR"` check, exact `paidAmountPaise === reservationFeePaise` check, and explicit stale-failure guard | **HIGH** | Phase 7: composite SHA-256 `dedupe_key`, currency/amount checks, out-of-order safety, late-capture refund queue; keep live payments **off** until merchant verification | Duplicate/out-of-order/mismatch/late-capture tests all pass with zero duplicate ledger rows | `REQUIRED` |
| Refund creation & reconciliation | `PARTIAL` | `src/lib/cashfree.ts`, `src/lib/marketplace/booking-lifecycle.ts` | `financial_ledger` | Partial | No `refund_attempts` state machine, deterministic `refund_id` tracking, retry backoff, or periodic status reconciliation | **HIGH** | Phase 1 table + Phase 7 idempotent refund orchestrator & reconciliation sweep | Transient refund failures retried & observable by Super Admin | `REQUIRED` |
| Legacy Razorpay webhook & routes | `PARTIAL` | `src/app/api/webhooks/razorpay/route.ts`, `/legacy`, `/api/bookings/*`, `/api/quote`, `/api/availability` | Legacy tables | None | Still mounted without CSRF (`razorpay` webhook, `/api/quote`) and leaked in `/api/health` (`razorpayMock`) | MEDIUM | Gate behind `LEGACY_ROUTES_ENABLED="false"` in prod or remove (Decision #5) | Unreachable in prod unless explicitly authorized | `REQUIRES MY APPROVAL` |

### I. Notifications & Background Jobs
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Cron sweep (`expire-holds`) & push dispatch | `PARTIAL` | `src/app/api/internal/expire-holds/route.ts`, `src/lib/marketplace/notifications.ts`, `wrangler.jsonc:17-21` | `marketplace_bookings`, `device_tokens` | `tests/marketplace-notifications.test.ts` | No `notification_logs` dedupe table (retries can send duplicate pushes); no cron heartbeat/failure alerting; FCM creds external dependency | MEDIUM | Phase 1 `notification_logs` + Phase 8 idempotent non-transactional dispatch + cron status logging | Failed notification never rolls back booking; retries never duplicate sends | `REQUIRED` |

### J. Financial Ledgers & Settlements
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Commission calculation & ledger reconciliation | `PARTIAL` | `src/lib/marketplace/booking-lifecycle.ts:1372-1388`, `src/lib/marketplace/pricing.ts:94-100` | `financial_ledger`, `commission_ledger`, `settlements` | `tests/pricing.test.ts` | **`BR-01` ambiguity:** currently charges 2% on `actualCollectedPaise` at venue (excludes online advance `reservationFeePaise`); no automated reconciliation script (`scripts/reconcile-ledger.ts`) | **HIGH** | Obtain Decision #1; build reconciliation script in Phase 10 | Reconciliation confirms 0 drift between bookings, collections, refunds & commission | `REQUIRES MY APPROVAL` |

### K. Security & Privacy
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| CSRF / Same-Origin enforcement | **`BROKEN`** | `src/lib/http.ts:48-64`, 36 mutation routes (Section 4) | N/A | None | `assertSameOrigin()` returns silently when `Origin` or `host` is missing; **36/54** mutation routes do not call it | **CRITICAL** | Phase 0.5: enforce strictly inside auth layer when `authMode === "COOKIE"` (never bypass merely on Bearer header presence) | 5-case CSRF regression matrix passes in `tests/security-phase05.test.ts` | `REQUIRED` |
| Fail-closed prod config & secret fallbacks | **`BROKEN`** | `src/lib/env.ts:40-81`, `wrangler.jsonc:22-31` | N/A | None | Secret getters check `isProd && (process.env.DATABASE_URL || process.env.CLOUDFLARE_BUILD === "1")`, risking silent `DEV_*` fallback on Hyperdrive-only Workers if `DATABASE_URL` is unset. `wrangler.jsonc` single env contains `SMS_PROVIDER="mock"`, `DEMO_OTP_*`, `CASHFREE_ENV="SANDBOX"` | **CRITICAL** | Phase 2: explicit `APP_ENV`, fail closed in prod if secrets missing or mock/demo flags set; split `env.staging` / `env.production` | Prod startup fails hard if any secret missing or sandbox/mock flag present | `REQUIRED` |
| Distributed rate limiting | **`BROKEN`** | `src/lib/rate-limit.ts:32-72` | N/A | None | Silent fallback to per-isolate `memoryBuckets` when Redis is unconfigured (ineffective on distributed Cloudflare Workers) | **HIGH** | Provision Upstash Redis (external) + optional Postgres fallback (Decision #7) | Multi-isolate rate limits enforced accurately | `REQUIRES MY APPROVAL` |
| CSP & Permissions-Policy headers | `PARTIAL` | `next.config.ts:6-27` | N/A | None | `Permissions-Policy: camera=()` blocks Web QR scanner; `script-src` includes `'unsafe-eval'` | MEDIUM | Phase 2: set `camera=(self)` (`REQUIRED`); remove `'unsafe-eval'` in prod (`RECOMMENDED`) | Web QR scanner works; strict CSP verified | `REQUIRED` |
| Data retention & privacy review | `UNVERIFIED` | `src/lib/marketplace/auth-guard.ts:138-245` | `users`, `marketplace_bookings`, `sessions`, `audit_logs` | `tests/admin-users.test.ts` | Account deletion anonymization exists, but no formal PII inventory, retention windows, or backup purge documentation | MEDIUM | Phase 10 privacy/retention review aligned with DPDP / Play policy | Documented retention matrix & backup purge SLA | `REQUIRED` |

### L. Performance & Scalability
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Query indexing, pagination & caching | `PARTIAL` | `src/db/index.ts`, `src/app/api/venues/route.ts`, `scripts/load-test.mjs` | `marketplace_bookings`, `financial_ledger`, `audit_logs` | No recorded p50/p95/p99 baseline | Missing composite indexes; unbounded queries risk on ledger/audit/booking lists; no recorded load test results on target env | MEDIUM | Phase 1 composite indexes + `limit <= 100` caps; Phase 10 load-test measurements (p50/p95/p99) | No unbounded lists; baseline metrics recorded against real PG | `REQUIRED` |

### M. Testing & CI/CD
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| GitHub Actions CI + Real PostgreSQL 16 | `MISSING` | `.github/workflows/ci.yml` (missing) | N/A | Local Vitest only (PGlite) | Zero automated CI; no real `postgres:16` service container; no Playwright E2E; no `npm audit` gate | **HIGH** | Phase 9: `.github/workflows/ci.yml` with `postgres:16`, migrations, concurrency, unit/integration, build, `cf:build`, E2E | Every PR runs full green real-PG + build + security pipeline | `REQUIRED` |
| Flutter API contract tests | `MISSING` | Needs `contracts/flutter-api-contract.v1.json` and/or pinned cross-repo checkout | N/A | None | `flutter analyze`/`test` alone do not prove backend compatibility | **HIGH** | Option B (`REQUIRED` snapshot in `turfbooking`) + optional Option A (Decision #6) | Contract tests fail CI on breaking DTO/auth/`BYT1` changes | `REQUIRED` |

### N. Deployment & Infrastructure
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Cloudflare Worker env separation & runbook | `PARTIAL` | `wrangler.jsonc`, `scripts/cf-build.mjs` | Hyperdrive `byt-pg` | Manual deploy only | Single default `wrangler.jsonc` env mixes sandbox defaults; no documented backup/restore or rollback rehearsal | **HIGH** | Phase 2 env split + Phase 10 backup restore & migration recovery rehearsals | Staging/prod separated; tested RTO & rollback procedure documented | `REQUIRED` |

### O. Monitoring & Recovery
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Structured logging, request IDs & readiness | `PARTIAL` | `src/app/api/health/route.ts`, `src/lib/http.ts:31` | N/A | None | Uses raw `console.error`; no `X-Request-Id` correlation; `/api/health` leaks `razorpayMock` and does not ping Redis or separate liveness vs readiness | MEDIUM | Phase 10: redacted JSON logger, `X-Request-Id`, `/api/health` + `/api/ready`, alerting thresholds | Zero secrets/PII in logs; `/api/ready` returns `503` on dependency failure | `REQUIRED` |

### P. Documentation
| Feature | Status | Source Files / Endpoints | DB Tables | Tests | Missing / Defect | Risk | Remediation | Acceptance Criteria | V3 Class |
|---|---|---|---|---|---|---|---|---|---|
| Repo docs & branding consistency | `PARTIAL` | `d:\turfbooking` has **no `docs/`** dir before this Phase 0 audit | N/A | N/A | Contradictory `GreenPitch`/`Bookyourplace`/`BYT` strings remain (e.g., `DEV_AUTH_SECRET`, `admin/login` labels); missing `SECURITY_AUDIT.md`, `PRODUCTION_RUNBOOK.md`, `RELEASE_CHECKLIST.md` | LOW | Sync docs in Phases 2 & 10; keep internal package/JWT/`BYT1` IDs intact for compatibility | Clean customer-facing `BookYourPlay` (`BYP`) + accurate ops docs | `REQUIRED` |

---

## 3. Business-Rules Regression Matrix (`BR-01`–`BR-10`)

| ID | Rule | Verified Source Fact | Verified PRD Fact (`d:\turfbookingapp\docs\PRD.md`) | Ambiguity / Conflict | V3 Classification |
|---|---|---|---|---|---|
| `BR-01` | Platform commission (**2%**) | `src/lib/marketplace/booking-lifecycle.ts:1372-1388` calls `computeCommissionPaise(params.actualCollectedPaise, owner.commissionRateBps ?? 200)` (`Math.round`). `actualCollectedPaise` is only the **venue balance**, excluding online `reservationFeePaise`! | Line 32: *"2% platform commission on actual collected amounts"*; line 42 forbids assuming auto-deduction from customer payments. | On ₹1,200 total (₹200 online advance + ₹1,000 venue), current code charges 2% on ₹1,000 (₹20) rather than ₹1,200 (₹24). Rounding, refund clawback & dispute adjustment rules need sign-off. | **`REQUIRES MY APPROVAL` (Decision #1)** |
| `BR-02` | Reservation fee modes | Supports `MANDATORY`, `OPTIONAL`, `NONE`; paid fee deducted from `remainingDuePaise`. | Matches §6 (`remaining = final - feePaid`). | None. | `REQUIRED` |
| `BR-03` | Mandatory manual approval | Captures move strictly to `PENDING_APPROVAL`, never `APPROVED`. | Matches §5. | **Role conflict:** PRD line 104 restricts approval to Owner/Manager; `src/lib/marketplace/permissions.ts:189-192` implicitly grants `bookings.approve` to any assigned `STAFF` with `bookings.view`. | **`REQUIRES MY APPROVAL` (Decision #2)** |
| `BR-04` | 100% reservation-fee refunds | `PENDING_APPROVAL` cancel, `REJECTED`, `APPROVAL_EXPIRED`, `CANCELLED_BY_VENUE`, and late captures queue `REFUND_PENDING` (100%). | Matches §8. | Missing persistent `refund_attempts` retry/reconciliation worker. | `REQUIRED` |
| `BR-05` | Customer cancellation tiers | `>24h: 100%`, `4–24h: 50%`, `<4h: 0%` with customer-protective `Math.max(platformPct, venuePct)`. | Matches §8 (lines 175–189). | Add exact boundary tests (`24.00h`/`24.01h`, `4.00h`/`3.99h`). | `REQUIRED` |
| `BR-06` | Attendance reminders | `booking-lifecycle.ts:1100-1208` sends 1st reminder at `30m` and final at `10m`. | Matches §7 (lines 164–165). | Lacks `notification_logs` deduplication. | `REQUIRED` |
| `BR-07` | Attendance auto-cancel (`5m` before start) | `booking-lifecycle.ts:1155-1182` releases locks and records `FEE_FORFEITED` (`reservationFeeStatus: "FORFEITED"`) when paid; distinct from `APPROVAL_EXPIRED` (100% refund). | Lines 169 & 188 state *"forfeited per disclosed terms"* / *"0% (forfeited)"*. | Forfeiture vs refund requires explicit business approval before live payments. | **`REQUIRES MY APPROVAL` (Decision #3)** |
| `BR-08` | Short-lead bookings (`< 60m`) | `booking-lifecycle.ts:1122-1126` filters `.where(eq(marketplaceBookings.skipAttendanceReminders, false))`, so `<60m` bookings currently skip **both** reminders AND 5m auto-cancel! | Line 167 says *"skip the attendance-confirmation reminder sequence. Does NOT bypass mandatory Owner/Manager approval."* Does not explicitly exempt auto-cancel. | Confirm whether `<60m` still auto-cancels at 5m. Add 59m, 60m, 61m boundary tests. | **`REQUIRES MY APPROVAL` (Decision #4)** |
| `BR-09` | Venue timezone authority | Operating hours, slots, windows & `businessDate` use `venue.timezone` (default `Asia/Kolkata`). | Matches PRD & `AGENTS.md`. | Add overnight (`05:00 -> 01:00`) & non-IST tests. | `REQUIRED` |
| `BR-10` | Centralized onboarding | **`BROKEN`** in `src/app/api/owner/venues/[id]/team/route.ts:57-114`. | Mandate §2.2 forbids owner-side staff/account creation. | Fix first in **Phase 0.5**. | `REQUIRED` |

---

## 4. Exact Static Scan Inventories (Verified Read-Only)

### 4.1 Mutation Route Files Missing `assertSameOrigin` (36 / 54)
1. `src/app/api/admin/disputes/[id]/resolve/route.ts` `[POST]` — `requireAdminActorAuth`
2. `src/app/api/admin/maps/resolve/route.ts` `[POST]` — `requireAdminActorAuth`
3. `src/app/api/admin/owners/[id]/commission-settlements/route.ts` `[POST]` — `requireAdminActorAuth`
4. `src/app/api/admin/owners/[id]/route.ts` `[PATCH,DELETE]` — `requireAdminActorAuth`
5. `src/app/api/admin/owners/route.ts` `[GET,POST]` — `requireAdminActorAuth`
6. `src/app/api/admin/platform-policies/route.ts` `[GET,PUT]` — `requireAdminActorAuth`
7. `src/app/api/admin/venues/[id]/route.ts` `[GET,PATCH,DELETE]` — `requireAdminActorAuth`
8. `src/app/api/admin/venues/route.ts` `[GET,POST]` — `requireAdminActorAuth`
9. `src/app/api/auth/account/route.ts` `[DELETE]` — `requireCustomerAuth`
10. `src/app/api/auth/otp/verify/route.ts` `[POST]` — unauthenticated (needs rate limit + CSRF)
11. `src/app/api/auth/refresh/route.ts` `[POST]` — token-based (needs rate limit + strict Origin if cookie used)
12. `src/app/api/auth/staff/login/route.ts` `[POST]` — unauthenticated (needs rate limit + lockout)
13. `src/app/api/devices/token/route.ts` `[POST,DELETE]` — dual-auth check needed
14. `src/app/api/marketplace/bookings/[id]/cancel/route.ts` `[POST]` — `requireCustomerAuth`
15. `src/app/api/marketplace/bookings/[id]/confirm-attendance/route.ts` `[POST]` — `requireCustomerAuth`
16. `src/app/api/marketplace/bookings/[id]/disputes/route.ts` `[POST]` — `requireCustomerAuth`
17. `src/app/api/marketplace/bookings/[id]/mock-pay/route.ts` `[POST]` — `requireCustomerAuth`
18. `src/app/api/marketplace/bookings/[id]/receipt/acknowledge/route.ts` `[POST]` — `requireCustomerAuth`
19. `src/app/api/marketplace/bookings/[id]/review/route.ts` `[POST]` — `requireCustomerAuth`
20. `src/app/api/marketplace/bookings/[id]/verify-payment/route.ts` `[POST]` — `requireCustomerAuth`
21. `src/app/api/marketplace/bookings/route.ts` `[GET,POST]` — `requireCustomerAuth`
22. `src/app/api/marketplace/quote/route.ts` `[POST]` — public quote (needs rate limit)
23. `src/app/api/owner/bookings/[id]/approve/route.ts` `[POST]` — `requireAdminActorAuth`
24. `src/app/api/owner/bookings/[id]/reject/route.ts` `[POST]` — `requireAdminActorAuth`
25. `src/app/api/owner/venues/[id]/packages/route.ts` `[GET,POST]` — `requireAdminActorAuth`
26. `src/app/api/owner/venues/[id]/pricing/route.ts` `[GET,POST]` — `requireAdminActorAuth`
27. `src/app/api/owner/venues/[id]/resources/route.ts` `[GET,POST]` — `requireAdminActorAuth`
28. `src/app/api/owner/venues/[id]/schedules/route.ts` `[GET,PUT]` — `requireAdminActorAuth`
29. `src/app/api/owner/venues/[id]/team/route.ts` `[GET,POST]` — `requireAdminActorAuth`
30. `src/app/api/quote/route.ts` `[POST]` — legacy public quote (gate/remove)
31. `src/app/api/staff/bookings/[id]/check-in/route.ts` `[POST]` — `requireAdminActorAuth`
32. `src/app/api/staff/bookings/[id]/complete/route.ts` `[POST]` — `requireAdminActorAuth`
33. `src/app/api/staff/bookings/[id]/no-show/route.ts` `[POST]` — `requireAdminActorAuth`
34. `src/app/api/staff/bookings/lookup/route.ts` `[POST]` — `requireAdminActorAuth`
35. `src/app/api/webhooks/cashfree/route.ts` `[POST]` — external webhook (HMAC-verified, CSRF exempt by design)
36. `src/app/api/webhooks/razorpay/route.ts` `[POST]` — legacy webhook (gate/remove)

*(Note: Once auth-layer CSRF is enforced strictly inside `requireCustomerAuth` and `requireAdminActorAuth` whenever `authMode === "COOKIE"`, all cookie-authenticated calls on routes #1–#9, #14–#21, #23–#29, #31–#34 are protected centrally, while valid `Authorization: Bearer` mobile requests remain unaffected.)*

### 4.2 Native Browser Dialogs to Replace (10 Occurrences)
1. `src/app/admin/staff/page.tsx:102` — `window.confirm(...)`
2. `src/app/bookings/page.tsx:91` — `confirm(...)`
3. `src/components/admin/FloorBoard.tsx:230` — `prompt("Reason for full refund:")`
4. `src/components/marketplace/OwnerPortalClient.tsx:259` — `window.prompt("Rejection reason...")`
5. `src/components/marketplace/OwnerPortalClient.tsx:312` — `window.prompt(...)` (collected amount)
6. `src/components/marketplace/OwnerPortalClient.tsx:324` — `prompt("Collection method...")`
7. `src/components/marketplace/OwnerPortalClient.tsx:334` — `window.prompt(...)` (variance reason)
8. `src/components/marketplace/OwnerPortalClient.tsx:370` — `window.confirm(...)` (`NO_SHOW`)
9. `src/components/marketplace/SuperAdminMarketplaceClient.tsx:231` — `window.confirm(...)`
10. `src/components/marketplace/SuperAdminMarketplaceClient.tsx:249` — `window.prompt("Resolution note...")`
