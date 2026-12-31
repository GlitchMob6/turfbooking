-- Compensating rollback for drizzle/0005_production_readiness.sql
-- Only run after taking a verified pg_dump backup and disabling writes to new tables.
-- Audit/financial records (webhook_events, refund_attempts) are commented out by default;
-- uncomment ONLY in non-production rehearsals or if zero rows have been written.

DROP INDEX IF EXISTS audit_logs_entity_idx;
DROP TABLE IF EXISTS notification_logs;
DROP TABLE IF EXISTS password_reset_tokens;

-- Preserve webhook_events & refund_attempts in production for audit/reconciliation:
-- DROP TABLE IF EXISTS refund_attempts;
-- DROP TABLE IF EXISTS webhook_events;

ALTER TABLE admin_users
  DROP COLUMN IF EXISTS must_change_password,
  DROP COLUMN IF EXISTS last_login_at,
  DROP COLUMN IF EXISTS password_changed_at;
