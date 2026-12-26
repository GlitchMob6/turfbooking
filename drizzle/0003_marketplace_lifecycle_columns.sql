-- Bookyourplace (BYT) Phase 2 — Lifecycle Tracking Columns (Additive & Non-Destructive)

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS warning_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS free_booking_restricted_until timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

ALTER TABLE marketplace_bookings
  ADD COLUMN IF NOT EXISTS checkout_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS approval_reminded_at timestamptz;

CREATE INDEX IF NOT EXISTS mkt_bookings_checkout_expiry_idx
  ON marketplace_bookings (status, checkout_expires_at);
