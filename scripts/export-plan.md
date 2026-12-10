# Moving live data from the existing app into Cloudflare D1

**Status: plan only — rewritten 2026-12-07 evening for the CURRENT live
state. No data has been moved. Do not move data until the Cloudflare
backend is deployed AND proven (DEPLOY.md step 6).**

**Do NOT touch the live existing app (slug `rehab-easy`) to build the
export yet — it has its own UI edit running right now. The export action
is specified in `scripts/export-action-spec.md` and is added to the live
app only AFTER that UI edit finishes.**

## 0. Current state — read this first (everything changed on 2026-12-07)

| Fact | What it means for this plan |
|---|---|
| Production data was **WIPED during a test-data cleanup on 2026-12-07 evening** — users, patients, backups, logs all went to 0. | The old export assumptions (5 users, 1 patient, 3 backups, 31 logs) are **dead**. Do not plan against them. |
| Zack has since **recreated the Admin account HIMSELF on the live app** (real email OTP arrived, Admin Panel opened). | The live app is no longer empty, but it is **near-empty**: essentially 1 Admin + whatever he added since. |
| **PINs CANNOT be moved.** | Every moved user sets a **new PIN via Forgot PIN on first Cloudflare login**. See §4. |
| **Payments and appointments were REMOVED from the app entirely.** | No payment or appointment data may be exported or imported — ever. See §5. Verified 2026-12-07 (F4, by grep): the D1 schema (`migrations/0001_init.sql`, 13 tables) and the Worker `buildSnapshot`/`restorebackup` contain **zero** occurrences of `appointments`/`payments` — no such tables, no such actions, no such snapshot keys. The removal is complete; there is nothing left to drop. If an export file contains `appointments` or `payments` arrays, the importer **rejects non-empty arrays (fail closed, import nothing) and drops empty ones with a warning** (see `export-action-spec.md` §6). |
| Media bytes stay in existing blob storage (Phase 1). | D1 holds media **metadata + URL only**, never bytes. See §6. |
| The live app has **NO bulk-export tool today**. | The export action must be built first (`export-action-spec.md`). |

### Expected live row counts RIGHT NOW (verify live before relying on any of these)

These are expectations from the wipe + Admin recreation, **not** measured
facts. The live check in §2, step 1 is mandatory — Zack may have added
patients since recreating Admin.

| Table (live app) | Expected now | Source of the number |
|---|---|---|
| `users` | **1** (Admin only) | Zack recreated Admin himself |
| `patients` | **0** | Nothing re-added after the wipe, as far as known |
| `record_sections` | **0** | 3 per patient; 0 patients = 0 |
| `treatment_weeks` | **0** | 0 patients = 0 |
| `media` | **0** | 0 patients = 0 |
| `treatment_sessions` | **0** | Sessions feature exists; 0 patients = 0 |
| `appointments` | **0 — and excluded anyway** | Feature removed from the app |
| `payments` | **0 — and excluded anyway** | Feature removed from the app |
| `login_logs` | **Small, unknown (roughly 5–30)** | Admin signup + login + OTP attempts since recreation — count live, do not guess |
| `backups` | **0** (probably) | Wipe cleared them; Admin recreation does not create one — count live |
| `otps` / `sessions` / `signup_requests` | Transient, **never migrated** | 2-min OTPs, 1-hour sliding session tokens, 10-min signup requests — all expire; see §5 |

**Total migratable rows expected: 1** (the Admin user row). That number
drives the decision in §1.

## 1. The decision — migrate vs fresh start

### Decision rule (apply it AFTER the live count in §2, step 1)

Count **migratable rows** = `users + patients + record_sections +
treatment_weeks + media + treatment_sessions`
(excludes `login_logs` and `backups` metadata, which are audit/history,
not patient data; excludes `otps`/`sessions`/`signup_requests`,
`appointments` and `payments`, which are never migrated).

- **If migratable rows ≤ 20 AND patients ≤ 3 → SKIP the export. Fresh
  start on Cloudflare.** Recreate the Admin account (and any doctor /
  patient accounts) by normal signup on Cloudflare, approve in Admin
  Panel, and re-add the ≤3 patients by hand. Building, testing and
  running an export/import pipeline to move ≤20 rows costs more than
  re-entering them, and every row it touches is a row that can be
  corrupted. This is the honest recommendation.
- **If migratable rows > 20 OR patients ≥ 4 OR any patient has media
  rows → DO the export** using the sequence in §2 and the spec in
  `export-action-spec.md`. Media re-upload by hand is error-prone, so
  any media at all tips the decision toward export even if the row
  count is small.

### What the rule says TODAY

On the expected counts above (1 migratable row, 0 patients, 0 media)
the rule says **FRESH START — do not migrate data**. The export spec
still exists because the live count has not been verified yet: if Zack
has added real patients since recreating Admin, the count — and the
decision — can flip. **Do not build the export action until the live
count is known and the rule says "migrate".** If the count confirms
≤20 rows / ≤3 patients, close this plan as "fresh start chosen" and
delete nothing from the live app.

## 2. Exact export → import sequence (only if the rule says "migrate")

### Preconditions — all must be true before step 1

- [ ] Live existing app's current UI edit is finished (no concurrent edit).
- [ ] Cloudflare backend deployed + `emailOtpEnabled: true`
      (DEPLOY.md steps 1–5).
- [ ] Full phone test passed (DEPLOY.md step 6) — signup → approval →
      login → patient → record → media → backup → restore, on a real
      phone, against the deployed Cloudflare URL.
- [ ] D1 `rehab-easy` (ID `05eab77d-a805-4d33-adad-84d4a36c43be`) has
      the schema applied (13 tables — **not** 15; the 2 missing are the removed appointments/payments tables) and is still empty of real data.

### Step 1 — Count live, apply the decision rule (do this FIRST)

1. Admin opens the live app Admin Panel and records, per table, the
   live counts. There is no bulk-count action today, so count via the
   existing Admin actions (`adminlistusers`, `adminlistpatients`,
   `admindoctorrecords`, `listbackups`) and the Login Activity log
   — or, once built, `exportalldata` in dry-run/count-only mode
   (see `export-action-spec.md` §5, `countOnly: true`), which returns
   counts without any rows.
2. Fill in the **before** column of the verification table in §8.
3. Apply the §1 rule. If it says fresh start, **stop here** — do not
   build the export, do not import anything. Record the decision and
   the counts in §8 and go to §7 (fresh-start path).

### Step 2 — Freeze the live app (migration window)

- Tell every user: **no new patients, records, weeks or media on the
  live app from now until the switch is confirmed**. The live app
  stays readable; nothing is deleted from it at any point in this plan.
- Take a **final live backup** first if the live app still offers
  Backup Now for any doctor with data (that backup stays on the live
  app as the rollback copy — it is not imported; see §7).

### Step 3 — Add `exportalldata` to the live existing app

- Only after the UI edit finishes. Exact spec:
  `scripts/export-action-spec.md`. Admin-auth only, per-doctor
  exports (never one dump of everyone's data to one person), users
  exported **without** `pin_hash` / `pin_salt`, no OTP codes, no
  session tokens, no appointments, no payments.
- Test it on the live app with the Admin account first: export, check
  the JSON opens, check the counts in it match the §8 "before" column.

### Step 4 — Export, one file per doctor (+ one Admin file)

- Run `exportalldata` **once per doctor** (each doctor's own data)
  and once for the Admin account itself (users row only — Admin has no
  patients). Save each file as
  `rehab-easy-export-<role>-<phone-or-id>-<YYYY-MM-DD>.json`
  in a private folder, never in chat, never in a shared link.
- Record per file: SHA-256 of the file, byte size, row counts per
  table (the export itself reports `counts` — see spec §4).
- If any single export JSON is **> 5 MB**, use the chunked form
  (`patientLimit` / `patientOffset`, spec §5) instead of one giant
  file. At the current scale this will not happen (expected file:
  a few KB); the threshold is there so a future large export does not
  silently truncate.

### Step 5 — Import into D1 (dry-run first, then real)

- Use the import counterpart in `export-action-spec.md` §6 — a
  script (or Worker action) that loads the export JSON into D1.
- **Dry-run first** (`--dry-run`): validates the JSON, checks every
  referenced ID, reports the exact row counts it *would* insert per
  table, and inserts nothing. Fix any mismatch before proceeding.
- **Real import, in dependency order, original IDs preserved:**
  `users` → `patients` → `record_sections` → `treatment_weeks` →
  `media` → `treatment_sessions` →
  `backups` metadata only (no snapshot chunks, see §7).
  `login_logs` are **NOT** imported at all — Cloudflare `login_logs` starts empty (fresh start; see §3 and data-rules §6.3). Old logs stay on the live app as the rollback record.
  Inserts are batched (D1 allows max 50 statements per batch; use
  groups of 40, as `restorebackup` already does). After import,
  verify the next auto-increment ID is above the imported maximum so
  new rows never collide with imported IDs (importer updates
  `sqlite_sequence` or verifies it — spec §6).
- Import is **additive and idempotent-ish**: re-running the same file
  must not duplicate rows — the importer uses explicit IDs with
  `INSERT OR REPLACE` per row only within the same import run, and
  refuses to run twice against a non-empty D1 unless `--force`
  is given with a written reason. Never import into a D1 that already
  holds different live data.

### Step 6 — Verify (before anyone logs in)

- Run the §8 checklist. **Row counts in D1 must equal the export's
  counts, table by table, before anyone logs in.** Any mismatch =
  stop, do not proceed, keep using the live app.
- Spot-check end-to-end (§8): one doctor + one patient, full record.
  If there are 0 patients (the expected case), the spot-check is the
  Admin login + PIN reset (§4) plus creating one test patient on
  Cloudflare and deleting it afterwards.

### Step 7 — PIN reset + go-live + rollback

1. Tell **every moved user** (before they log in): "First login on the
   new Cloudflare app needs a new PIN — use Forgot PIN, get the code
   by email, set your new PIN." See §4 for the exact wording.
2. Each user logs in on Cloudflare with Phone + **Forgot PIN** (do
   NOT try the old PIN — §4 explains why).
3. Once verified (§8 green), run **one fresh Backup Now per doctor on
   Cloudflare** and verify its SHA-256 (see §7). That fresh backup —
   not any imported snapshot — is the first Cloudflare backup.
4. **Parallel run: the existing app stays live and untouched for at least
   one full week of real use on Cloudflare** with no data-loss report.
   It is the rollback: if Cloudflare ever misbehaves, users go back
   to the existing app and nothing is lost, because nothing was ever
   deleted from it.
5. Only after that week, Zack decides whether to retire the existing app.
   That decision is his, not part of this plan.

## 3. What is exported vs NOT exported (summary — full spec in export-action-spec.md)

| Table | Exported? | Imported to D1? | Notes |
|---|---|---|---|
| `users` | **Yes — sanitised** | Yes | **Without `pin_hash` / `pin_salt`** (blanked, see §4). `failed_attempts` → 0, `locked_until` → NULL. Status, role, duration, language, mode, backup_frequency, `patient_id` preserved. |
| `patients` | Yes | Yes | Original IDs preserved. |
| `record_sections` | Yes | Yes | Documentation / History / Assessment, original IDs. |
| `treatment_weeks` | Yes | Yes | Weeks 1–52, original IDs. |
| `media` | Yes — **metadata only** | Yes | `storage_url` etc. preserved; bytes never leave existing blob storage. See §6. |
| `treatment_sessions` | Yes | Yes | Note: snapshot key is `sessions` — these are **treatment sessions, NOT login sessions**. |
| `login_logs` | **No — fresh start** | **No** | Cloudflare `login_logs` starts empty; old logs are audit history of the old system and stay on the live app (see data-rules §6.3). Exporting them for a pre-wipe archive is an Admin decision, not part of this import. |
| `backups` | **Metadata only** | **Metadata only, no snapshot content** | `id, doctor_id, kind, created_at, snapshot_sha256, chunk_count, byte_size`. The snapshot chunks (`backup_chunks`) are **NOT** imported — see §7. |
| `backup_chunks` | **No** | **No** | Chunk text is old snapshot JSON; importing it would re-introduce stale IDs (and, for pre-removal snapshots, removed appointment/payment data). Current `buildSnapshot` contains no appointments/payments keys. |
| `appointments` | **No — feature removed** | **No** | Never export, never import. |
| `payments` | **No — feature removed** | **No** | Never export, never import. |
| `otps` | **No** | **No** | 6-digit codes, hashed, 2-min expiry, single-use — expired by migration time. Users get fresh OTPs on Cloudflare. |
| `sessions` (auth) | **No** | **No** | Token hashes, 1-hour sliding expiry, tied to the existing server. All users log in fresh on Cloudflare. |
| `signup_requests` | **No** | **No** | 10-min pending signups. Anyone mid-signup re-does signup on Cloudflare. |
| `meta` | **No** | **No** | Key/value flags; Cloudflare starts with its own defaults. |

**Never in any export, under any circumstances:** PIN hashes/salts,
OTP codes (plain or hashed), session tokens (plain or hashed), media
bytes, API keys, passwords.

## 4. The PIN-reset rule (non-negotiable)

- **PINs cannot move.** The live app stores salted SHA-256 PIN hashes
  tied to its own scheme; the export carries **no** `pin_hash` /
  `pin_salt` at all. The importer writes empty strings for both
  columns (`pin_hash = ''`, `pin_salt = ''` — the columns are
  `NOT NULL` in D1, so empty, not NULL).
- **Effect:** on Cloudflare, every moved user has *no usable PIN*.
  Login with any PIN — including their old one — fails. That is
  intentional and is not a bug.
- **First Cloudflare login for every moved user, without exception:**
  1. Enter phone number → **Forgot PIN** (do not enter the old PIN).
  2. Receive the 6-digit code **by email** (Brevo OTP, 2 minutes,
     single-use).
  3. Set a new PIN. Log in normally from then on.
- **Warn users explicitly: do NOT try the old PIN 3 times.** 3 wrong
  PINs = 15-minute lock (`locked_until`), exactly as on the live app.
  Trying the old PIN does not work and can lock the account for 15
  minutes. Go straight to Forgot PIN.
- **Tell every user this BEFORE the move**, in these words (adapt the
  name, keep the meaning):
  > "First login on the new app needs a new PIN — your old PIN will
  > not work there. Use Forgot PIN, get the code by email, and set a
  > new PIN. Do not try your old PIN first."
- The Admin must do the same Forgot PIN flow for their own moved
  account — there is no back-door Admin PIN.
- If the Worker login code does not already handle an empty
  `pin_hash` with a clear "no PIN set — use Forgot PIN" message
  (instead of a generic failure / lockout loop), that is a
  **pre-import fix** in the Worker, not something to discover during
  go-live. Verify it in the DEPLOY.md step 6 phone test with a
  migrated test user before real users move.

## 5. Payments / appointments exclusion (why, and what to check)

- Both features were **removed from the app entirely** (2026-12-07).
  There is no appointments screen and no payments screen for a user
  to see that data on, Cloudflare or the existing app. Moving the rows would
  create orphan data with no UI and no owner.
- **Export:** `exportalldata` must NOT include `appointments` or
  `payments` arrays at all (not even empty ones — omit the keys, so a
  stale consumer cannot mistake an empty array for "checked and
  none"). If the live app's data still contains old rows for these
  tables, they stay on the live app and are never copied.
- **Import:** the importer **rejects** a file that contains
  `appointments` / `payments` keys with non-empty arrays (fail closed,
  report the counts, import nothing) and **drops** empty arrays with a
  warning in the report. It never inserts into D1 `appointments` or
  `payments`.
- **Check at verification:** the `appointments` and `payments` tables must **not exist** in D1 at all — there is nothing to count. Verify with the D1 tables list (dashboard → D1 → rehab-easy → Tables, or `SELECT name FROM sqlite_master WHERE type='table' AND name IN ('appointments','payments')` → **0 rows**). Do NOT run `SELECT COUNT(*) FROM appointments/payments` — those tables do not exist, so the query itself errors. If either table ever appears, the import is invalid — wipe D1's imported data and re-run with a clean export.

## 6. Media — metadata + URL only

- **Bytes never move in Phase 1.** Each `media` row exports
  `id, patient_id, target_kind, section_kind, week_id, media_type,
  file_name, mime_type, size_bytes, storage_url, storage_key, sha256,
  created_at`. The `storage_url` is the existing blob URL and
  keeps working after the move — the Cloudflare app displays the same
  URL; it never receives the bytes.
- **Import checks per media row:** `storage_url` non-empty,
  `media_type` in (`image`, `video`), and the required metadata present
  (`file_name`, `mime_type`, `sha256` — a row missing any of these is
  skipped and listed, per data-rules §5.1). **No size or count limits
  apply:** media limits were removed 2026-12-07 — `addmedia` enforces no
  per-file size cap and no per-target picture/video count, so the importer
  must not either; `size_bytes` is carried over as-is (0 means "unknown",
  flag it, do not drop the row for size alone). A row failing a check above
  is **skipped and listed** in the import report, not silently fixed.
- **Integrity spot-check:** for every imported media row, the
  `sha256` in D1 must equal the export's `sha256`. The bytes
  themselves are not re-downloaded or re-hashed at import time (that
  would defeat the point of Phase 1); the URL + hash are carried over
  as-is. If a blob URL ever stops working later, that is a Phase 2
  (new file store) problem, not an import failure.
- At the expected current scale (0 media rows) this section is
  trivially satisfied — record "0 media rows" in §8 and move on.

## 7. Backups — snapshot handling (last-10 rule, hash check)

- **Old snapshots do NOT move.** A live-app backup snapshot is a
  JSON document built by the old `buildSnapshot()` shape, which
  references the old IDs (pre-removal snapshots also included
  `appointments` and `payments` arrays; the current `buildSnapshot`
  contains neither). Importing `backup_chunks` would re-introduce
  stale IDs in a form `restorebackup` would then restore.
  So: export `backups` **metadata only** (for the audit record),
  import that metadata, and **do not import `backup_chunks`**.
- **Last-10 rule is preserved by construction, not by copying:**
  after import, each doctor runs **Backup Now once on Cloudflare**.
  That creates backup #1 on Cloudflare under the same last-10 rule
  (older backups beyond 10 are pruned automatically by `storeBackup`).
  The live app keeps its own last-10 history as the rollback copy
  until the parallel-run week (§2, step 7) ends.
- **Hash check:** every fresh Cloudflare backup stores a SHA-256 of
  its snapshot JSON (`snapshot_sha256`) and the snapshot is stored in
  ~1 MB chunks (`backup_chunks`, ≤ 1,000,000 chars per chunk, because
  a D1 row may not exceed 2 MB). On restore, the Worker re-joins the
  chunks and **fails the restore if the recomputed SHA-256 does not
  match** — that check is already in `restorebackup` and must be
  exercised in the DEPLOY.md step 6 phone test (backup → restore with
  `RESTORE`), not assumed.
- **If a doctor had live backups with real patient data:** the honest
  statement to them is "your old backups stay on the old app until
  the switch week ends; your new app starts with one fresh verified
  backup." Do not promise old snapshots are restorable on Cloudflare
  — they are not, by design.

## 8. Verification checklist (fill in live — do not pre-fill)

### 8a. Row counts — before (live app) vs export vs after (D1)

Count the live app first (§2, step 1), then the export file's own
`counts`, then D1 after import. All three columns must agree for every
migrated table. Expected values below are the §0 expectations —
**replace them with measured numbers**.

| Table | Live before (measured) | Export file `counts` | D1 after import | Match? |
|---|---|---|:---:|---|
| users | 1 (expected) | | | ☐ |
| patients | 0 (expected) | | | ☐ |
| record_sections | 0 (expected) | | | ☐ |
| treatment_weeks | 0 (expected) | | | ☐ |
| media | 0 (expected) | | | ☐ |
| treatment_sessions | 0 (expected) | | | ☐ |
| login_logs | — never imported (fresh start) — | — | **must be 0 rows on Cloudflare before go-live use** | ☐ |
| backups (metadata only) | 0 (expected) | | | ☐ |
| appointments | — excluded — | — | **must not exist (no such table)** | ☐ |
| payments | — excluded — | — | **must not exist (no such table)** | ☐ |
| otps / sessions / signup_requests | — never migrated — | — | **must be 0** | ☐ |
| **Total migratable rows** | **1 (expected)** | | | ☐ |
| **§1 decision** | **Fresh start (expected)** | | | ☐ |

Also record per export file: filename, SHA-256, byte size, export
timestamp (`exportedAt`), and the dry-run report filename.

### 8b. Spot-check — one doctor + one patient, end-to-end

Do this **after** import, **before** telling users to move. If there
are 0 patients (expected), do the Admin-only variant in brackets.

- [ ] Doctor (or Admin) logs in on Cloudflare — via **Forgot PIN**
      first login (§4), then normal Phone + PIN + email OTP login.
      [Admin-only variant: Admin does Forgot PIN, then logs in.]
- [ ] Doctor's profile fields match the live app exactly (name,
      phone, email, qualification, clinic, timings, bio, status,
      duration).
- [ ] Patient list for the doctor matches the live app (names, phones,
      age, gender, condition, diagnosis, photo URL).
      [Admin-only variant: create one test patient on Cloudflare,
      confirm it appears, then delete it.]
- [ ] Open one patient end-to-end: Documentation, History and
      Assessment Plan text **character-for-character** vs the live app;
      each treatment week (number, start date, exercises, outcomes,
      goals) matches; media list matches (file names, sizes, URLs —
      open one photo/video URL and confirm it loads).
      [Admin-only variant: the test patient's sections + one week.]
- [ ] Patient-role login (if any patient user exists): patient sees
      **only their own record**, current/upcoming weeks only, and the
      doctor's name only.
- [ ] Per-doctor isolation: doctor A cannot see doctor B's patients
      (check with two accounts if two doctors exist; otherwise note
      "single-doctor check only").
- [ ] Fresh **Backup Now** on Cloudflare succeeds; its SHA-256 is
      recorded; **restore** with `RESTORE` succeeds and the data
      matches afterwards.
- [ ] D1 has **no** `appointments` / `payments` tables at all (see §5).
- [ ] No user was asked for, or gave, their old PIN — and no PIN,
      OTP code or token appears in any export file, log or report
      (grep the export JSON for `pin_hash`, `pin_salt`, `code_hash`,
      `token_hash` — all must be absent).

### 8c. "Done" — what finished looks like

- Either **(a) fresh start chosen**: §1 rule applied to measured
  counts (≤ 20 rows, ≤ 3 patients), Admin (+ any doctors/patients)
  recreated by signup on Cloudflare, DEPLOY.md step 6 phone test
  passed, and this file records the decision + counts. No export
  action built, no import run, nothing deleted from the live app.
- Or **(b) migration completed**: all §8a counts match across live /
  export / D1, all §8b boxes ticked, every moved user has completed
  Forgot PIN + first login, one fresh verified backup exists per
  doctor on Cloudflare, and the live existing app is still running
  untouched as the one-week rollback.
- In both cases: **nothing was deleted from the live app**, and this
  file + the export-action spec + the import report are the record of
  what happened.

## 9. What this plan deliberately does NOT cover

- Building the export action (specified in `export-action-spec.md`,
  built only after the live UI edit finishes and only if §1 says
  "migrate").
- The frontend rebuild (biggest remaining job, 2–4 days — DESIGN.md §6).
- Deploying the backend (DEPLOY.md).
- Dropping `appointments` / `payments` tables from the D1 schema or the Worker snapshot code — **nothing to drop**: verified 2026-12-07, zero occurrences in `migrations/0001_init.sql` and `src/index.js`.
- Any media-byte migration (Phase 2, needs a no-card file store —
  DESIGN.md §3).

## 10. History of this file

- 2026-12-07 (earlier): first version — assumed 2 users / 0 patients
  from a sandbox check and a `buildSnapshot()`-shaped export including
  appointments/payments. Superseded.
- 2026-12-07 (evening, this rewrite): current state — production data
  wiped, Admin recreated by Zack, expected 1 user / 0 patients,
  payments + appointments removed from the app and excluded from
  export/import, PIN-reset rule, media metadata-only, backups
  metadata-only with fresh Cloudflare backup after import, §1
  fresh-start decision rule (≤ 20 migratable rows and ≤ 3 patients),
  full verification checklist.
- 2026-12-07 (~22:50 PKT, F4 fix pass): stale claims corrected against
  the code by grep — schema is 13 tables (not 15); zero
  appointments/payments occurrences in `migrations/0001_init.sql` and
  `src/index.js` (removal complete, no leftover tables/code); §5/§8
  `SELECT COUNT(*)` checks replaced by a table-absence check; §6 media
  import checks now enforce no size/count limits (limits removed
  2026-12-07); sessions corrected to 1-hour sliding (not 30-day);
  `login_logs` no longer imported (fresh start, data-rules §6.3).
  Fresh-start decision rule and PIN-reset rule unchanged.
