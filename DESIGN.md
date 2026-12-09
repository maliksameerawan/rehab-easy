# Rehab Easy on Cloudflare — Design

## 1. Current data model (from the live existing app)

Inspected via `artifact.list_actions` (slug `rehab-easy`) — the live app
published 57 actions. This pack now implements **49** of them 1:1 in
`src/index.js` with the same names, request fields and specific error
messages. The 5 appointment/payment actions were removed 2026-12-07
(see §5 — appointments and payments were dropped from the app
entirely). No source files were read and the live app was not changed.

Tables (see `migrations/0001_init.sql` for the full DDL):

| Table | What it holds | Key facts |
|---|---|---|
| `users` | Admin/Doctor/Patient accounts | phone UNIQUE (normalised), salted SHA-256 PIN hash, status pending/active/blocked/rejected, duration_key + duration_ends_at, language/mode/backup_frequency, failed_attempts + locked_until, patient_id (patient-role link) |
| `patients` | Doctor-added patients | doctor_id, name, phone, age, gender, condition, diagnosis, photo_url |
| `record_sections` | Documentation / History / Assessment text | one row per patient per kind (UNIQUE), text ≤ 20,000 chars |
| `treatment_weeks` | Weeks 1–52 | week_number UNIQUE per patient, start_date, exercises/outcomes/goals ≤ 10,000 chars each |
| `media` | Photo/video **metadata only** | target section/week, file_name, mime_type, size_bytes, storage_url, sha256. **No count or file-size limits are enforced** (removed 2026-12-07) |
| `treatment_sessions` | Treatment sessions | date, note |
| `otps` | 6-digit codes, hashed | purpose (signup/login/forgot_pin/change_pin/delete_patient), 2-min expiry, single-use, attempts |
| `signup_requests` | Pending signup details | name/email/role, 10-min expiry |
| `sessions` | Server sessions | token **hash** only, **1-hour sliding expiry** from last activity; PIN-only re-entry via `unlockwithpin` while the old token expired < 24h ago |
| `login_logs` | Admin Login Activity log | every login/code/signup attempt |
| `backups` + `backup_chunks` | Backup snapshots | hash, chunk_count, byte_size; snapshot JSON chunked ≤ 1 MB per row |
| `meta` | Key/value flags | future use |

Field lengths mirror the live app's action schemas (name 80, phone 20,
email 120, condition/diagnosis 200).

## 2. D1 limits — where they bite, and how the design answers

Verified 2026-12-07 against current Cloudflare docs and comparisons:

| Limit (Workers Free) | Value | Impact on Rehab Easy |
|---|---|---|
| Storage per database | **500 MB** | Text for 15–20 doctors is kilobytes (even 1,000 patients ≈ 10 MB). Comfortable. |
| Storage per account | 5 GB | One database; no risk at this scale. |
| Rows read / day | **5,000,000** (account-wide) | 20 doctors × ~50 actions/day × a few rows each = thousands. No risk. Lists are capped (login logs LIMIT 200–500). |
| Rows written / day | **100,000** (account-wide) | Same — thousands at most. Bulk restore is the biggest writer and stays far under. |
| Queries fail past daily cap | since 1 Sep 2026 | If the cap is ever hit, queries error until 00:00 UTC reset. At this scale it will not be hit; monitor in D1 Metrics. |
| **Max row size** | **2 MB** | **This is the binding constraint.** A video or a backup snapshot (> 2 MB) can never be one row. Media bytes stay out of D1; snapshots are chunked. |
| Max columns | 100 | Widest table (`users`) has 24. Fine. |
| Queries per Worker invocation | 50 | Batch restores are chunked in groups of 40 statements. |
| Workers requests | 100,000/day, 10 ms CPU | Fine for 15–20 doctors. |
| No interactive transactions | — | Multi-row writes use `db.batch()` (atomic unit in D1). |
| Foreign keys not enforced by default | — | Isolation is enforced **in code on every query** (doctor_id filter + ownership checks). `REFERENCES` in the schema are documentation only. |

## 3. Media + backups — the honest answer

**Photos/videos cannot live in D1.** D1's 2 MB max row is smaller than
one photo, let alone a video.

- **R2 would be the natural Cloudflare home (10 GB free) — but it
  needs a card/PayPal on file to enable, even for $0 use.** Zack's
  rule is no card, so R2 is out for now.
- **Phase 1 (this pack): media bytes stay in the existing existing blob storage
  storage.** The `media` table stores file_name, mime_type, size,
  SHA-256 and the blob URL; the Worker never receives media bytes.
  Nothing new to buy, nothing new to trust, no migration of bytes.
- **Phase 2 (optional, later):** a no-card S3-compatible file store.
  Research reported Neon Object Storage at 5 GB free per project —
  **verify that in Neon's dashboard before relying on it.** The Worker
  has a `requestmediaupload` action reserved for presigned PUT URLs;
  today it fails honestly (`media_store_not_configured`) instead of
  pretending uploads work.
- **Backups:** a snapshot is the doctor's full text data as JSON
  (patients, sections, weeks, media *metadata*, sessions) — no media
  bytes, no appointments, no payments — so snapshots stay small.
  Because a snapshot could still pass 2 MB one day, it is stored in
  ~1 MB chunks (`backup_chunks`) with a SHA-256 hash checked on
  restore. Last 10 per doctor, restore needs `RESTORE`.
- **Auto-backup honors `backup_frequency`** (fixed 2026-12-07; the old
  code backed weekly/monthly doctors up daily): daily ≥ 24h, weekly
  ≥ 7d, monthly ≥ 30d since the last backup (manual or auto — both
  update `last_backup_at`). The cron fires daily at 03:19 PKT.
- **Restore safety (2026-12-07):** `restorebackup` validates
  everything before deleting anything — chunk count, SHA-256, JSON
  parse, snapshot structure (arrays, patient ownership, child rows
  pointing at snapshot patients, no duplicate section/week keys) and
  app/doctor ownership. It then stores a safety backup of the doctor's
  current data (returned as `safetyBackupId`, stored with kind
  "manual" because the schema only allows 'manual'/'auto'; the
  `backup_restored` log line names its id) before replacing data. **Residual risk:** D1
  has no interactive transactions; a restore of ≤ 50 statements runs
  as one atomic `batch()`, but a larger restore spans several batches
  and a mid-restore failure could leave partial data — recover by
  restoring the safety backup (`safetyBackupId`).
- **Media limits removed (2026-12-07):** the Worker no longer
  enforces any picture/video count per section/week or any file-size
  cap. `addmedia` still records `sizeBytes`, `sha256` and
  `file_name` as metadata. Media bytes stay in existing blob storage in
  Phase 1; D1 holds metadata + URL only.

## 4. Security — same as the live app

- PIN: salted SHA-256 (per-user random salt). OTP: SHA-256 hash,
  2-minute expiry, single-use. Neither is ever returned by the API.
  (bcrypt is not available in Workers; SHA-256 + salt is the
  Workers-native equivalent — same "hashed, never visible" guarantee.)
- Sessions: random 32-byte token; only its SHA-256 is stored; **1-hour
  sliding expiry** from last activity (every authenticated call
  refreshes `expires_at` to now + 1h); PIN change / reset ends all
  sessions. After expiry, `unlockwithpin` re-enters with the PIN only
  (no OTP) while the old token expired less than 24 hours ago; a
  wrong PIN counts toward the same 3-strike 15-minute lock as login,
  and pending/blocked/rejected/locked/expired accounts get the same
  specific errors as login.
- 3 wrong PINs or OTPs → 15-minute lock (`locked_until`). The OTP lock
  is a real database lock: on the 3rd wrong code `verifyOtp` force-locks
  the account and logs `account_locked` (fixed 2026-12-07 — before, the
  lock ran through the PIN-tries counter, which wrong OTPs never
  increment, so the API claimed `locked:true` while the account stayed
  open; QA 5A T22). The code itself is also marked used after 3 wrong
  guesses, so it cannot be guessed further.
- Duration: approval starts the clock; expired duration blocks login.
- Admin cannot see any PIN hash (the API strips `pin_hash`/`pin_salt`
  from every user object).
- `wipealldata` is Admin-only and needs confirm `WIPE`.

## 5. API contract (for the frontend rebuild)

- Base: `POST /api/<action>` (49 actions — see removed list below),
  `GET /api/health`, `GET /` (status).
- Auth: `body.token` or `Authorization: Bearer <token>`. Sessions
  expire **1 hour** after the last authenticated call (sliding).
- **Removed actions (2026-12-07 — appointments and payments were
  dropped from the app; calls to them now return `Unknown action`):
  `addappointment`, `setappointmentstatus`, `deleteappointment`,
  `addpayment`, `deletepayment`.** `getdoctorhome` no longer returns
  `upcomingAppointments`, `paymentTotal` or `paymentCount`;
  `listpatientextras` returns only `sessions`. Backup snapshots
  contain no appointments or payments.
- **PIN-only re-entry — `unlockwithpin`:** `POST /api/unlockwithpin`
  with `{ phone, pin, oldToken }`. The old token's hash must exist
  and have expired less than 24 hours ago. No OTP is involved.
  On success: `{ ok: true, token, user }` with a fresh 1-hour
  session (the old session row is deleted). Wrong PIN counts toward
  the same 3-strike 15-minute lock as login; pending, blocked,
  rejected, locked or duration-expired accounts get the same
  specific errors as login; an unknown or too-old token returns
  "Your session has ended. Please log in again." (401).
- Media upload (Phase 1): client uploads bytes to the blob store
  first, then calls `addmedia` with `storageUrl` (+ `storageKey`,
  `sha256`, `sizeBytes`). **No count or file-size limits are enforced
  server-side any more** (was 5 pics / 3 videos per target, 5 MB /
  15 MB — removed 2026-12-07); metadata is still recorded.
- Responses: `{ ok: true, ... }` or `{ ok: false, error: "<specific
  English message>", ... }`. Specific errors are kept from the live
  app (e.g. "Phone number doesn't match — no account is registered
  with this number.", "PIN incorrect. 2 tries left before a 15-minute
  lock.", "Please ask your doctor to add you first.").
- Email failure never blocks a flow: OTP responses carry
  `{ emailed: false, testCode: "<6 digits>", note: "..." }` and the
  client shows the Test Only box; when `emailed: true`, no `testCode`
  is present and the box stays hidden.
- Patient views: `getpatientrecord` / `getmyrecord` return
  `view: "patient"` with current/upcoming/not-added weeks only and
  `doctorName` only. Undated weeks report `status: "not_added"`,
  never "upcoming".
- Backups: `backupnow` → `{ backupId, sha256, byteSize }`;
  `restorebackup` needs `{ backupId, confirm: "RESTORE" }` and returns
  `{ restoredBackupId, safetyBackupId }`.

## 6. What is NOT in this pack (deliberately)

- **The frontend.** The screens must be rebuilt as a static site
  served by the Worker (`[assets]` in wrangler.toml) reusing this API
  contract. That is the biggest remaining job (2–4 days).
- **Live data migration.** No patient data was moved. The export path
  is in `scripts/export-plan.md`.
- **R2 / card / paid plan.** Nothing bought, nothing that needs a card.
