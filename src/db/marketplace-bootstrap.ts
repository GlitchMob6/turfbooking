export const MARKETPLACE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS owners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES admin_users(id),
  business_name text NOT NULL,
  legal_name text,
  status text NOT NULL DEFAULT 'ACTIVE',
  commission_rate_bps integer NOT NULL DEFAULT 200,
  cancelled_commission_bps integer NOT NULL DEFAULT 0,
  subscription_plan_id text,
  created_by_super_admin_id uuid REFERENCES admin_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS owners_admin_user_idx ON owners (admin_user_id);
CREATE INDEX IF NOT EXISTS owners_status_idx ON owners (status);

CREATE TABLE IF NOT EXISTS venues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES owners(id),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  locality text NOT NULL DEFAULT '',
  lat numeric(9,6),
  lng numeric(9,6),
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  support_phone text NOT NULL DEFAULT '',
  photos jsonb NOT NULL DEFAULT '[]'::jsonb,
  amenities jsonb NOT NULL DEFAULT '[]'::jsonb,
  rating_avg numeric(3,2) NOT NULL DEFAULT 0.00,
  rating_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'ACTIVE',
  advance_booking_days integer NOT NULL DEFAULT 7,
  slot_step_minutes integer NOT NULL DEFAULT 30,
  min_booking_minutes integer NOT NULL DEFAULT 60,
  max_booking_minutes integer NOT NULL DEFAULT 360,
  late_arrival_grace_minutes integer NOT NULL DEFAULT 15,
  approval_deadline_minutes integer NOT NULL DEFAULT 15,
  reservation_fee_mode text NOT NULL DEFAULT 'OPTIONAL',
  reservation_fee_config jsonb NOT NULL DEFAULT '{"type":"FLAT","flatPaise":0}'::jsonb,
  cancel_policy_json jsonb NOT NULL DEFAULT '[{"minHoursBefore":24,"refundPercent":100},{"minHoursBefore":4,"refundPercent":50},{"minHoursBefore":0,"refundPercent":0}]'::jsonb,
  legacy_turf_id uuid UNIQUE REFERENCES turfs(id),
  created_by_super_admin_id uuid REFERENCES admin_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS venues_owner_idx ON venues (owner_id);
CREATE INDEX IF NOT EXISTS venues_city_status_idx ON venues (city, status);

CREATE TABLE IF NOT EXISTS resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  sport_id uuid NOT NULL REFERENCES sports(id),
  code text NOT NULL,
  name text NOT NULL,
  resource_type text NOT NULL DEFAULT 'GROUND',
  surface_type text NOT NULL DEFAULT '',
  dimensions text NOT NULL DEFAULT '',
  amenities jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  legacy_ground_id uuid UNIQUE REFERENCES grounds(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (venue_id, code)
);
CREATE INDEX IF NOT EXISTS resources_venue_active_idx ON resources (venue_id, is_active);

CREATE TABLE IF NOT EXISTS packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  is_whole_venue boolean NOT NULL DEFAULT false,
  bundle_multiplier numeric(4,2) NOT NULL DEFAULT 1.00,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (venue_id, code)
);
CREATE INDEX IF NOT EXISTS packages_venue_active_idx ON packages (venue_id, is_active);

CREATE TABLE IF NOT EXISTS package_resources (
  package_id uuid NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  PRIMARY KEY (package_id, resource_id)
);
CREATE INDEX IF NOT EXISTS package_resources_resource_idx ON package_resources (resource_id);

CREATE TABLE IF NOT EXISTS venue_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  day_of_week integer,
  open_minute_of_day integer NOT NULL DEFAULT 330,
  total_operating_minutes integer NOT NULL DEFAULT 1200,
  is_closed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS venue_schedules_venue_idx ON venue_schedules (venue_id, day_of_week);

CREATE TABLE IF NOT EXISTS venue_holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  holiday_date date NOT NULL,
  reason text NOT NULL DEFAULT 'Holiday / Closed',
  is_full_day boolean NOT NULL DEFAULT true,
  start_at timestamptz,
  end_at timestamptz,
  created_by_admin_id uuid REFERENCES admin_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS venue_holidays_venue_date_idx ON venue_holidays (venue_id, holiday_date);

CREATE TABLE IF NOT EXISTS venue_pricing_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  resource_id uuid REFERENCES resources(id) ON DELETE CASCADE,
  package_id uuid REFERENCES packages(id) ON DELETE CASCADE,
  day_type text NOT NULL,
  start_minute integer NOT NULL,
  end_minute integer NOT NULL,
  rate_per_hour_paise integer NOT NULL,
  label text NOT NULL,
  is_peak boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS venue_pricing_rules_venue_idx ON venue_pricing_rules (venue_id, day_type);

CREATE TABLE IF NOT EXISTS pricing_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  pricing_rule_id uuid,
  actor_admin_id uuid REFERENCES admin_users(id),
  actor_role text NOT NULL,
  previous_json jsonb,
  new_json jsonb NOT NULL,
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pricing_history_venue_idx ON pricing_history (venue_id, created_at);

CREATE TABLE IF NOT EXISTS role_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  owner_id uuid REFERENCES owners(id) ON DELETE CASCADE,
  venue_id uuid REFERENCES venues(id) ON DELETE CASCADE,
  role text NOT NULL,
  permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  assigned_by_admin_id uuid REFERENCES admin_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS role_assignments_admin_idx ON role_assignments (admin_user_id, is_active);
CREATE INDEX IF NOT EXISTS role_assignments_venue_idx ON role_assignments (venue_id, role, is_active);
CREATE INDEX IF NOT EXISTS role_assignments_owner_idx ON role_assignments (owner_id, is_active);

CREATE TABLE IF NOT EXISTS platform_policies (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  description text NOT NULL DEFAULT '',
  updated_by_admin_id uuid REFERENCES admin_users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS marketplace_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_code text NOT NULL UNIQUE,
  venue_id uuid NOT NULL REFERENCES venues(id),
  package_id uuid NOT NULL REFERENCES packages(id),
  customer_id uuid REFERENCES users(id),
  created_by_admin_id uuid REFERENCES admin_users(id),
  source text NOT NULL DEFAULT 'ONLINE',
  customer_name text NOT NULL,
  customer_phone text NOT NULL DEFAULT '',
  venue_timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  business_date date NOT NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  duration_minutes integer NOT NULL,
  status text NOT NULL DEFAULT 'PENDING_APPROVAL',
  approval_deadline_at timestamptz,
  approved_by_admin_id uuid REFERENCES admin_users(id),
  approved_at timestamptz,
  rejected_reason text,
  skip_attendance_reminders boolean NOT NULL DEFAULT false,
  attendance_reminded_30m_at timestamptz,
  attendance_reminded_10m_at timestamptz,
  attendance_confirmed_at timestamptz,
  checked_in_at timestamptz,
  checked_in_by_admin_id uuid REFERENCES admin_users(id),
  completed_at timestamptz,
  no_show_at timestamptz,
  cancelled_at timestamptz,
  cancelled_reason text,
  subtotal_paise integer NOT NULL DEFAULT 0,
  discount_paise integer NOT NULL DEFAULT 0,
  total_paise integer NOT NULL DEFAULT 0,
  reservation_fee_mode text NOT NULL DEFAULT 'NONE',
  reservation_fee_status text NOT NULL DEFAULT 'NOT_REQUIRED',
  reservation_fee_paise integer NOT NULL DEFAULT 0,
  remaining_due_paise integer NOT NULL DEFAULT 0,
  actual_collected_paise integer,
  collection_status text NOT NULL DEFAULT 'NOT_DUE',
  collection_method text,
  variance_reason text,
  collected_by_admin_id uuid REFERENCES admin_users(id),
  dispute_status text NOT NULL DEFAULT 'NONE',
  price_breakdown jsonb,
  idempotency_key text UNIQUE,
  notes text,
  legacy_booking_id uuid REFERENCES bookings(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mkt_bookings_venue_date_idx ON marketplace_bookings (venue_id, business_date, status);
CREATE INDEX IF NOT EXISTS mkt_bookings_customer_idx ON marketplace_bookings (customer_id, created_at);
CREATE INDEX IF NOT EXISTS mkt_bookings_approval_deadline_idx ON marketplace_bookings (status, approval_deadline_at);

CREATE TABLE IF NOT EXISTS resource_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES marketplace_bookings(id) ON DELETE CASCADE,
  venue_id uuid NOT NULL REFERENCES venues(id),
  resource_id uuid NOT NULL REFERENCES resources(id),
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS resource_allocations_range_idx ON resource_allocations (resource_id, start_at, end_at);
CREATE INDEX IF NOT EXISTS resource_allocations_booking_idx ON resource_allocations (booking_id);
CREATE INDEX IF NOT EXISTS resource_allocations_venue_idx ON resource_allocations (venue_id, is_active);

CREATE TABLE IF NOT EXISTS change_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES owners(id),
  venue_id uuid REFERENCES venues(id),
  requested_by_admin_id uuid NOT NULL REFERENCES admin_users(id),
  type text NOT NULL,
  payload_json jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PENDING',
  review_note text,
  reviewed_by_super_admin_id uuid REFERENCES admin_users(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS change_requests_status_idx ON change_requests (status, created_at);

CREATE TABLE IF NOT EXISTS financial_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES marketplace_bookings(id),
  venue_id uuid NOT NULL REFERENCES venues(id),
  owner_id uuid NOT NULL REFERENCES owners(id),
  entry_type text NOT NULL,
  direction text NOT NULL,
  amount_paise integer NOT NULL,
  reference_id text,
  reason text NOT NULL DEFAULT '',
  actor_type text NOT NULL,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS financial_ledger_booking_idx ON financial_ledger (booking_id, created_at);
CREATE INDEX IF NOT EXISTS financial_ledger_owner_idx ON financial_ledger (owner_id, created_at);

CREATE TABLE IF NOT EXISTS commission_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES owners(id),
  venue_id uuid REFERENCES venues(id),
  booking_id uuid REFERENCES marketplace_bookings(id),
  entry_type text NOT NULL,
  rate_bps integer NOT NULL DEFAULT 200,
  base_amount_paise integer NOT NULL DEFAULT 0,
  amount_paise integer NOT NULL,
  reason text NOT NULL DEFAULT '',
  actor_type text NOT NULL,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS commission_ledger_owner_idx ON commission_ledger (owner_id, created_at);
CREATE INDEX IF NOT EXISTS commission_ledger_booking_idx ON commission_ledger (booking_id);

CREATE TABLE IF NOT EXISTS receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES marketplace_bookings(id),
  venue_id uuid NOT NULL REFERENCES venues(id),
  booking_code text NOT NULL,
  total_paise integer NOT NULL,
  reservation_fee_paise integer NOT NULL DEFAULT 0,
  remaining_due_paise integer NOT NULL,
  actual_collected_paise integer NOT NULL,
  collection_method text NOT NULL,
  variance_paise integer NOT NULL DEFAULT 0,
  variance_reason text,
  customer_ack_status text NOT NULL DEFAULT 'PENDING',
  acknowledged_at timestamptz,
  issued_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES marketplace_bookings(id),
  venue_id uuid NOT NULL REFERENCES venues(id),
  owner_id uuid NOT NULL REFERENCES owners(id),
  customer_id uuid NOT NULL REFERENCES users(id),
  category text NOT NULL,
  description text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN',
  resolution_note text,
  resolved_by_super_admin_id uuid REFERENCES admin_users(id),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS disputes_status_idx ON disputes (status, created_at);
CREATE INDEX IF NOT EXISTS disputes_owner_idx ON disputes (owner_id, status);

CREATE TABLE IF NOT EXISTS reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES marketplace_bookings(id),
  venue_id uuid NOT NULL REFERENCES venues(id),
  customer_id uuid NOT NULL REFERENCES users(id),
  rating integer NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reviews_venue_idx ON reviews (venue_id, created_at);

CREATE TABLE IF NOT EXISTS device_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  fcm_token text NOT NULL UNIQUE,
  platform text NOT NULL DEFAULT 'android',
  app_version text,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS device_tokens_subject_idx ON device_tokens (subject_type, subject_id);

-- Phase 2 additive lifecycle columns (safe on existing databases)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS warning_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS free_booking_restricted_until timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

ALTER TABLE marketplace_bookings
  ADD COLUMN IF NOT EXISTS checkout_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS approval_reminded_at timestamptz;

CREATE INDEX IF NOT EXISTS mkt_bookings_checkout_expiry_idx
  ON marketplace_bookings (status, checkout_expires_at);

-- Phase 3 additive auth rotation & Cashfree payment columns
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS auth_kind text NOT NULL DEFAULT 'COOKIE',
  ADD COLUMN IF NOT EXISTS family_id uuid,
  ADD COLUMN IF NOT EXISTS replaced_by_session_id uuid,
  ADD COLUMN IF NOT EXISTS device_name text,
  ADD COLUMN IF NOT EXISTS role text;

CREATE INDEX IF NOT EXISTS sessions_family_idx ON sessions (family_id);

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS marketplace_booking_id uuid REFERENCES marketplace_bookings(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS cf_order_id text,
  ADD COLUMN IF NOT EXISTS cf_payment_id text,
  ADD COLUMN IF NOT EXISTS cf_payment_session_id text,
  ADD COLUMN IF NOT EXISTS cf_refund_id text,
  ADD COLUMN IF NOT EXISTS late_capture_outcome text;

CREATE UNIQUE INDEX IF NOT EXISTS payments_cf_order_uidx ON payments (cf_order_id);
CREATE UNIQUE INDEX IF NOT EXISTS payments_cf_payment_uidx ON payments (cf_payment_id);
CREATE INDEX IF NOT EXISTS payments_mkt_booking_idx ON payments (marketplace_booking_id);

-- Phase 4 additive Google Auth identity columns (safe on existing databases)
ALTER TABLE users
  ALTER COLUMN phone_e164 DROP NOT NULL;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS google_sub text,
  ADD COLUMN IF NOT EXISTS avatar_url text,
  ADD COLUMN IF NOT EXISTS auth_provider text NOT NULL DEFAULT 'PHONE_OTP';

CREATE UNIQUE INDEX IF NOT EXISTS users_email_uidx ON users (email);
CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_uidx ON users (google_sub);

-- Phase 5 additive venue Google Maps share URL
ALTER TABLE venues
  ADD COLUMN IF NOT EXISTS google_maps_url text;
`;

export const MARKETPLACE_GIST_SQL = `
CREATE EXTENSION IF NOT EXISTS btree_gist;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'no_overlapping_active_resource_allocations'
  ) THEN
    ALTER TABLE resource_allocations
      ADD CONSTRAINT no_overlapping_active_resource_allocations
      EXCLUDE USING gist (
        resource_id WITH =,
        tstzrange(start_at, end_at, '[)') WITH &&
      )
      WHERE (is_active = true);
  END IF;
END $$;
`;
