-- Rehab Easy — Cloudflare D1 schema (migration 0001)
-- Database: rehab-easy (ID 05eab77d-a805-4d33-adad-84d4a36c43be)
-- Account: rehabeasyapp@gmail.com (2d3d814cc0cf09430793f6a03ace8b3c)
-- Engine: SQLite via Cloudflare D1. Apply with:
--   npx wrangler d1 execute rehab-easy --remote --file=migrations/0001_init.sql
--
-- NOTE 2026-12-07: this migration was NEVER applied to the remote D1
-- database (remote is still empty, 0 tables), so it is edited in place:
-- the `appointments` and `payments` tables were removed entirely
-- (Zack's latest rules), and the sessions rule changed to 1-hour
-- sliding expiry. No DROP TABLE is needed on a fresh database.
--
-- Design notes (grounded in the live existing app's published actions):
-- * Field lengths mirror the live app's action schemas (name 80, phone 20,
--   email 120, condition/diagnosis 200, section text 20000, week fields 10000).
-- * D1 does NOT enforce FOREIGN KEY constraints by default, so the Worker
--   enforces per-doctor isolation in code on every query. REFERENCES below
--   are documentation, not a security boundary.
-- * D1 free limits that shaped this schema: 500 MB per database, max row
--   2 MB, 5M rows read / 100k rows written per day (account-wide, reset
--   00:00 UTC, queries fail past the cap). Text records for 15-20 doctors
--   are kilobytes; media bytes NEVER go in D1 (see media.storage_url).
-- * Photos/videos live OUTSIDE D1. Phase 1: the media row stores only
--   metadata + the existing blob-storage URL. Phase 2 (optional):
--   a no-card S3-compatible file store (e.g. Neon Object Storage, 5 GB
--   free per research — verify in its dashboard before relying on it).
-- * Backup snapshots are JSON, stored in ~1 MB chunks (backup_chunks)
--   because a single D1 row may not exceed 2 MB.

-- ---------------------------------------------------------------- users
-- One row per account: Admin (owner), Doctor, Patient.
-- PINs are stored ONLY as salted SHA-256 hashes. OTP codes are stored ONLY
-- as SHA-256 hashes. Neither is ever returned by any API action.
CREATE TABLE IF NOT EXISTS users (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  role             TEXT NOT NULL CHECK (role IN ('admin', 'doctor', 'patient')),
  name             TEXT NOT NULL,
  phone            TEXT NOT NULL UNIQUE,          -- normalised, e.g. +923394126983
  email            TEXT NOT NULL DEFAULT '',
  pin_hash         TEXT NOT NULL,
  pin_salt         TEXT NOT NULL,
  photo_url        TEXT NOT NULL DEFAULT '',
  qualification    TEXT NOT NULL DEFAULT '',
  clinic           TEXT NOT NULL DEFAULT '',
  timings          TEXT NOT NULL DEFAULT '',
  bio              TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'active', 'blocked', 'rejected')),
  duration_key     TEXT NOT NULL DEFAULT 'lifetime'
                   CHECK (duration_key IN ('lifetime', '7days', '1month', '6months')),
  duration_ends_at INTEGER,                        -- NULL = Lifetime
  language         TEXT NOT NULL DEFAULT 'en',
  mode             TEXT NOT NULL DEFAULT 'dark' CHECK (mode IN ('light', 'dark')),
  backup_frequency TEXT NOT NULL DEFAULT 'daily'
                   CHECK (backup_frequency IN ('daily', 'weekly', 'monthly')),
  last_backup_at   INTEGER,
  patient_id       INTEGER,                        -- patient-role users: their patient record
  failed_attempts  INTEGER NOT NULL DEFAULT 0,
  locked_until     INTEGER,                        -- ms epoch; NULL = not locked
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_phone ON users (phone);
CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, status);
CREATE INDEX IF NOT EXISTS idx_users_patient ON users (patient_id);

-- ------------------------------------------------------------- patients
-- A patient row is created by a doctor. A patient account can only be
-- created when name AND phone both match one of these rows.
CREATE TABLE IF NOT EXISTS patients (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  doctor_id   INTEGER NOT NULL REFERENCES users (id),
  name        TEXT NOT NULL,
  phone       TEXT NOT NULL,                       -- normalised, same as users.phone
  age         INTEGER,
  gender      TEXT NOT NULL DEFAULT '',
  condition   TEXT NOT NULL DEFAULT '',
  diagnosis   TEXT NOT NULL DEFAULT '',
  photo_url   TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_patients_doctor ON patients (doctor_id);
CREATE INDEX IF NOT EXISTS idx_patients_phone ON patients (phone);
CREATE INDEX IF NOT EXISTS idx_patients_doctor_phone ON patients (doctor_id, phone);

-- ------------------------------------------------------- record_sections
-- Fixed order: 1 Documentation, 2 History, 3 Assessment Plan.
-- One row per patient per kind, created with the patient.
CREATE TABLE IF NOT EXISTS record_sections (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id  INTEGER NOT NULL REFERENCES patients (id),
  kind        TEXT NOT NULL CHECK (kind IN ('documentation', 'history', 'assessment')),
  text        TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL,
  UNIQUE (patient_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_sections_patient ON record_sections (patient_id);

-- -------------------------------------------------------- treatment_weeks
-- Week 1, 2, 3, ... (max 52). Undated week = start_date ''.
CREATE TABLE IF NOT EXISTS treatment_weeks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id  INTEGER NOT NULL REFERENCES patients (id),
  week_number INTEGER NOT NULL CHECK (week_number BETWEEN 1 AND 52),
  start_date  TEXT NOT NULL DEFAULT '',
  exercises   TEXT NOT NULL DEFAULT '',
  outcomes    TEXT NOT NULL DEFAULT '',
  goals       TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  UNIQUE (patient_id, week_number)
);
CREATE INDEX IF NOT EXISTS idx_weeks_patient ON treatment_weeks (patient_id);

-- ----------------------------------------------------------------- media
-- Metadata ONLY. The bytes live outside D1 (see storage_url).
-- No count or file-size limits are enforced (removed 2026-12-07):
-- any number of pictures/videos per section/week, any size.
-- size_bytes / sha256 / file_name are still recorded as metadata.
CREATE TABLE IF NOT EXISTS media (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id   INTEGER NOT NULL REFERENCES patients (id),
  target_kind  TEXT NOT NULL CHECK (target_kind IN ('section', 'week')),
  section_kind TEXT CHECK (section_kind IS NULL OR section_kind IN ('documentation', 'history', 'assessment')),
  week_id      INTEGER REFERENCES treatment_weeks (id),
  media_type   TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
  file_name    TEXT NOT NULL DEFAULT '',
  mime_type    TEXT NOT NULL DEFAULT '',
  size_bytes   INTEGER NOT NULL DEFAULT 0,
  storage_url  TEXT NOT NULL DEFAULT '',           -- existing blob URL (Phase 1) or S3 URL (Phase 2)
  storage_key  TEXT NOT NULL DEFAULT '',
  sha256       TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_patient ON media (patient_id);
CREATE INDEX IF NOT EXISTS idx_media_week ON media (week_id);
CREATE INDEX IF NOT EXISTS idx_media_target ON media (patient_id, target_kind, section_kind, week_id);

-- ----------------------------------------------------- treatment_sessions
CREATE TABLE IF NOT EXISTS treatment_sessions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id  INTEGER NOT NULL REFERENCES patients (id),
  doctor_id   INTEGER NOT NULL REFERENCES users (id),
  date        TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_patient ON treatment_sessions (patient_id);

-- ------------------------------------------------------------------- otps
-- 6-digit codes, valid 2 minutes, single-use, hashed. 3 wrong tries lock
-- the account for 15 minutes (users.locked_until).
CREATE TABLE IF NOT EXISTS otps (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  phone       TEXT NOT NULL,
  purpose     TEXT NOT NULL CHECK (purpose IN ('signup', 'login', 'forgot_pin', 'change_pin', 'delete_patient', 'wipe_data')), -- wipe_data added 2026-12-10 (audit M4: fresh OTP before wipealldata)
  code_hash   TEXT NOT NULL,
  name        TEXT NOT NULL DEFAULT '',            -- signup only: pending account name
  email       TEXT NOT NULL DEFAULT '',            -- signup only: pending account email
  role        TEXT NOT NULL DEFAULT '',            -- signup only: pending role
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  INTEGER NOT NULL,
  used        INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_otps_phone_purpose ON otps (phone, purpose, created_at);

-- --------------------------------------------------------- signup_requests
-- Pending signup details, kept separately from otps so a code row never
-- carries account data after use. Rows expire after 10 minutes.
CREATE TABLE IF NOT EXISTS signup_requests (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  phone       TEXT NOT NULL,
  name        TEXT NOT NULL,
  email       TEXT NOT NULL DEFAULT '',
  role        TEXT NOT NULL CHECK (role IN ('admin', 'doctor', 'patient')),
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_signup_phone ON signup_requests (phone, created_at);

-- --------------------------------------------------------------- sessions
-- Server sessions. Only the SHA-256 of the token is stored; the token
-- itself is never stored. Sliding expiry: 1 hour from last activity.
-- After expiry, re-entry is PIN-only via unlockwithpin, allowed while
-- the old token expired less than 24 hours ago (no OTP involved).
CREATE TABLE IF NOT EXISTS sessions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users (id),
  token_hash    TEXT NOT NULL UNIQUE,
  expires_at    INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions (token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

-- ------------------------------------------------------------- login_logs
-- Admin Panel Login Activity log: every login, code and sign-up attempt.
CREATE TABLE IF NOT EXISTS login_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES users (id),
  actor_name  TEXT NOT NULL DEFAULT '',
  event       TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_logs_created ON login_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_logs_user ON login_logs (user_id, created_at DESC);

-- ---------------------------------------------------------------- backups
-- One row per backup. The snapshot JSON itself lives in backup_chunks
-- (chunked because a D1 row may not exceed 2 MB). Last 10 per doctor.
CREATE TABLE IF NOT EXISTS backups (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  doctor_id       INTEGER NOT NULL REFERENCES users (id),
  kind            TEXT NOT NULL DEFAULT 'manual' CHECK (kind IN ('manual', 'auto')),
  created_at      INTEGER NOT NULL,
  snapshot_sha256 TEXT NOT NULL,
  chunk_count     INTEGER NOT NULL DEFAULT 0,
  byte_size       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_backups_doctor ON backups (doctor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS backup_chunks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  backup_id   INTEGER NOT NULL REFERENCES backups (id),
  chunk_index INTEGER NOT NULL,
  chunk_text  TEXT NOT NULL,                       -- <= 1,000,000 chars per chunk
  UNIQUE (backup_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_chunks_backup ON backup_chunks (backup_id, chunk_index);

-- ------------------------------------------------------------------- meta
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);

-- ---------------------------------------------------------- rate_limits
-- H2 (audit 2026-12-10): fixed-window counters for OTP rate limiting.
-- key is "otp:phone:<phone>" (max 5/hour) or "otp:ip:<ip>" (max 20/hour).
-- Rows are tiny and overwritten each window; no retention pruning needed.
CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,
  count        INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
);
