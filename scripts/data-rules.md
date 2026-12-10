# Rehab Easy — Data Integrity Rules (Cloudflare / D1 version)

**Status:** Rulebook only. No data has been moved. No live system was touched.
**Date:** 2026-12-07 (evening, PKT). **Applies to:** the Cloudflare Workers + D1
rebuild in this pack (`src/index.js`, `migrations/0001_init.sql`, `DESIGN.md`,
`scripts/export-plan.md`). **Live D1 `rehab-easy`
(ID `05eab77d-a805-4d33-adad-84d4a36c43be`) is EMPTY (0 tables) — this file
moves nothing and authorises no import on its own.**

**Sources grounded in this pack (read 2026-12-07 ~22:40–22:50 PKT):**
`DESIGN.md` §§1–5, `migrations/0001_init.sql` (13 `CREATE TABLE` statements),
`src/index.js` (1,264 lines — `normalizePhone`, `accountUsable`,
`durationEndsAt`, `publicUser`, `logEvent`, `loadPatientForDoctor`,
`fullPatientRecord`, `addmedia`, `storeBackup`/`restorebackup`, admin
actions, auth actions), `scripts/export-plan.md` (§§0–10, rewritten
2026-12-07 evening).

**Precedence rule:** where this file and another pack file disagree, the
**latest Zack rules win**: payments/appointments REMOVED; 1-hour sliding
session + PIN-only re-entry; **no** media count/size limits; old login logs
are NOT imported (fresh start). Known disagreements inside the pack are
listed in §8 — do not silently pick the stale copy.

**Scope note:** the pack files were being edited by other teams during this
write (timestamps 17:39–17:40 UTC / 22:39–22:40 PKT on `DESIGN.md`,
`src/index.js`, `migrations/0001_init.sql`, `scripts/export-plan.md`).
Re-verify §8 against the pack before any import runs.

---

## 0. Ground rules (apply to every rule below)

1. **D1 enforces no foreign keys by default.** The `REFERENCES` clauses in
   `migrations/0001_init.sql` are documentation only. Every isolation and
   ownership guarantee in this file is enforced **in Worker code, on every
   query** — a missing `doctor_id` filter is a data leak, not a style issue.
2. **Fail closed.** Any check that cannot be proven (unknown owner, ambiguous
   identity, hash mismatch, expired duration) denies the action with the
   specific error from the live app. Never guess, never silently fix a row.
3. **Never invent identifiers.** IDs, phones and names are copied from the
   export/live record exactly; import preserves original IDs (see §7).
4. **No secrets in any file, log, export, report or chat message** — see §4.
   This file contains no API key, password, PIN, OTP or token.

---

## 1. Per-doctor isolation — on import AND on every query

### 1.1 Ownership map (who owns what)

| Table | Owner key | Rule |
|---|---|---|
| `users` (doctor role) | own `id` | A doctor is exactly one row. `users.phone` is UNIQUE (normalised, §2.1). |
| `patients` | `doctor_id` | Created only by that doctor. No `UNIQUE` on `(doctor_id, phone)` in the schema — see §2.4 edge case. |
| `record_sections` | via `patient_id` → patient's `doctor_id` | One row per patient per kind (`documentation`/`history`/`assessment`), `UNIQUE (patient_id, kind)`. Fixed order: 1 Documentation, 2 History, 3 Assessment Plan. |
| `treatment_weeks` | via `patient_id` | `week_number` 1–52, `UNIQUE (patient_id, week_number)`. |
| `media` | via `patient_id` (+ `week_id` where target is a week) | Metadata only (§5). A week target must belong to the same patient (`week_id` + `patient_id` both checked). |
| `treatment_sessions` | `doctor_id` + `patient_id` | Treatment sessions only. Not to be confused with auth `sessions` (§4.4). |
| `backups` / `backup_chunks` | `doctor_id` | One doctor's snapshot contains only that doctor's patients/sections/weeks/media/sessions. Last 10 per doctor (§5.4). |
| `login_logs` | `user_id` (nullable) | Globally visible to Admin only (§6). A doctor never sees another doctor's logs; `adminlistusers` shows a doctor only their own 5 most recent entries. |
| `otps`, `signup_requests`, `sessions` (auth) | `phone` / `user_id` | Transient, per-account, never shared across accounts (§4). |

### 1.2 The query pattern (mandatory, no exceptions for doctor-scoped data)

- **Every read/write/delete on a doctor-owned row must filter by the
  caller's identity first**, e.g. `SELECT * FROM patients WHERE id = ?
  AND doctor_id = ?` (`loadPatientForDoctor` in `src/index.js`).
  The same pattern is used by `getpatientrecord`, `savesection`,
  `addweek`/`updateweek`, `addmedia`, `deletepatient`, `listbackups`,
  `deletebackup`, `restorebackup` (backup row checked by `id AND
  doctor_id`), and the doctor home/list endpoints (`WHERE doctor_id = ?`).
- **Ownership is checked before the row is returned or mutated.** A
  doctor asking for another doctor's patient ID gets `Patient not
  found.` (404) — never the row, never a hint that it exists under
  another doctor.
- **List endpoints are scoped, never global, for doctors:**
  `listpatients`, doctor home counts/recent patients, `listbackups`
  (`LIMIT 10`, own `doctor_id` only).
- **A patient-role caller is scoped even tighter** (§2.5): they may
  address exactly one patient — the one linked by their own
  `users.patient_id` — anything else is 403 `You can only view your own
  record.`

### 1.3 What must never leak across doctors

Patients, record-section text, treatment weeks, media metadata **and**
media URLs, treatment sessions, backups and backup contents, and login
activity. A media `storage_url` is per-patient data: listing another
doctor's patients' URLs is a leak even though the bytes live outside D1.

### 1.4 The Admin exception (narrow, and still bounded)

- Admin-only actions (`adminlistusers`, `adminlistpatients`,
  `admindoctorrecords`, `adminsetuserstatus`, `adminsetduration`,
  `wipealldata`, Login Activity list) intentionally see across doctors —
  that is the Admin's job. They still **never** return `pin_hash` /
  `pin_salt` (§4.5), and `wipealldata` needs confirm `WIPE` and deletes
  everything (including logs — §6.4).
- The first Admin account is created only when no Admin exists
  (`getbootstrap`); it is active immediately, Lifetime. There is no
  back-door Admin PIN (§4.3).

### 1.5 Isolation on import

- **Exports are per doctor, never one dump.** One file per doctor (plus
  one Admin file: users row only — Admin has no patients), as specified
  in `scripts/export-plan.md` §2 step 4. An export file must contain
  rows for exactly one `doctor_id` (+ that doctor's `users` row).
- The importer must verify, before inserting anything, that **every**
  row in the file belongs to that one doctor (patients, sections, weeks,
  media, treatment sessions). A file mixing two doctors' rows is
  rejected whole — import nothing, report it.
- Import is additive and idempotent-ish: re-running the same file must
  not duplicate rows (explicit IDs; `INSERT OR REPLACE` per row only
  within the same import run). Never import into a D1 that already holds
  different live data without `--force` plus a written reason.
- **D1 limits the import must respect:** 500 MB per database; max row
  2 MB (snapshots chunked, §5.4); max 50 statements per `db.batch()`
  call — use groups of 40, as `restorebackup` already does; 5M rows
  read / 100k rows written per day, account-wide, reset 00:00 UTC
  (queries fail past the cap).

---

## 2. Patient identity — name AND phone must both match

### 2.1 Phone normalisation (exact rule, `normalizePhone` in `src/index.js`)

Applied to **every** phone before any lookup, signup, insert or compare —
on the live app and on import. Two spellings of one number are one account.

1. Trim; strip spaces, dashes and parentheses.
2. If it starts with `+`, keep it as-is.
3. Else if it starts with `00`, replace `00` with `+`.
4. Else if it starts with `0`, replace the leading `0` with `+92`
   (Pakistan default).
5. Else if it is exactly 10 digits starting with `3` (`3xxxxxxxxx`),
   prefix `+92`.
6. Else prefix `+`.

So `0300 4126983`, `+92 300 4126983`, `0300-4126983` and `3004126983` are
all `+923004126983`. **Consequence:** `users.phone` is UNIQUE on the
normalised form — one account per phone number, across all roles. Import
must normalise first, then de-duplicate; a collision after normalisation
stops the import for that row (resolve by hand, never merge silently).

- **Caution (verified behaviour, not a bug to fix here):** the leading-`0`
  rule assumes Pakistan. A non-Pakistani number typed without `+` can be
  mis-normalised. Do not "fix" numbers by hand at import — record the
  anomaly and ask the doctor.
- Emails are lowercased on signup (`String(b.email).trim().toLowerCase()`).
  Names are compared case-insensitively after trimming (see §2.2).

### 2.2 The both-match rule

A patient account can be created **only if a doctor has already added
that person as a patient row**, and **both** fields match that row:

- `phone` — after normalisation (§2.1), equal to the patient row's phone;
- `name` — `trim().toLowerCase()` on both sides must be equal
  (`sameName` in `src/index.js`).

This is checked **twice** in the Worker: at `requestsignupcode` and again
at `completesignup` (the row could have changed between code request and
completion). A match links the new `users` row to the patient row via
`users.patient_id`. A patient signup is **active immediately** (no Admin
approval, unlike doctors).

### 2.3 Mismatch — exact behaviour

- **Either field fails → the same single error, no detail about which
  field was wrong:**
  > `Please ask your doctor to add you first.`
  > (`errorCode: "patient_not_added"`, hint: `Ask your doctor to add you first.`)
- The response must **not** reveal whether the phone exists, whether the
  name was close, or which doctor (if any) holds the row.
- **UI requirement (frontend, not yet verified in the Worker):** on this
  error the patient screen must offer **Edit details** — re-enter name
  and phone and try again — not a dead end. The API returns
  `errorCode` + `hint` for the frontend to render this; the Worker
  itself does not render the button (see §8 — unverified).
- A doctor who has not added the patient cannot be bypassed: there is
  no self-serve patient signup, no Admin override for the both-match
  rule, and no "add yourself" path.

### 2.4 Ambiguity edge — same phone under two doctors (unresolved)

- The `patients` table has **no unique constraint on
  `(doctor_id, phone)`**, and signup lookup is `SELECT * FROM patients
  WHERE phone = ?` (first row wins), then the name check against that
  one row.
- If two doctors each added the same phone number with different names,
  signup can match the wrong doctor's row or fail the name check
  arbitrarily depending on row order. **Rule:** the importer must
  detect duplicate normalised phones across different `doctor_id`s
  before import and report them; the affected patient signup stays
  blocked until a doctor corrects their patient row. Do not pick a
  winner silently. (Whether the live app should enforce uniqueness is
  a product decision for Zack, not an import-time fix.)

### 2.5 What a patient sees (and never sees)

Verified in `fullPatientRecord` (`getpatientrecord` / `getmyrecord`,
`view: "patient"`):

- **Only their own record** — `users.patient_id` must equal the
  requested `patientId`, else 403. No patient list, no other patients.
- **Weeks: current + upcoming + not-added only.** Past/completed weeks
  are hidden from patients. Undated weeks report `status: "not_added"`,
  never `"upcoming"`.
- **Doctor's name only.** The patient view returns `doctorName` (a
  string) — never the doctor's photo, qualification, clinic, timings,
  bio, phone, email or contact details.
- The patient sees their own record sections (Documentation / History /
  Assessment Plan) and their own section/week media. They cannot edit
  anything (all write actions are doctor-role only).

---

## 3. Duration / expiry handling on import

### 3.1 Fields and values (`users.duration_key`, `users.duration_ends_at`)

| `duration_key` | Meaning | `duration_ends_at` |
|---|---|---|
| `lifetime` | Never expires | `NULL` |
| `7days` | 7 days | approval/set time + 7 × 24h |
| `1month` | 30 days (not a calendar month) | approval/set time + 30 × 24h |
| `6months` | 180 days (not a calendar half-year) | approval/set time + 180 × 24h |

Computed by `durationEndsAt(key)` in `src/index.js`. Only these four
keys are valid (enforced by a `CHECK` constraint).

### 3.2 The clock starts at approval — never before

- A doctor signs up `pending` with default `duration_key = 'lifetime'`,
  `duration_ends_at = NULL`. **Pending time does not consume duration.**
- On Admin **approve**, the Worker recomputes `duration_ends_at` from
  the doctor's *current* `duration_key` at that moment
  (`adminsetuserstatus`: approve → `durationEndsAt(target.duration_key)`).
  So: if the Admin sets a duration **before** approving, approval uses
  that key; if the Admin approves first (Lifetime) and sets a duration
  later, the clock starts at the later set time, not at approval.
  **Record which order was used** — it changes the expiry date.
- `adminsetduration` always recomputes from **today** (the day the Admin
  sets it). Setting a duration on an already-active doctor restarts
  that doctor's clock from the set date.
- **Unblock does NOT restart the clock.** `unblock` sets status `active`
  but keeps the existing `duration_ends_at`. Unblocking a doctor whose
  duration already expired leaves them expired — they still cannot log
  in until the Admin extends the duration.

### 3.3 Statuses and login blocking (`accountUsable`, checked in this order)

| `status` | Login result |
|---|---|
| `pending` | Blocked — `Your account is waiting for Admin approval. Please contact the Admin.` |
| `rejected` | Blocked — `Your account was not approved. Please contact the Admin.` |
| `blocked` | Blocked — `Your account is blocked. Please contact the Admin.` |
| `active` + `locked_until` in future | Blocked — locked 15 minutes (§4.6) |
| `active` + `duration_ends_at` ≤ now | Blocked — `Your account duration has ended. Please contact the Admin.` |
| `active`, none of the above | Allowed (then Phone + PIN + email OTP, §4) |

- Expired duration blocks **login and PIN-only re-entry alike**
  (`unlockwithpin` returns the same specific errors as login).
- **On import:** preserve `status`, `duration_key` and
  `duration_ends_at` exactly as exported. **Do not recompute**
  `duration_ends_at` from the import date — that would silently extend
  or shorten a doctor's paid/approved period.
  - For a **pending** doctor, `duration_ends_at` stays as exported
    (normally `NULL`); approval after import recomputes it (§3.2).
  - For an **already-approved** doctor, the exported `duration_ends_at`
    is the truth. If it is already past on arrival, the importer must
    **report the account as "expired on arrival"** and leave it
    expired — the Admin extends it deliberately via `adminsetduration`
    (clock restarts from that day). Never auto-extend at import.
- Reset on import: `failed_attempts` → `0`, `locked_until` → `NULL`
  (a lock from the old app does not carry over). Language/mode/
  `backup_frequency`/`patient_id` are preserved as exported.

---

## 4. What is NEVER imported / NEVER stored in plain form

### 4.1 The never-import matrix

| Item | Exported? | Imported to D1? | Rule |
|---|---|---|---|
| PIN hash (`pin_hash`) / salt (`pin_salt`) | **No — blanked/omitted** | **No** — importer writes `''` (empty string; columns are `NOT NULL`, so empty, not NULL) | §4.3 |
| OTP codes (plain **or** hashed) | **No** | **No** | §4.6 — 2-min expiry, dead by migration time |
| Session tokens (plain **or** hashed) | **No** | **No** | §4.4 — tied to the old server; all users log in fresh |
| `signup_requests` | No | No | 10-min pending signups; anyone mid-signup re-does signup on Cloudflare |
| `meta` | No | No | Cloudflare starts with its own defaults |
| Appointments / payments | **No — feature removed** | **No — ever** | §4.2 |
| `login_logs` (old) | Audit only | **No — fresh start** | §6.3 (conflicts with `export-plan.md` §§2–3 — see §8) |
| `backups` snapshot chunks (`backup_chunks`) | No | **No** | §5.4 — old snapshots stay on the live app |
| Media bytes | **No** | **No** | §5 — metadata + URL only |
| API keys / passwords | **No** | **No** | Never in any export, log or report |

**Export-file check (mandatory, before import):** grep the export JSON
for `pin_hash`, `pin_salt`, `code_hash`, `token_hash` — all must be
absent. If any appears, stop: the export is invalid, import nothing.

### 4.2 Appointments / payments — removed, never move

Both features were removed from the app entirely on 2026-12-07. There
are no `appointments` / `payments` tables in `migrations/0001_init.sql`
(verified: 13 tables, neither present), no such actions in the Worker
(calls return `Unknown action`), no such screens, and no such data in
backups/snapshots. Rules:

- `exportalldata` must **omit** the `appointments` / `payments` keys
  entirely (not even empty arrays).
- The importer **rejects** a file containing non-empty
  `appointments`/`payments` arrays (fail closed, report counts, import
  nothing) and drops empty arrays with a warning.
- After import, `appointments`/`payments` must be non-existent as
  tables — there is nothing to count. (Any pack text telling you to run
  `SELECT COUNT(*) FROM appointments` is stale — see §8.)

### 4.3 PINs — cannot move, ever

- PINs are stored **only** as salted SHA-256: `pin_hash =
  SHA-256(salt + ":" + PIN)` with a per-user random salt (`pin_salt`).
  The plain PIN is never stored, never logged, never returned by any
  API action. (bcrypt is unavailable in Workers; salted SHA-256 is the
  Workers-native equivalent — same "hashed, never visible" guarantee.)
- PIN rules: 4–8 digits, digits only.
- **Every moved user sets a new PIN on first Cloudflare login via
  Forgot PIN** (email OTP, 2 minutes, single-use), because the export
  carries no PIN material at all and the importer writes empty strings.
  With an empty `pin_hash`, **no PIN works** — including the old one.
  That is intentional, not a bug.
- **Tell every user BEFORE the move, in these words (adapt the name,
  keep the meaning):** "First login on the new app needs a new PIN —
  your old PIN will not work there. Use Forgot PIN, get the code by
  email, and set a new PIN. Do not try your old PIN first."
- **Warn explicitly: do NOT try the old PIN 3 times.** 3 wrong PINs =
  15-minute lock (§4.6). The Admin does the same Forgot PIN flow for
  their own moved account — there is no back-door Admin PIN.
- PIN change / PIN reset **ends all sessions** for that user
  (`endAllSessions`) — the user logs in again with the new PIN.

### 4.4 Sessions — hash only, 1 hour, PIN-only re-entry

- Sessions are random 32-byte tokens; **only the SHA-256 hash is
  stored** (`sessions.token_hash`, UNIQUE). The token itself is never
  stored, never logged, never returned except once to its owner at
  login/unlock.
- **1-hour sliding expiry** from last activity (`SESSION_TTL_MS` =
  3,600,000 ms): every authenticated call refreshes `expires_at` to
  now + 1 hour. After expiry the session is dead.
- **PIN-only re-entry (`unlockwithpin`):** within 24 hours after the
  old token expired (`UNLOCK_WINDOW_MS`), the user re-enters with
  **PIN only — no OTP**. Requirements: the old token's hash must exist
  and have expired < 24h ago; the PIN must be correct (wrong PIN counts
  toward the same 3-strike lock); pending/blocked/rejected/locked/
  duration-expired accounts get the same specific errors as login.
  On success a fresh 1-hour session is issued and the old session row
  is deleted. Older than 24h → `Your session has ended. Please log in
  again.` (401) — full Phone + PIN + OTP login required.
- Auth tokens travel as `body.token` or `Authorization: Bearer <token>`.

### 4.5 What the Admin can never see

- **Any PIN — ever.** The API strips `pin_hash`/`pin_salt` from every
  user object (`publicUser` in `src/index.js`), including
  `adminlistusers` and `admindoctorrecords`. The Admin sees names,
  phones, emails, roles, statuses, durations, patient counts and recent
  login activity — never PIN material, never OTP codes (only hashes are
  stored, and the Test Only code is returned only to the requesting
  user when email fails, never to the Admin).
- The Admin cannot change their own account status
  (`adminsetuserstatus` refuses self-changes).

### 4.6 OTPs and locks

- OTP: **6 digits, valid 2 minutes, single-use.** Only the SHA-256
  (`otps.code_hash`) is stored. Issuing a new code for the same phone +
  purpose invalidates older unused codes. Verifying marks the code
  `used = 1`. Purposes: `signup`, `login`, `forgot_pin`, `change_pin`,
  `delete_patient`.
- **3 wrong PINs or OTPs → 15-minute lock** (`locked_until` = now +
  15 min; `failed_attempts` resets to 0 when the lock is applied).
  Wrong attempts tell the user how many tries are left
  (`PIN incorrect. 2 tries left before a 15-minute lock.`;
  `The code is incorrect. 2 tries left.`). A successful login/OTP
  clears `failed_attempts` and `locked_until`.
- Email failure never blocks a flow: OTP responses carry
  `{ emailed: false, testCode: "<6 digits>", note: "..." }` and the
  client shows the Test Only box; when `emailed: true`, no `testCode`
  is present and the box stays hidden. (Brevo sender
  `Rehab Easy <rehabeasyapp@gmail.com>`, free 300 emails/day.)

---

## 5. Media integrity

### 5.1 Required metadata — every media row, no exceptions

Stored in D1 (`media` table). **Bytes never go in D1** (a single video
can exceed D1's 2 MB max row).

| Field | Required? | Notes |
|---|---|---|
| `patient_id` | Yes | Must belong to the importing doctor (§1.5) |
| `target_kind` | Yes | `section` or `week` |
| `section_kind` | If target is `section` | `documentation` / `history` / `assessment` |
| `week_id` | If target is `week` | Must belong to the same `patient_id` |
| `media_type` | Yes | `image` or `video` |
| `file_name` | **Yes** | Original file name |
| `mime_type` | **Yes** | e.g. `image/jpeg`, `video/mp4` |
| `size_bytes` | **Yes** | Bytes as reported at upload; `0` means "unknown", not "empty" — flag it |
| `storage_url` | **Yes — hard requirement** | `addmedia` fails without it (`The file could not be uploaded. Please try again.`) |
| `storage_key` | Yes (may be `''`) | Blob-store key for Phase 2 |
| `sha256` | **Yes** | SHA-256 of the file bytes; the integrity anchor (§5.3) |
| `created_at` | Yes | ms epoch |

- The Worker code defaults `file_name`/`mime_type`/`sha256` to `""`
  when absent — that is tolerance, not permission. **The importer must
  reject (skip + list in the import report) any media row missing
  `file_name`, `mime_type`, `storage_url` or `sha256`**, rather than
  storing a blank and losing the ability to ever verify that file.
- Phase 1: bytes stay in the existing blob storage; D1 holds
  metadata + URL only. The Worker never receives media bytes.
  `requestmediaupload` (presigned PUT for a future Phase 2 store) fails
  honestly today (`media_store_not_configured`) — never pretend an
  upload worked.

### 5.2 No size / count limits — and the honest consequence

- **Removed 2026-12-07:** no limit on pictures/videos per section or
  week, and no file-size cap (was 5 pics / 3 videos per target,
  5 MB picture / 15 MB video). Any number, any size.
- **Storage-growth consequence, stated plainly:** D1 itself stays
  small — one media row is a few hundred bytes of metadata, so even
  thousands of media rows are kilobytes in D1 and do not touch the
  500 MB database cap or the 2 MB row cap. **The growth lands entirely
  on the blob store (existing blob storage, Phase 1), which has no
  per-doctor quota, no cap, and no server-side rejection any more.**
  One doctor uploading many large videos can grow blob usage without
  bound, with no warning in the app. Because `size_bytes` is still
  recorded on every row, growth is at least auditable per doctor
  (`SUM(size_bytes) GROUP BY patient/doctor`) — monitor it. If blob
  usage becomes a problem, the fix is a quota/cap decision by Zack
  (re-introduce limits, per-doctor quotas, or a Phase 2 store) — not a
  silent import-time trim. **Never drop or down-sample media at import
  to save space.**
- Backup snapshots are unaffected by media size: they carry metadata
  only, so snapshot size grows with row *count*, not with file bytes.

### 5.3 Integrity checks

- `sha256` in D1 must equal the export's `sha256` for every imported
  media row (compare the value carried over; bytes are **not**
  re-downloaded or re-hashed at import — that would defeat Phase 1).
- If a blob URL stops working later, that is a Phase 2 (new file store)
  problem, not an import failure — but record the dead URL when found.
- **Backups reference media metadata only, never duplicate bytes.**
  A snapshot lists the doctor's `media` rows (same fields as §5.1);
  restore re-inserts those metadata rows with original IDs. The same
  `storage_url` + `sha256` is reused — a restore must never re-upload
  or duplicate the bytes, and two media rows pointing at the same URL
  are two references to one file, not two files.

### 5.4 Backups — last-10 rule, hash check, no old snapshots

- A backup is one doctor's full text data as JSON (patients, sections,
  weeks, media **metadata**, treatment sessions) — no media bytes, no
  appointments, no payments. Stored chunked in `backup_chunks`
  (≤ 1,000,000 chars per chunk, because a D1 row may not exceed 2 MB),
  with `snapshot_sha256` on the `backups` row.
- **Last 10 per doctor, enforced by pruning:** after storing a backup,
  older backups beyond 10 are deleted with their chunks
  (`storeBackup`). `listbackups` returns at most 10, own doctor only.
- **Restore:** needs `{ backupId, confirm: "RESTORE" }`, the backup
  row must belong to the caller (`id AND doctor_id`), chunks are
  re-joined and the SHA-256 is recomputed — **if it does not match,
  the restore fails and nothing is restored**
  (`This backup failed its integrity check and was not restored.`).
  Restore is atomic-ish via `db.batch()`; it replaces that doctor's
  data only.
- **Old snapshots do NOT move.** Live-app backup snapshots are built by
  the old snapshot shape and their chunks are never imported. After
  import, each doctor runs **Backup Now once on Cloudflare** — that
  fresh, hash-verified backup is backup #1 on Cloudflare. Old backups
  stay on the live app as the rollback copy until the parallel-run week
  ends. Do not promise old snapshots are restorable on Cloudflare —
  they are not, by design.

---

## 6. Login-log rules

### 6.1 What is logged

Every login / code / signup attempt is logged via `logEvent` into
`login_logs` (`user_id`, `actor_name`, `event`, `detail`, `created_at`
ms epoch). Verified events in `src/index.js`:

- Signup: `signup_code_requested`, `signup_completed`
  (detail `role=<role> status=<status>`)
- Login: `login_blocked` (detail = the blocking error),
  `login_wrong_pin`, `login_code_issued` (`emailed` or `test_box`),
  `login_wrong_code`, `login_success` (`role=<role>`), `logout`
- PIN-only re-entry: `unlock_blocked`, `unlock_wrong_pin`,
  `unlock_success`
- PIN: `forgot_pin_code_issued`, `pin_reset`, `pin_changed`
- Lock: `account_locked` (on the 3rd wrong try)
- Admin: `admin_approve` / `admin_reject` / `admin_block` /
  `admin_unblock`, `admin_set_duration`
- Patients/backups: `patient_added`, `patient_deleted`,
  `backup_created`, `backup_restored`, `auto_backup_failed`

Logging must never break the request: `logEvent` catches its own
errors. A failed log write is silent; the request still completes.

### 6.2 Admin Login Activity — search + filter

- Admin-only list, newest first (`ORDER BY created_at DESC`).
- **Search:** matches `actor_name`, `event` or `detail`
  (`LIKE %search%`).
- **Filter:** exact `event = ?` (e.g. all `login_wrong_pin`).
- **Limit:** default 200, clamped to 1–500. (The `DESIGN.md` §2 note
  "login logs LIMIT 200–500" is this clamp.)
- **Logs contain no secrets:** `detail` holds roles, statuses and
  names/phones only — never a PIN, OTP code, token or hash. Verify this
  when adding any new event.

### 6.3 Old logs are NOT imported — fresh start

- Cloudflare `login_logs` starts **empty**. No live-app log rows are
  exported or imported, in any quantity. The Admin Login Activity on
  Cloudflare records only what happens on Cloudflare, from go-live.
- Rationale: logs are audit history of the old system (including the
  2026-12-07 wipe and the Admin recreation); carrying them over would
  mix two systems' histories and their `user_id`s would not line up
  with imported IDs. The live app keeps its own logs as the rollback
  record for the parallel-run week.

### 6.4 Logs are not permanent

- `wipealldata` (Admin-only, confirm `WIPE`) deletes `login_logs`
  along with everything else. There is no separate log archive. If an
  audit trail must survive a wipe, export the logs **before** wiping —
  that is a deliberate Admin decision, not an automatic behaviour.

---

## 7. Import verification checklist (run before anyone logs in)

Derived from `scripts/export-plan.md` §8; the **fresh-start decision
rule** (§7.1) comes first — most imports should not happen at all.

### 7.1 Decide first: migrate vs fresh start

Count **migratable rows** = `users + patients + record_sections +
treatment_weeks + media + treatment_sessions` (excludes logs, backups,
OTPs/sessions/signup requests, appointments/payments — none of those
migrate).

- **≤ 20 migratable rows AND ≤ 3 patients → FRESH START.** Do not
  build the export, do not import. Recreate accounts by normal signup
  on Cloudflare, approve in Admin Panel, re-add patients by hand.
- **> 20 rows OR ≥ 4 patients OR any media rows → export** per §2 of
  `export-plan.md` and the rules in this file.
- Expected live state (2026-12-07 evening, **unverified — count live
  first**): production data was wiped during a test-data cleanup;
  Zack recreated the Admin account himself. Expected migratable rows:
  **1** (Admin only), 0 patients, 0 media → fresh start. If Zack has
  added real patients since, the count — and the decision — can flip.

### 7.2 Preconditions (all must be true)

- [ ] Live existing app's current UI edit is finished (no concurrent edit).
- [ ] Cloudflare backend deployed + `emailOtpEnabled: true`.
- [ ] Full phone test passed (DEPLOY.md step 6): signup → approval →
      login → patient → record → media → backup → restore, on a real phone.
- [ ] D1 schema applied; D1 still empty of real data.
- [ ] Live app frozen for the migration window (no new patients,
      records, weeks or media until the switch is confirmed). Nothing
      is ever deleted from the live app — it stays as the one-week
      rollback.

### 7.3 Import sequence (only if §7.1 says "migrate")

1. **Dry-run first:** validate the JSON, check every referenced ID,
   report exact row counts it *would* insert per table. Insert nothing.
   Fix mismatches before proceeding.
2. **Real import, in dependency order, original IDs preserved:**
   `users` → `patients` → `record_sections` → `treatment_weeks` →
   `media` → `treatment_sessions`. (No `login_logs`, no `backup_chunks`,
   no appointments/payments — §§4, 6.3.)
3. **Per-row checks at import:** phone normalisation (§2.1) + duplicate
   detection (§2.4); both-match data is *not* re-checked at import
   (patient rows are the source of truth — the both-match rule applies
   at signup, §2.2); media rows complete per §5.1 (skip + list failures);
   duration/status preserved per §3.3; PIN fields blank (§4.3);
   `failed_attempts = 0`, `locked_until = NULL`.
4. **After import, before anyone logs in:** verify the next
   auto-increment ID is above the imported maximum (update/verify
   `sqlite_sequence`) so new rows never collide with imported IDs.
5. **Counts must match table by table** — live before vs export file
   `counts` vs D1 after. Any mismatch = stop, keep using the live app.
6. **Spot-check end-to-end:** one doctor + one patient, full record —
   sections character-for-character, each week (number, start date,
   exercises, outcomes, goals), media list (file names, sizes, URLs —
   open one photo/video URL and confirm it loads). Patient-role login:
   own record only, current/upcoming weeks only, doctor's name only.
   Per-doctor isolation: doctor A cannot see doctor B's patients.
7. **Fresh Backup Now per doctor on Cloudflare** (SHA-256 recorded);
   **restore with `RESTORE`** succeeds and data matches afterwards.
8. **Every moved user does Forgot PIN first login** (§4.3) — and no PIN,
   OTP code or token appears in any export file, log or report.
9. **Parallel run:** the existing app stays live and untouched for at least
   one full week of real Cloudflare use with no data-loss report. Only
   then does Zack decide whether to retire it.

---

## 8. What I could NOT verify from the pack (read before relying on this file)

1. **The pack was changing under this write.** `DESIGN.md`,
   `src/index.js`, `migrations/0001_init.sql` and `scripts/export-plan.md`
   were all re-saved 17:39–17:40 UTC (22:39–22:40 PKT) while this file
   was being written, by other teams. This rulebook is grounded on the
   versions read at ~22:40–22:50 PKT. Re-verify the cited line-level
   facts before an import runs.
2. **`scripts/export-action-spec.md` does not exist** (checked:
   `scripts/` holds only `d1-local-check/`, `export-plan.md`,
   `smoke-test.sh`), although `export-plan.md` cites its §§4–6 for the
   export format, `countOnly` mode, chunked export and the importer.
   Those spec claims could not be verified.
3. **Stale "15 tables" count.** `DESIGN.md` §1 / `README.md` /
   `export-plan.md` §2 say 15 tables; `migrations/0001_init.sql`
   contains **13** `CREATE TABLE` statements. The 13 are the truth
   (the 2 missing are the removed appointments/payments tables).
4. **Stale claim about leftover appointments/payments code.**
   `export-plan.md` §0/§9 says the D1 schema and the Worker snapshot
   code "still contain" appointments/payments tables/code. Grep of the
   current `migrations/0001_init.sql` and `src/index.js` finds **zero**
   occurrences — the removal is complete in both files. The plan's
   instruction to run `SELECT COUNT(*) FROM appointments/payments`
   after import is therefore meaningless (those tables do not exist).
5. **Contradiction — media limits.** `DESIGN.md` §5 contains the same
   "Media upload" bullet twice: once correctly ("No count or file-size
   limits are enforced server-side any more") and once stale ("Limits
   are enforced server-side (5 pics / 3 videos per target; 5 MB /
   15 MB)"). `export-plan.md` §6 repeats the stale limits as import
   checks (picture ≤ 5 MB, video ≤ 15 MB, ≤ 5 pictures + ≤ 3 videos).
   This file follows the current code (`addmedia`, `DESIGN.md` §3):
   **no limits**. The stale bullets/checks need deleting, not obeying.
6. **Contradiction — old login logs.** `export-plan.md` §2 step 5, §3
   and §8a say import `login_logs` capped at the newest 500. This file
   follows the latest rule (task): **old logs are NOT imported — fresh
   start** (§6.3). The plan needs updating to match.
7. **Stale "30-day" session text.** `export-plan.md` §3 calls auth
   sessions "30-day sliding expiry". The current code is **1-hour
   sliding** (`SESSION_TTL_MS`, `DESIGN.md` §§4–5). The 30-day figure
   is dead.
8. **Empty-PIN login message unverified.** `export-plan.md` §4 warns
   that if the Worker does not already handle an empty `pin_hash` with
   a clear "no PIN set — use Forgot PIN" message, that is a pre-import
   fix. The login/forgot-PIN code paths were not fully read in this
   pass — whether that message exists could not be confirmed here.
9. **"Edit details" UI unverified.** The mismatch error, `errorCode`
   and hint are verified in the Worker (§2.3); the patient screen's
   Edit-details affordance is a frontend requirement and no frontend
   exists in this pack yet.
10. **Live state not re-checked by this agent.** D1 remote emptiness,
    the live app's current row counts, and the DEPLOY.md step 6 phone
    test were not run here — the "1 migratable row / fresh start"
    expectation in §7.1 is the export plan's expectation, not a
    measurement. Count live before deciding.
11. **Admin Login Activity action name** was not verified character-for-
    character in this pass (the search/filter/limit behaviour in §6.2
    was verified from the code; the action key itself was not). Refer
    to it functionally until confirmed.

---

*End of rulebook. If a rule here conflicts with a live user-visible
behaviour, the live behaviour + Zack's latest word win — record the
conflict in §8 and fix this file, do not silently edit the code to match
the file.*
