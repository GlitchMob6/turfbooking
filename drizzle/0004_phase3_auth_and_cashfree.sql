-- Bookyourplace (BYT) Phase 3 — Auth Rotation & Cashfree Columns (Additive & Non-Destructive)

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
