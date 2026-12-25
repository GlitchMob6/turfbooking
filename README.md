# GreenPitch Arena — Cricket Turf Booking Platform

A secure, production-ready cricket turf booking website built with **Next.js (App Router, TypeScript)**, **Tailwind CSS v4**, and **PostgreSQL + Drizzle ORM** (with zero-dependency embedded **PGlite** fallback for instant local development).

## Key Features
- **3 Turfs (`A`, `B`, `C`) × 2 Grounds each** (`A1/A2`, `B1/B2`, `C1/C2` = **6 grounds**). Book any single ground OR both grounds together atomically as a **Full Turf** (with configurable bundle discount).
- **Cross-Midnight Operating Hours:** `05:30 AM – 01:30 AM IST` (40 half-hour slots/day).
- **Flexible 30-Minute Slots:** 1-hour minimum booking, up to 6 hours per reservation, no forced turnaround gap (e.g., `05:30–06:30`, `06:00–08:30`, `23:30–01:00`).
- **5-Day Rolling Pre-Booking:** Today + next 4 days (rolling at `00:00 IST`), plus a Late Night grace tab between `00:00–01:30 IST`.
- **Mobile OTP Login + Display Username:** Pluggable SMS adapter (`mock` locally, `msg91`, `twilio`).
- **Dual Payments:** **Razorpay Online** (10-min checkout hold + HMAC webhook verification + automated refunds) **AND Pay at Turf** (capped at max 2 active unpaid bookings per mobile number).
- **Role-Based Admin Panel (`/admin`):**
  - **Ground Staff:** Live 6-ground floor matrix, mark offline bookings (Cash/UPI/Card), maintenance blocks, mark Pay-at-Turf paid, check-in, no-show, cancel.
  - **Super Admin:** Dynamic pricing rules (daylight/peak/weekend/full-turf multiplier), system settings, refunds, staff management, immutable audit logs.
- **1,000-Concurrent-User Hardening:**
  - PostgreSQL `btree_gist` exclusion constraint + sorted `grounds` row locking (`FOR UPDATE`) — double booking is mathematically impossible.
  - 3-second Redis availability cache with immediate write invalidation.
  - Upstash Redis distributed sliding-window rate limiting + CSRF Origin checks + strict CSP/security headers.

## Quick Local Start (Zero Docker Required)

```powershell
cp .env.example .env.local
npm.cmd install
npm.cmd run dev
```

On first run without `DATABASE_URL`, the app automatically initializes embedded PostgreSQL (PGlite) in `./.data/pglite`, creates all tables, and seeds Turfs A/B/C, 6 grounds, pricing rules, and default admin accounts:
- **Player site:** `http://localhost:3000` (OTP is logged to console & shown in the dev modal banner)
- **Admin login:** `http://localhost:3000/admin/login`
  - **Super Admin:** `admin@greenpitch.in` / `Admin@GreenPitch2026!`
  - **Ground Staff:** `staff@greenpitch.in` / `Staff@GreenPitch2026!`

## Tests & Verification

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
# Load test against running server (1,000 concurrent virtual users):
node scripts/load-test.mjs http://localhost:3000 1000
```

## Production Deployment

### Option A: Vercel + Neon/Supabase PostgreSQL + Upstash Redis
1. Provision a PostgreSQL database (Neon/Supabase in `ap-south-1` Mumbai) and enable `btree_gist` by running `drizzle/0001_gist_and_indexes.sql`.
2. Provision an Upstash Redis database in Mumbai (`ap-south-1`).
3. Configure all env vars from `.env.example` (generate `AUTH_SECRET`, `OTP_PEPPER`, `CRON_SECRET` via `openssl rand -hex 32`).
4. Set `RAZORPAY_MOCK_MODE=false`, live Razorpay keys, webhook URL (`https://your-domain/api/webhooks/razorpay`), and `SMS_PROVIDER=msg91`.
5. Run `npm.cmd run db:setup` once against production DB.
6. Deploy — `vercel.json` pins region to `bom1` (Mumbai) and schedules `/api/internal/expire-holds` every minute.

### Option C: Cloudflare Workers (`@opennextjs/cloudflare` + Hyperdrive)
1. Provision a PostgreSQL database (Neon / Supabase in Mumbai `ap-south-1`), run `drizzle/0001_gist_and_indexes.sql`, and run `npm.cmd run db:setup` once.
2. Create a Cloudflare Hyperdrive pool (recommended for 1,000+ concurrent users) and add its `id` to `wrangler.jsonc`:
   ```powershell
   npx.cmd wrangler hyperdrive create greenpitch-pg --connection-string="postgres://..."
   ```
3. Set production secrets in Cloudflare (including Upstash Redis REST for cross-edge rate limits & 3s cache):
   ```powershell
   npx.cmd wrangler secret put AUTH_SECRET
   npx.cmd wrangler secret put OTP_PEPPER
   npx.cmd wrangler secret put CRON_SECRET
   npx.cmd wrangler secret put DATABASE_URL
   npx.cmd wrangler secret put UPSTASH_REDIS_REST_URL
   npx.cmd wrangler secret put UPSTASH_REDIS_REST_TOKEN
   npx.cmd wrangler secret put RAZORPAY_KEY_ID
   npx.cmd wrangler secret put RAZORPAY_KEY_SECRET
   npx.cmd wrangler secret put RAZORPAY_WEBHOOK_SECRET
   ```
4. Build and deploy (custom `worker.ts` automatically runs the 1-minute hold-expiry cron trigger):
   ```powershell
   npm.cmd run cf:deploy
   ```

### Option B: Self-Hosted Docker / VPS
```bash
docker compose up -d --build
```
