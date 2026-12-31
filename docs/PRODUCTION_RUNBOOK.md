# BookYourPlay (BYP) — Production Runbook

> **Applies to:** `d:\turfbooking` (Next.js 16 + Drizzle + PostgreSQL 16 + Cloudflare Workers/Hyperdrive + Upstash Redis + Cashfree PG `2023-08-01`)  
> **Last Updated:** 2026-12-31

---

## 1. Health, Readiness & Request Correlation
- **Liveness:** `GET /api/health` → returns `{ status: "ok", timestamp }`. Reveals zero driver/Redis/mock/secret details.
- **Readiness:** `GET /api/ready` → checks PostgreSQL `SELECT 1`, `btree_gist` exclusion constraint presence, and Upstash Redis `/ping`. Returns `503` if database is unreachable or Redis fails in strict production (`APP_ENV=production`).
- **Correlation:** `src/proxy.ts` accepts or generates `X-Request-Id` on every request/response. Filter structured JSON logs (`src/lib/logger.ts`) by `requestId`.

---

## 2. Backup & Restoration Rehearsal Procedure (PostgreSQL 16)

> **Never run destructive commands against production.** Rehearse quarterly on an isolated staging DB.

1. **Take consistent snapshot:**
   ```bash
   pg_dump "$DATABASE_DIRECT_URL" --format=custom --no-owner --no-acl -f "byp-backup-$(date +%Y%m%d%H%M).dump"
   ```
2. **Restore into a clean `postgres:16` rehearsal instance:**
   ```bash
   createdb byp_restore_test
   psql postgres://.../byp_restore_test -c "CREATE EXTENSION IF NOT EXISTS btree_gist;"
   pg_restore --no-owner --no-acl -d "postgres://.../byp_restore_test" byp-backup-*.dump
   ```
3. **Verify integrity:**
   - Confirm `btree_gist` exclusion constraints exist on `resource_allocations` and `ground_allocations`.
   - Compare row counts (`marketplace_bookings`, `financial_ledger`, `commission_ledger`, `users`).
   - Run ledger reconciliation read-only:
     ```bash
     DATABASE_URL="postgres://.../byp_restore_test" npx tsx scripts/reconcile-ledger.ts --json
     ```
4. **Record measured RTO & RPO** before signing off a production release.

---

## 3. Migration & Rollback Procedure
- All migrations are **additive and forward-compatible** (`drizzle/0001..0005`).
- Take a verified `pg_dump` snapshot before applying any production migration.
- Apply forward migration:
  ```bash
  psql "$DATABASE_DIRECT_URL" -v ON_ERROR_STOP=1 -f drizzle/0005_production_readiness.sql
  ```
- **Compensating rollback** (ONLY if writes to new tables are stopped or zero audit rows exist):
  - See `drizzle/rollback/0005_production_readiness_down.sql`.
  - **Preserve** `webhook_events` and `refund_attempts` for financial audit/reconciliation.
- **Application rollback on Cloudflare Workers:** use `npx wrangler deployments list` and `npx wrangler rollback <version-id>` (never force-push or drop tables).

---

## 4. Incident Playbooks

| Alert / Symptom | Immediate Action |
|---|---|
| **`/api/ready` returns `503` (DB)** | Check Hyperdrive pool & upstream Postgres status; verify `DATABASE_URL` / Hyperdrive binding; pause new deployments. |
| **`/api/ready` returns `503` (Redis)** | Sensitive mutations fail closed (`503 RATE_LIMIT_UNAVAILABLE`) by design. Check Upstash Redis console & REST token rotation. Never disable `failClosed` in production. |
| **`webhook_events.status = 'MISMATCH'`** | Inspect `audit_logs` (`PAYMENT_CURRENCY_MISMATCH` / `PAYMENT_AMOUNT_MISMATCH`). Do NOT manually approve booking until Cashfree dashboard verifies actual payment currency/amount. |
| **Exhausted `refund_attempts` (`attempts >= 5`)** | Run `npx tsx scripts/reconcile-ledger.ts --json`, verify order/refund in Cashfree Merchant Dashboard, re-trigger refund manually with the **same deterministic `refund_id`**, record resolution in `audit_logs`. |
| **Cron miss (`/api/internal/expire-holds`)** | Verify Cloudflare Cron trigger `* * * * *` and `CRON_SECRET`. Safe to invoke manually (`POST /api/internal/expire-holds` with `Authorization: Bearer <CRON_SECRET>`) — all sweeps & notifications are idempotent. |

---

## 5. Alerting Thresholds (Recommended Production Monitors)
- `/api/ready` non-200 for **2 consecutive minutes** → Page on-call.
- `5xx` error rate **> 1%** over 5 minutes → Page on-call.
- Any `webhook_events.status = 'MISMATCH'` → Immediate alert.
- Any `refund_attempts.status = 'FAILED'` with `attempts >= 3` → Alert Super Admin / Finance.
- `APPROVAL_EXPIRED` rate **> 20%** of requests over 1 hour → Venue ops alert.

---

## 6. Privacy & Data Retention Matrix
| Data Category | Retention & Deletion Policy |
|---|---|
| Customer PII (`email`, `phoneE164`, `username`, `avatarUrl`, `googleSub`) | Anonymized immediately upon eligible account deletion (`POST/DELETE /api/auth/account`); active bookings/disputes block deletion (`409 ACTIVE_BOOKINGS_EXIST`). |
| Financial, receipt & commission ledgers | Retained for statutory accounting/tax compliance (linked to anonymized `Deleted User` records). |
| `sessions` & `password_reset_tokens` | Revoked immediately on logout, password reset, invite issuance, or deletion; prune expired rows older than 30 days. |
| `webhook_events` & `audit_logs` | Immutable audit trail; retain per financial compliance period (minimum 7 years). No plaintext secrets, passwords, OTPs, or raw QR signatures stored. |
| Logs (`src/lib/logger.ts`) | Structured redacted JSON; retain 30–90 days in Cloudflare/log drain. |
