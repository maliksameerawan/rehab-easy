-- Rehab Easy — migration 0002 (audit 2026-12-10, H2)
-- Adds the rate_limits table for OTP rate limiting. Only needed on a
-- database where 0001 was already applied BEFORE this table was added to
-- it; on a fresh database 0001 already creates this table.
-- The wipe_data OTP purpose (M4) is a CHECK-list change in 0001; SQLite
-- cannot ALTER a CHECK constraint, so on an already-migrated database
-- apply 0001's edited otps definition by recreating that table, or
-- re-apply 0001 on a fresh database. Remote D1 was still empty (0 tables)
-- when this was written, so 0001 in place is the expected path.
CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,
  count        INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
);
