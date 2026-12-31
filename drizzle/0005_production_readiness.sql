-- BookYourPlay (BYP) — Phase 1 Production Readiness (Additive & Non-Destructive)
-- Safe to apply forward against existing production databases without resets.
-- Pair with rollback/0005_production_readiness_down.sql for compensating rollback.

ALTER TABLE admin_users
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_login_at timestamptz,
  ADD COLUMN IF NOT EXISTS password_changed_at timestamptz;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  purpose text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_by_admin_id uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS password_reset_tokens_admin_idx
  ON password_reset_tokens (admin_user_id, expires_at);

CREATE TABLE IF NOT EXISTS webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text NOT NULL UNIQUE,
  provider text NOT NULL,
  event_type text NOT NULL,
  order_id text,
  cf_payment_id text,
  payment_status text,
  event_time timestamptz,
  payload_hash text NOT NULL,
  attempt_count integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'RECEIVED',
  error_code text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS webhook_events_order_idx
  ON webhook_events (provider, order_id, received_at);
CREATE INDEX IF NOT EXISTS webhook_events_status_idx
  ON webhook_events (status, received_at);

CREATE TABLE IF NOT EXISTS refund_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  refund_id text NOT NULL UNIQUE,
  booking_id uuid NOT NULL REFERENCES marketplace_bookings(id) ON DELETE RESTRICT,
  ledger_entry_id uuid REFERENCES financial_ledger(id) ON DELETE SET NULL,
  order_id text,
  cf_refund_id text,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  currency text NOT NULL DEFAULT 'INR',
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'PENDING',
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  next_retry_at timestamptz,
  last_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS refund_attempts_booking_idx
  ON refund_attempts (booking_id, created_at);
CREATE INDEX IF NOT EXISTS refund_attempts_status_idx
  ON refund_attempts (status, next_retry_at);

CREATE TABLE IF NOT EXISTS notification_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text NOT NULL UNIQUE,
  type text NOT NULL,
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  booking_id uuid,
  status text NOT NULL DEFAULT 'PENDING',
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notification_logs_booking_idx
  ON notification_logs (booking_id, type);
CREATE INDEX IF NOT EXISTS notification_logs_status_idx
  ON notification_logs (status, created_at);

-- Composite operational indexes aligned with real portal query patterns
CREATE INDEX IF NOT EXISTS audit_logs_entity_idx
  ON audit_logs (entity_type, entity_id, created_at);
CREATE INDEX IF NOT EXISTS mkt_bookings_venue_date_idx
  ON marketplace_bookings (venue_id, business_date, status);
CREATE INDEX IF NOT EXISTS mkt_bookings_customer_idx
  ON marketplace_bookings (customer_id, created_at);
CREATE INDEX IF NOT EXISTS financial_ledger_owner_idx
  ON financial_ledger (owner_id, created_at);
