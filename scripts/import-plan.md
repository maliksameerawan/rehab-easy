# Importing exported data into Cloudflare D1

**Status: plan only. No data has been moved. Do not run any import
until the Cloudflare backend is deployed AND proven (DEPLOY.md step 6),
and until the export exists (see `scripts/export-plan.md`).**

This is the D1 side of the move. The export side — how data gets OUT
of the live existing app — is in `scripts/export-plan.md`. Read that first.

## 0. The honest scale note — read this before doing anything

The live production data was **wiped during a cleanup on 2026-12-07
evening** (all tables ~0). Since then Zack has recreated the Admin
account himself on the live app. Current live data is essentially:

- **1 Admin account, ~0 patients, ~0 doctors.**

At that scale **importing is pointless**. The right move is a fresh
start on Cloudflare: the Admin signs up fresh, doctors sign up fresh,
patients are added fresh. There is nothing worth moving.

### Decision rule

Before anyone touches an import, count the live rows first (via the
live app's `adminlistusers` / `adminlistpatients`, or from the export
file's row counts):

| Live state | Decision |
|---|---|
| Only the Admin, 0 doctors, 0 patients | **DO NOT IMPORT. Fresh start on Cloudflare.** This plan stays on the shelf. |
| 1+ doctor(s) but 0 patients | **DO NOT IMPORT.** The doctor re-signs up on Cloudflare in 2 minutes; there is no patient data to save. |
| Any doctor with **≥ 1 real patient** (or ≥ 2 users beyond the Admin) | **Import is justified.** Follow this plan, one doctor at a time. |

If the decision is "do not import", stop here. Everything below only
applies when the decision rule says "import".

### Scope rules for every import

- **One doctor at a time.** Never a combined dump of everyone's data
  to one person — per-doctor isolation, same as the export.
- **The Admin's own row is imported first**, alone, verified, and the
  Admin logs in (with a new PIN — see §4) before any doctor is moved.
- **No payments, no appointments.** Those features were removed
  2026-12-07 and the D1 schema has **no `appointments` or `payments`
  table**. No payment/appointment data may be exported or imported.
  If an export file still contains `appointments` / `payments` arrays
  (the example in `export-plan.md` is stale on this point — the live
  Cloudflare `buildSnapshot()` in `src/index.js` no longer produces
  them), **drop those arrays on import and log that they were
  dropped**. Never try to invent a table for them.
- **No secrets move, ever.** No API key, password, PIN, OTP code or
  token is written in any file or output during this work.

---

## 1. Table-by-table mapping (export JSON → D1)

The export file is one JSON document per doctor in the
`buildSnapshot()` shape (`src/index.js`): `version`, `app`,
`doctorId`, `exportedAt`, `patients`, `sections`, `weeks`, `media`,
`sessions` (treatment sessions — see §1.6, not login sessions).
Explicit IDs are preserved on import: the schema uses `INTEGER
PRIMARY KEY AUTOINCREMENT`, which accepts explicit IDs, and new rows
afterwards continue from `max(id) + 1`, so preserving IDs is safe.

### 1.1 `users` — IMPORT, but WITHOUT any PIN material

> **PIN HASHES AND SALTS ARE NEVER IMPORTED. `pin_hash` / `pin_salt`
> from the live app must not appear in the export file, and if they
> do, the import must refuse to read them. Every moved user sets a
> brand-new PIN on first Cloudflare login (§4).**

| Export field | D1 column | Rule |
|---|---|---|
| `id` | `id` | Preserve explicit ID. |
| `role` | `role` | `admin` / `doctor` / `patient`, as exported. |
| `name` | `name` | As exported (trimmed). |
| `phone` | `phone` | **Normalised first (§5).** `users.phone` is UNIQUE — a clash stops the import. |
| `email` | `email` | Lowercased on import (the live app auto-lowercases email fields). Must be non-blank for every user who needs a PIN reset — see §4.3. |
| `pin_hash` | — | **NEVER imported. Never read. Never stored anywhere.** |
| `pin_salt` | — | **NEVER imported. Never read. Never stored anywhere.** |
| *(no source)* | `pin_hash`, `pin_salt` | Insert a **random unusable hash**: generate a fresh random salt and store `SHA-256(salt + random 32-byte secret)` where the secret is generated at import time and **never recorded anywhere**. No PIN can ever match it — that is the point. It is NOT a default PIN, NOT `1234`, NOT blank. It forces the Forgot PIN path (§4). |
| `photo_url` | `photo_url` | As exported (default `''`). |
| `qualification` | `qualification` | As exported. |
| `clinic` | `clinic` | As exported. |
| `timings` | `timings` | As exported. |
| `bio` | `bio` | As exported. |
| `status` | `status` | Preserve as exported (`pending` / `active` / `blocked` / `rejected`). Do NOT reset `active` doctors to `pending` — they were already approved. |
| `duration_key` | `duration_key` | Preserve (`lifetime` / `7days` / `1month` / `6months`). |
| `duration_ends_at` | `duration_ends_at` | Preserve as exported (`NULL` = Lifetime). |
| `language` | `language` | Preserve (default `en`). |
| `mode` | `mode` | Preserve (`light` / `dark`). |
| `backup_frequency` | `backup_frequency` | Preserve (`daily` / `weekly` / `monthly`). |
| `last_backup_at` | `last_backup_at` | Preserve if present, else `NULL`. |
| `patient_id` | `patient_id` | Patient-role link. Keep only if the linked patient row is also imported with the same ID; otherwise set `NULL` and flag it. |
| *(no source)* | `failed_attempts` | **Reset to `0`.** Old lockout counters do not move. |
| *(no source)* | `locked_until` | **Set to `NULL`.** Nobody arrives locked out. |
| `created_at` | `created_at` | Preserve as exported. |
| `updated_at` | `updated_at` | Preserve as exported. |

### 1.2 `patients` — IMPORT

| Export field | D1 column | Rule |
|---|---|---|
| `id` | `id` | Preserve explicit ID. |
| `doctor_id` | `doctor_id` | Must equal the imported doctor's ID. If the export's `doctorId` differs from the D1 user ID created for that doctor, **remap every `doctor_id` to the D1 ID** and record the mapping. |
| `name` | `name` | As exported. |
| `phone` | `phone` | **Normalised (§5)** — same rule as `users.phone`, so a patient and their patient-role account match. |
| `age` | `age` | As exported (may be `NULL`). |
| `gender` | `gender` | As exported. |
| `condition` | `condition` | As exported. |
| `diagnosis` | `diagnosis` | As exported. |
| `photo_url` | `photo_url` | As exported (URL only — bytes never move). |
| `created_at` / `updated_at` | same | Preserve as exported. |

### 1.3 `record_sections` — IMPORT

One row per patient per kind (`documentation`, `history`,
`assessment`); `UNIQUE (patient_id, kind)`.

| Export field | D1 column | Rule |
|---|---|---|
| `id` | `id` | Preserve explicit ID. |
| `patient_id` | `patient_id` | Remap if patient IDs were remapped (§1.2); otherwise preserve. |
| `kind` | `kind` | Must be one of `documentation` / `history` / `assessment`. Anything else → reject that row and log it. |
| `text` | `text` | As exported (≤ 20,000 chars per the live app). |
| `updated_at` | `updated_at` | Preserve as exported. |

### 1.4 `treatment_weeks` — IMPORT

| Export field | D1 column | Rule |
|---|---|---|
| `id` | `id` | Preserve explicit ID. |
| `patient_id` | `patient_id` | Remap if patient IDs were remapped; otherwise preserve. |
| `week_number` | `week_number` | Must be 1–52. `UNIQUE (patient_id, week_number)` — a duplicate week for one patient stops that patient's import. |
| `start_date` | `start_date` | As exported (`''` = undated week). |
| `exercises` / `outcomes` / `goals` | same | As exported (≤ 10,000 chars each). |
| `created_at` / `updated_at` | same | Preserve as exported. |

### 1.5 `media` — IMPORT (metadata + URL only)

> **Media bytes NEVER go in D1.** A D1 row may not exceed 2 MB and a
> single video can be 15 MB. Phase 1 keeps media bytes in the existing
> existing blob storage; D1 holds only metadata and the blob URL, which
> keeps working after the move.

| Export field | D1 column | Rule |
|---|---|---|
| `id` | `id` | Preserve explicit ID. |
| `patient_id` | `patient_id` | Remap if patient IDs were remapped; otherwise preserve. |
| `target_kind` | `target_kind` | `section` / `week`. |
| `section_kind` | `section_kind` | `documentation` / `history` / `assessment`, or `NULL` for week media. |
| `week_id` | `week_id` | Remap if week IDs were remapped; `NULL` for section media. |
| `media_type` | `media_type` | `image` / `video`. |
| `file_name` | `file_name` | As exported. |
| `mime_type` | `mime_type` | As exported. |
| `size_bytes` | `size_bytes` | As exported (metadata only — no size/count limits are enforced since 2026-12-07). |
| `storage_url` | `storage_url` | **Keep the existing blob URL exactly as exported.** Do not rewrite it. Verify after import that the count of non-empty URLs matches the export. |
| `storage_key` | `storage_key` | As exported (default `''`). |
| `sha256` | `sha256` | As exported (metadata only — bytes are not re-hashed on import because the bytes are not here). |
| `created_at` | `created_at` | Preserve as exported. |

### 1.6 `treatment_sessions` — IMPORT

(The `sessions` array in the snapshot is **treatment sessions** —
date + note per patient. Login sessions are a different table, §1.9,
and are NOT imported.)

| Export field | D1 column | Rule |
|---|---|---|
| `id` | `id` | Preserve explicit ID. |
| `patient_id` | `patient_id` | Remap if patient IDs were remapped; otherwise preserve. |
| `doctor_id` | `doctor_id` | Remap to the D1 doctor ID, same as §1.2. |
| `date` | `date` | As exported. |
| `note` | `note` | As exported. |
| `created_at` | `created_at` | Preserve as exported. |

### 1.7 `login_logs` — SKIP (recommended)

**Do not import old login logs.**

- They are audit history of the *old server* (every login, code and
  signup attempt), not patient data. They have no value on the new
  system.
- `user_id` references would need remapping, and imported rows would
  pollute the Admin Panel's Login Activity log with stale entries
  from before the move — the Admin would see old-server events mixed
  with new Cloudflare events and could not tell them apart.
- Volume: at any real scale this is the largest table and buys
  nothing.

Keep the export file itself as the archive of old activity. The
Cloudflare app starts its own `login_logs` from zero on first login.

### 1.8 `backups` + `backup_chunks` — IMPORT, with hash re-verification

Backups are the doctor's snapshots, stored as JSON chunked at
**1,000,000 chars per `backup_chunks` row** (`CHUNK_CHARS` in
`src/index.js`), with a SHA-256 hash on the `backups` row. Last **10**
per doctor (`MAX_BACKUPS = 10`).

| Export field | D1 column | Rule |
|---|---|---|
| `id` | `id` (backups) | Preserve explicit ID if free, else let D1 assign and remap chunk `backup_id`s. |
| `doctor_id` | `doctor_id` | Remap to the D1 doctor ID. |
| `kind` | `kind` | `manual` / `auto`. |
| `created_at` | `created_at` | Preserve as exported. |
| `snapshot_sha256` | `snapshot_sha256` | Preserve — and **re-verify** (below). |
| `chunk_count` | `chunk_count` | Must equal the number of chunk rows actually imported. |
| `byte_size` | `byte_size` | Must equal the reassembled snapshot's byte length. |
| chunks | `backup_chunks` (`backup_id`, `chunk_index`, `chunk_text`) | Re-chunk the reassembled snapshot at 1,000,000 chars; `chunk_index` 0-based in order. |

**Re-verification procedure (mandatory, not optional):**

1. Reassemble the snapshot JSON from the export's chunks (or from
   the export file's snapshot text).
2. Compute `SHA-256` of the reassembled text.
3. Compare with the exported `snapshot_sha256`. **If they differ, do
   NOT import that backup** — log it as corrupt and skip it. A
   backup that fails its hash check can never be restored
   (`restorebackup` refuses it with "This backup failed its
   integrity check"), so importing it would only plant a broken row.
4. After import, verify `chunk_count` in D1 equals the chunk rows
   present, and spot-check one backup per doctor by running the
   Cloudflare `restorebackup` hash check path (do NOT actually
   restore over live data — see §2.4).
5. If the export holds more than 10 backups for one doctor, import
   only the **latest 10** and log the older ones as dropped by the
   retention rule.

Note: a backup snapshot's *contents* (patients/sections/weeks/media)
are the doctor's data at backup time. Importing the backup rows does
NOT import that inner data a second time — the inner data comes from
§1.2–§1.6. The backup rows are only there so the doctor's backup
history (and a future restore) still works.

### 1.9 `otps` and `sessions` (login sessions) — DO NOT IMPORT

> **Never import `otps` or `sessions`.**

- **`otps`:** 6-digit codes, valid **2 minutes**, single-use, stored
  only as hashes. Every code in an export is expired by the time an
  import runs. Importing them would carry stale code hashes into the
  new system for zero benefit and nonzero risk.
- **`sessions`:** login sessions store only the SHA-256 of a token,
  with a **1-hour sliding expiry** (`unlockwithpin` re-entry allowed
  only while the old token expired < 24 h ago). Importing old token
  hashes would let old devices stay logged in on the new system
  without ever entering a PIN — a security hole. Every user logs in
  fresh on Cloudflare and gets a fresh session.
- **`signup_requests`** (same category): pending signup details with a
  10-minute expiry. Expired by import time. Anyone mid-signup simply
  signs up again on Cloudflare.

### 1.10 `meta` — IMPORT ONLY ON AN ALLOW-LIST, else SKIP

`meta` is a free-form key/value table for future flags. There is no
fixed export shape for it.

- Import a `meta` key **only if the key is recognised by the
  Cloudflare build** (i.e. `src/index.js` reads it). Anything
  unrecognised is skipped and logged.
- If no `meta` keys are recognised, import nothing for this table —
  an empty `meta` is the correct default for a fresh D1.

### 1.11 What is NEVER in the export or the import (summary)

| Data | Why not |
|---|---|
| `pin_hash`, `pin_salt` | PINs cannot move (§1.1). Users set a new PIN (§4). |
| OTP codes / code hashes | 2-minute expiry, single-use (§1.9). |
| Session tokens / token hashes | 1-hour expiry; importing them = old devices logged in without a PIN (§1.9). |
| `appointments`, `payments` | Feature removed 2026-12-07; no tables exist (§0). |
| Media bytes | D1 2 MB row limit; bytes stay in existing blob storage (§1.5). |
| `login_logs` | Stale audit history; pollutes the new Admin log (§1.7). |

---

## 2. Import mechanics

### 2.1 Order of operations

1. **Count the live rows and apply the decision rule (§0).** If the
   answer is "do not import", stop.
2. **Dry run** (§2.3) — report only, no writes.
3. **Scratch import first** — run the full import against a **local
   D1** (`wrangler d1 execute rehab-easy --local`), verify counts
   (§2.4), and only then touch `--remote`. The local run is the
   rehearsal; a failure there costs nothing.
4. **Remote import, one doctor at a time** — Admin first, verify,
   then each doctor.
5. **Verify counts** (§2.4) before anyone logs in.
6. **PIN-reset communication** (§4) — every moved user is told
   *before* they try to log in.

### 2.2 Chunked batch inserts (D1 limit)

- D1 allows **max 50 statements per `db.batch()` call**. Follow the
  same convention as `storeBackup()` in `src/index.js`: **chunk
  statements in groups of 40**, leaving headroom.
- Insert order (parents before children, to keep ID references
  intact): `users` → `patients` → `record_sections` →
  `treatment_weeks` → `treatment_sessions` → `media` → `backups` →
  `backup_chunks`.
- All inserts use **explicit IDs** from the export, so `doctor_id` /
  `patient_id` / `week_id` references line up without a remap table —
  *unless* an ID collides with an existing D1 row, in which case see
  §2.5.
- Each doctor's import is one `db.batch()` group sequence; do not
  mix two doctors' rows in one batch (per-doctor isolation).

### 2.3 Dry-run mode (mandatory before any real import)

The import script MUST support a dry-run mode that **writes nothing**
and only reports:

- Row counts per table found in the export file (users, patients,
  sections, weeks, treatment sessions, media, backups).
- Phone normalisation results (§5): every phone before → after, and
  any two export rows that normalise to the **same** phone (a clash —
  must be resolved by hand before importing).
- Validation failures: bad `kind` values, `week_number` outside
  1–52, missing `doctor_id`, blank email on a user who needs a PIN
  reset, backup hash mismatches (§1.8), `appointments`/`payments`
  arrays present and dropped (§0).
- What *would* be inserted, per table, and the random-unusable-PIN
  note for each user (§1.1).

**Rule: no remote import runs until a dry run for that doctor is
clean.** A dry run that reports errors is a stop, not a warning to
click through.

### 2.4 Per-table row-count verification (before / after)

Before the remote import, record the baseline (remote D1 starts
empty, but record it anyway — never assume):

```sql
SELECT 'users' t, COUNT(*) c FROM users
UNION ALL SELECT 'patients', COUNT(*) FROM patients
UNION ALL SELECT 'record_sections', COUNT(*) FROM record_sections
UNION ALL SELECT 'treatment_weeks', COUNT(*) FROM treatment_weeks
UNION ALL SELECT 'treatment_sessions', COUNT(*) FROM treatment_sessions
UNION ALL SELECT 'media', COUNT(*) FROM media
UNION ALL SELECT 'backups', COUNT(*) FROM backups
UNION ALL SELECT 'backup_chunks', COUNT(*) FROM backup_chunks;
```

After each doctor's import, re-run the same counts and check:

| Check | Must equal |
|---|---|
| `users` delta | users in that doctor's export (usually 1 doctor + their patient-role users) |
| `patients` delta | patients in the export |
| `record_sections` delta | sections in the export |
| `treatment_weeks` delta | weeks in the export |
| `treatment_sessions` delta | treatment sessions in the export |
| `media` delta | media rows in the export, AND count of non-empty `storage_url` must match the export |
| `backups` delta | backups imported (≤ 10, latest only) |
| `backup_chunks` delta | sum of imported backups' `chunk_count` |

Plus two spot checks before anyone logs in:

- Open one imported patient in the Cloudflare app and confirm
  Documentation / History / Assessment text and Week 1–3 content
  match the export.
- Confirm one imported media row's `storage_url` still opens the
  image/video from existing blob storage.

If any count mismatches, **stop and do not let users log in** — fix
the import or roll back (§2.5) first.

### 2.5 Rollback — the exact recovery

Because the remote D1 is currently **empty** (0 tables until the
migration is applied, and ~0 rows after it), a bad import is cheap to
undo. Two levels:

**Level 1 — delete the imported rows (schema stays).** Run
child-first, per doctor, using the imported doctor's ID:

```sql
DELETE FROM backup_chunks WHERE backup_id IN (SELECT id FROM backups WHERE doctor_id = ?);
DELETE FROM backups WHERE doctor_id = ?;
DELETE FROM media WHERE patient_id IN (SELECT id FROM patients WHERE doctor_id = ?);
DELETE FROM treatment_sessions WHERE doctor_id = ?;
DELETE FROM treatment_weeks WHERE patient_id IN (SELECT id FROM patients WHERE doctor_id = ?);
DELETE FROM record_sections WHERE patient_id IN (SELECT id FROM patients WHERE doctor_id = ?);
DELETE FROM patients WHERE doctor_id = ?;
DELETE FROM users WHERE id = ?;  -- the doctor's own row (and their patient-role users, by ID)
```

Then re-run the counts in §2.4 to confirm the database is back to its
pre-import baseline.

**Level 2 — full reset (nuclear option, only if Level 1 is not
enough).** Drop every table, then re-apply the schema from scratch:

```sql
DROP TABLE IF EXISTS backup_chunks;
DROP TABLE IF EXISTS backups;
DROP TABLE IF EXISTS login_logs;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS signup_requests;
DROP TABLE IF EXISTS otps;
DROP TABLE IF EXISTS treatment_sessions;
DROP TABLE IF EXISTS media;
DROP TABLE IF EXISTS treatment_weeks;
DROP TABLE IF EXISTS record_sections;
DROP TABLE IF EXISTS patients;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS meta;
```

then:

```bash
npx wrangler d1 execute rehab-easy --remote --file=migrations/0001_init.sql
```

Re-applying the migration alone does **NOT** wipe data (it uses
`CREATE TABLE IF NOT EXISTS`) — the `DROP TABLE` step is what wipes
it. Do not skip it and then wonder why the bad rows are still there.

**Important:** rollback only works while the existing app is still live
and untouched. Per `export-plan.md`, the existing app stays live until at
least one full week of real use on Cloudflare with no data loss
reported. Never delete or wipe the live app as part of an import.

### 2.6 Shortcut that already exists: `restorebackup`

The Cloudflare Worker's `restorebackup` action already accepts a
snapshot in exactly the export shape and inserts patients / sections
/ weeks / media / treatment sessions with explicit IDs, after a
SHA-256 integrity check and a `RESTORE` confirmation. So an export
file can be fed to it almost as-is — **but** it is a per-doctor
*restore over that doctor's current data* (it deletes the doctor's
existing rows first), not a bulk import tool:

- Use it only **after** the doctor's user row exists in D1 and the
  doctor is logged in.
- It does **not** create the `users` row and does **not** handle
  backups, login logs, or phone normalisation — those still need
  this plan's steps (§1.1, §1.8, §5).
- It is a useful verification path (its hash check is the same check
  §1.8 requires), not a replacement for the import script.

---

## 3. Import order per doctor (checklist)

- [ ] 1. Decision rule (§0) says "import" for this doctor.
- [ ] 2. Export file exists for this doctor, in snapshot format.
- [ ] 3. Dry run clean (§2.3) — counts, phones, hashes, no clashes.
- [ ] 4. Scratch import on local D1 passes counts (§2.4).
- [ ] 5. Doctor's email verified non-blank (§4.3) — otherwise the
        PIN reset cannot reach them.
- [ ] 6. Import `users` row (random unusable PIN, §1.1).
- [ ] 7. Import `patients` → `record_sections` → `treatment_weeks` →
        `treatment_sessions` → `media` (batches of 40).
- [ ] 8. Import `backups` + `backup_chunks` with hash re-verification
        (§1.8), latest 10 only.
- [ ] 9. Verify counts before/after (§2.4) + spot checks.
- [ ] 10. Tell the doctor the PIN-reset steps (§4) **before** they
        log in.
- [ ] 11. Doctor logs in with new PIN, confirms their patients are
        all there.
- [ ] 12. Only then move the next doctor.

---

## 4. PIN-reset communication — what every moved user does on first Cloudflare login

### 4.1 Why a new PIN is needed (say this plainly)

PINs cannot move between servers. The live app's PIN hashes are tied
to its own scheme and are never exported. On Cloudflare every moved
account starts with a random PIN hash that **nobody knows** — not the
user, not the Admin, not the assistant. That is deliberate: it forces a PIN
reset instead of leaving a guessable or shared PIN behind. **This is
not a bug and not a lockout.**

### 4.2 Exact steps for each moved user (doctor, patient, Admin)

1. Open the Cloudflare Rehab Easy app and go to **Login**.
2. Enter your **phone number** (the same one as on the live app —
   `0300…` and `+92 300…` are the same account, §5).
3. Tap **Forgot PIN?** on the login screen.
4. A **6-digit code** is sent to your **registered email** via Brevo.
   The code is valid for **2 minutes** and can be used **once**.
   (If email delivery fails, the app shows a Test Only box with the
   code — same as the live app.)
5. Enter the 6-digit code.
6. Set a **new PIN** and confirm it.
7. Log in with the new PIN.

Technical note (for the builder, not the user message): this is the
`forgotpin` action (issues OTP, purpose `forgot_pin`) followed by
`resetpinwithcode`. Three wrong OTP entries lock the account for
15 minutes (`users.locked_until`) — users should wait for the email
and enter the code once, not guess.

After the reset, login is PIN + OTP as normal, and the 1-hour session
rule applies: after 1 hour away from the app, re-entry is PIN-only
(`unlockwithpin`), no OTP again.

### 4.3 What the Admin must tell doctors (before the move)

Send this **before** anyone's data is imported — nobody should
discover the PIN reset by failing to log in:

> "Hum aapka data naye Cloudflare app par shift kar rahe hain. Aapka
> PIN transfer nahi ho sakta — pehli dafa login karte waqt aapko
> 'Forgot PIN' se naya PIN banana hoga. Code aapki registered email
> par aayega (2 minute ke liye valid). Aapke patients aur records
> waise hi milenge jaise pehle thay."

(English version for the record: "We are moving your data to the new
Cloudflare app. Your PIN cannot transfer — on first login you will
need to create a new PIN via 'Forgot PIN'. The code goes to your
registered email and is valid for 2 minutes. Your patients and
records will be exactly as before.")

### 4.4 Admin pre-flight checks (before importing any doctor)

- [ ] Every moved user's **email is present and correct** in the
      export. A blank or wrong email means the OTP cannot reach them
      and they cannot set a PIN — fix the email on the live app first,
      then re-export.
- [ ] Every moved user has been told the steps in §4.2/§4.3.
- [ ] The Admin has done the reset flow themselves first (their own
      row is imported first, §0) so they can answer doctors' questions
      from experience.

---

## 5. Phone normalisation on import

Use the **exact same rule as the live app** (`normalizePhone()` in
`src/index.js`) — never a different one, or one account becomes two.

1. Trim the value; strip **spaces, dashes and parentheses**.
2. If it starts with `00`, replace the `00` with `+`.
3. Else if it starts with `0`, replace the leading `0` with `+92`
   (Pakistan default).
4. Else if it is a bare 10-digit number starting with `3`
   (`3xxxxxxxxx`), prefix `+92`.
5. Else if it has no `+`, prefix `+`.

Worked examples:

| As typed / as exported | Normalised (stored in D1) |
|---|---|
| `0300 4126983` | `+923004126983` |
| `0300-4126983` | `+923004126983` |
| `+92 300 4126983` | `+923004126983` |
| `+92 339 4126983` | `+923394126983` |
| `0339-4126983` | `+923394126983` |
| `3394126983` | `+923394126983` |
| `0092 339 4126983` | `+923394126983` |

Rules on import:

- Apply normalisation to **every** phone: `users.phone` and
  `patients.phone`. (OTP/session phones are not imported, §1.9.)
- **Dedupe check (dry run, §2.3):** if two export rows normalise to
  the same phone, that is **one account, not two**. Stop the import
  and resolve it by hand — `users.phone` is UNIQUE and the second
  insert would fail. Never "fix" it by tweaking a digit.
- Patient matching uses the normalised phone too: a patient-role
  account only matches a `patients` row when name AND normalised
  phone both match, same as the live app.

---

## 6. What still needs a live check (not decided by this plan)

- [ ] **Live row counts.** The decision rule (§0) needs real numbers
      from the live app (`adminlistusers` / `adminlistpatients`) —
      this plan assumes ~1 Admin and ~0 patients from the 2026-12-07
      wipe, but nobody has re-counted since Zack recreated the Admin
      account. If a doctor has added patients since, the decision
      flips to "import".
- [ ] **Export action.** `export-plan.md` Option A (an Admin-only
      `exportalldata` action on the live artifact) does not exist yet.
      Without it there is no export file to import — this plan cannot
      run.
- [ ] **Email correctness.** Every moved user's email must be verified
      deliverable before import (§4.4). Brevo sending must be proven
      on the Cloudflare backend first (DEPLOY.md step 6).
- [ ] **Scratch rehearsal.** The local-D1 import (§2.1 step 3) has not
      been run — there is no export file yet to rehearse with.
- [ ] **Admin's own first login.** The Admin's PIN reset (§4) must be
      proven by the Admin on the Cloudflare app before any doctor is
      moved.
- [ ] **Media URL longevity.** Imported `storage_url` values point at
      existing blob storage. Confirm those URLs stay reachable after the
      move (Phase 1 depends on it); if existing blob URLs ever stop
      working, media needs the Phase 2 store (DESIGN.md §3).

## 7. Sources used for this plan

- `scripts/export-plan.md` (export side; snapshot format; per-doctor rule)
- `DESIGN.md` (§2 D1 limits, §3 media/backups)
- `migrations/0001_init.sql` (all 13 tables; no `appointments` / `payments`)
- `src/index.js` — `normalizePhone()` (phone rule), `buildSnapshot()`
  (snapshot shape — no appointments/payments), `storeBackup()` (40-statement
  batches, 1,000,000-char chunks, last-10 rule), `restorebackup`
  (SHA-256 check, `RESTORE` confirm), `forgotpin` / `resetpinwithcode`
  (PIN-reset flow), 1-hour session rule
- Live-app facts from the job brief: 2026-12-07 evening wipe, Admin
  recreated by Zack, PINs cannot move, payments/appointments removed
