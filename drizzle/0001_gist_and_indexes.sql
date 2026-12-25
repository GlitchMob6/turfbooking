-- Run against production PostgreSQL (Neon / Supabase / RDS / Docker Postgres)
-- Adds btree_gist exclusion constraint to make double-booking mathematically impossible.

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

CREATE INDEX IF NOT EXISTS idx_bookings_hold_expiry_active
  ON bookings (hold_expires_at) WHERE status = 'HOLD';

CREATE INDEX IF NOT EXISTS idx_bookings_user_unpaid_active
  ON bookings (user_id)
  WHERE status IN ('HOLD', 'CONFIRMED') AND payment_status = 'UNPAID';

CREATE INDEX IF NOT EXISTS idx_allocations_active_range
  ON ground_allocations (ground_id, start_at, end_at)
  WHERE is_active = true;
