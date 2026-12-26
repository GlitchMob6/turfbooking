import type { DbRuntime } from "./index";
import {
  MARKETPLACE_GIST_SQL,
  MARKETPLACE_SCHEMA_SQL,
} from "./marketplace-bootstrap";

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164 text NOT NULL UNIQUE,
  username text,
  is_blocked boolean NOT NULL DEFAULT false,
  no_show_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  phone_e164 text,
  name text NOT NULL,
  role text NOT NULL DEFAULT 'STAFF',
  password_hash text NOT NULL,
  totp_secret text,
  failed_login_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  ip_prefix text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_subject_idx ON sessions (subject_type, subject_id);

CREATE TABLE IF NOT EXISTS otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164 text NOT NULL,
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS otp_challenges_phone_idx ON otp_challenges (phone_e164, created_at);

CREATE TABLE IF NOT EXISTS turfs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  surface_type text NOT NULL DEFAULT 'FIFA-grade Synthetic Turf',
  dimensions text NOT NULL DEFAULT '110 × 60 ft',
  amenities jsonb NOT NULL DEFAULT '[]'::jsonb,
  full_turf_multiplier numeric(4,2) NOT NULL DEFAULT 1.90,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS grounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  turf_id uuid NOT NULL REFERENCES turfs(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pricing_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  turf_id uuid NOT NULL REFERENCES turfs(id) ON DELETE CASCADE,
  day_type text NOT NULL,
  start_minute integer NOT NULL,
  end_minute integer NOT NULL,
  rate_per_hour_paise integer NOT NULL,
  label text NOT NULL,
  is_peak boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS pricing_rules_turf_day_idx ON pricing_rules (turf_id, day_type);

CREATE TABLE IF NOT EXISTS bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_code text NOT NULL UNIQUE,
  source text NOT NULL DEFAULT 'ONLINE',
  scope text NOT NULL DEFAULT 'GROUND',
  turf_id uuid NOT NULL REFERENCES turfs(id),
  user_id uuid REFERENCES users(id),
  created_by_admin_id uuid REFERENCES admin_users(id),
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  business_date date NOT NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  duration_minutes integer NOT NULL,
  status text NOT NULL DEFAULT 'HOLD',
  payment_method text NOT NULL DEFAULT 'PAY_AT_TURF',
  payment_status text NOT NULL DEFAULT 'UNPAID',
  subtotal_paise integer NOT NULL DEFAULT 0,
  discount_paise integer NOT NULL DEFAULT 0,
  total_paise integer NOT NULL DEFAULT 0,
  price_breakdown jsonb,
  hold_expires_at timestamptz,
  idempotency_key text UNIQUE,
  notes text,
  cancelled_at timestamptz,
  cancelled_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bookings_business_date_status_idx ON bookings (business_date, status);
CREATE INDEX IF NOT EXISTS bookings_user_idx ON bookings (user_id, created_at);
CREATE INDEX IF NOT EXISTS bookings_hold_expiry_idx ON bookings (hold_expires_at);

CREATE TABLE IF NOT EXISTS ground_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  ground_id uuid NOT NULL REFERENCES grounds(id),
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  is_active boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS ground_allocations_range_idx ON ground_allocations (ground_id, start_at, end_at);
CREATE INDEX IF NOT EXISTS ground_allocations_booking_idx ON ground_allocations (booking_id);

CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  provider text NOT NULL,
  razorpay_order_id text UNIQUE,
  razorpay_payment_id text UNIQUE,
  razorpay_refund_id text,
  amount_paise integer NOT NULL,
  refund_amount_paise integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'CREATED',
  raw_webhook_event_id text UNIQUE,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_booking_idx ON payments (booking_id);

CREATE TABLE IF NOT EXISTS system_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by_admin_id uuid REFERENCES admin_users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type text NOT NULL,
  actor_id uuid,
  actor_label text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  before_json jsonb,
  after_json jsonb,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs (created_at);
`;

const GIST_SQL = `
CREATE EXTENSION IF NOT EXISTS btree_gist;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'no_overlapping_active_allocations'
  ) THEN
    ALTER TABLE ground_allocations
      ADD CONSTRAINT no_overlapping_active_allocations
      EXCLUDE USING gist (
        ground_id WITH =,
        tstzrange(start_at, end_at, '[)') WITH &&
      )
      WHERE (is_active = true);
  END IF;
END $$;
`;

export async function bootstrapDatabase(runtime: DbRuntime): Promise<boolean> {
  await runtime.executeRaw(SCHEMA_SQL);
  await runtime.executeRaw(MARKETPLACE_SCHEMA_SQL);

  // Best-effort btree_gist exclusion constraints (guaranteed on real PostgreSQL)
  try {
    await runtime.executeRaw(GIST_SQL);
    await runtime.executeRaw(MARKETPLACE_GIST_SQL);
    return true;
  } catch (err) {
    if (runtime.driver === "postgres") {
      throw err;
    }
    return false;
  }
}
