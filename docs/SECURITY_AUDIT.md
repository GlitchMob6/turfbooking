# BookYourPlay (BYP) — Security Audit Summary

> **Date:** 2026-12-31  
> **Branch:** `chore/production-readiness`  
> **Status:** Phase 0.5 & Phase 2 security controls implemented and verified locally; real-PG CI & external credentials pending.

---

## 1. Remediated Critical & High Vulnerabilities

| ID | Vulnerability | Fix Applied | Verification |
|---|---|---|---|
| `SEC-01` | **Team management privilege escalation & onboarding bypass** (`POST /api/owner/venues/[id]/team` allowed Owners/Managers to create `admin_users` & bind arbitrary emails including `SUPER_ADMIN` or cross-owner accounts) | Restricted `POST` strictly to `SUPER_ADMIN`; removed password provisioning; blocked binding `SUPER_ADMIN`, `OWNER`, inactive, role-mismatched, or cross-owner accounts (`src/app/api/owner/venues/[id]/team/route.ts`) | `tests/security-phase05.test.ts` (passing) |
| `SEC-02` | **Missing/bypassable CSRF protection** (36/54 mutation routes lacked `assertSameOrigin`; silent bypass when `Origin` absent) | Hardened `assertSameOrigin()` (`src/lib/http.ts`) to reject missing/null/invalid/cross-origin headers (allowing only `Sec-Fetch-Site: same-origin` when `Origin` absent); enforced centrally inside `requireCustomerAuth` & `requireAdminActorAuth` strictly when `authMode === "COOKIE"`; invalid Bearer always returns `401` with zero cookie fallback | `tests/security-phase05.test.ts` (passing) |
| `SEC-03` | **Hyperdrive-only secret fallback & insecure cookies** (`env.ts` & cookies gated on `DATABASE_URL`) | Added explicit `APP_ENV`, `mustFailClosedForSecrets()`, `assertProductionConfig()`, and `env.useSecureCookies`; hard-disabled `DEMO_OTP_*` and mock SMS/Cashfree in production (`src/lib/env.ts`, `src/lib/admin-auth.ts`, `src/lib/auth.ts`, `wrangler.jsonc`) | `tests/security-phase2.test.ts` (passing) |
| `SEC-04` | **Distributed rate-limit blind spot** (silent in-memory fallback on Workers) | Added `failClosed: true` mode to `checkRateLimit()` (`src/lib/rate-limit.ts`) returning `allowed: false, unavailable: true` in strict production when Upstash Redis is missing/unreachable; applied to admin login, staff login, refresh, password reset, and quote endpoints | `tests/security-phase2.test.ts` (passing) |
| `SEC-05` | **QR check-in bypass & replay risk** (`check-in/route.ts` ignored `qrPayload`, lacked window/code check & audit) | Preserved `BYT1:<bookingCode>:<sig12>` with constant-time HMAC verification, canonical `bookingCode` compare (never DB ID), venue binding, window `[startAt - 30m, endAt + lateArrivalGraceMinutes]`, atomic conditional `UPDATE ... RETURNING`, and `CHECK_IN_QR` vs `CHECK_IN_MANUAL_FALLBACK` audit logs without logging raw signatures | `tests/security-phase2.test.ts` (passing) |
| `SEC-06` | **No single-use password reset / invite tokens** | Added `password_reset_tokens` (SHA-256 hash only, 24h invite / 1h reset TTL), immediate session revocation, `must_change_password`, atomic consumption, and `/portal/change-password` (`src/lib/admin-tokens.ts`) | `tests/security-phase2.test.ts` (passing) |
| `SEC-07` | **Implicit `STAFF` approval permission** | Removed implicit `bookings.view -> bookings.approve` grant in `src/lib/marketplace/permissions.ts`; requires explicit Super Admin opt-in (default OFF) | `tests/security-phase2.test.ts` (passing) |
| `SEC-08` | **Legacy route exposure in production** | Gated `/legacy`, `/api/availability`, `/api/quote`, `/api/bookings/*`, `/api/webhooks/razorpay` behind `isLegacyRoutesEnabled()` (default `false` in `APP_ENV=production`) | `tests/security-phase2.test.ts` (passing) |
| `SEC-09` | **Browser QR camera blocked** | Updated `next.config.ts` `Permissions-Policy` to `camera=(self), microphone=(), geolocation=(self)` | Build header review |

---

## 2. Open Security & Production Dependencies (Not Yet Complete)
- **Cashfree PG `2023-08-01` webhook composite dedupe, currency/amount validation & `refund_attempts` reconciliation** — Phase 7 (`BLK-11`, `BLK-12`).
- **Real PostgreSQL 16 CI execution** of `tests/concurrency-pg.test.ts` — Phase 9 (`BLK-13`).
- **External production credentials:** Upstash Redis, Cashfree live merchant/KYC/settlement verification, SMS provider (`MSG91`/`Twilio`), transactional email provider, FCM server credentials.
- **CSP `'unsafe-eval'` removal (`ENH-03`)** — verify Cashfree & Google GIS scripts in staging browser before dropping `'unsafe-eval'`.
