# Export action spec — `exportalldata` (live existing app) + D1 import counterpart

**Status: spec only. Nothing is built. Do NOT add this action to the live
existing app (slug `rehab-easy`) yet — the live app has its own UI edit
running right now. Build it only AFTER that UI edit finishes, and only
if `scripts/export-plan.md` §1 (decision rule) says "migrate" after a
live row count. If the rule says "fresh start", do not build this.**

**No data has been moved. No API key, password, PIN, OTP or token may
appear in any export file, import script, log or report.**

## 1. Purpose

Give the live existing app a single Admin-only bulk-export action so the
Cloudflare D1 database can be populated from real live data without
hand re-entry — and give the import side an exact, checkable
counterpart (dry-run + row-count report). At the expected current scale
(1 Admin user, 0 patients) this action will most likely **never be
built**, because the decision rule says fresh start. This spec exists so
that, if the live count flips the decision, the build is exact and
does not have to be re-designed under time pressure.

## 2. Action summary (live existing app)

| Field | Value |
|---|---|
| Action name | `exportalldata` (exact — lowercase, one word) |
| Auth | **Admin role only.** Any non-Admin caller gets the same auth error the live app already returns for Admin-only actions. No doctor self-export, no patient export. |
| Scope | **One doctor at a time** (per-doctor export), plus a separate Admin-only file. Never one dump of every doctor's data to one person — per-doctor isolation is a core app rule. |
| Transport | Same as every other live action: `POST` to the artifact action endpoint with the Admin's session token. No new endpoint, no new auth scheme. |
| Output | One JSON object (see §4). Returned as the action response body. The Admin saves it to a file; the app does not email it, upload it, or store a copy. |
| Side effects | **None.** Read-only. It must not create, update or delete any row, log, backup or session. (Whether the export itself writes a `login_logs` audit row is the builder's call — if it does, say so in the build note; it does not change the exported data.) |

### Request fields

```json
{
  "token": "<admin session token>",
  "doctorId": 12,
  "countOnly": false,
  "patientLimit": 100,
  "patientOffset": 0
}
```

| Field | Required? | Meaning |
|---|---|---|
| `token` | Yes | Admin session token (existing auth). |
| `doctorId` | Yes, unless `scope: "admin"` (see below) | The doctor whose data is exported. The Admin must name the doctor explicitly — there is no "export everyone" mode. |
| `scope` | No | `"admin"` exports the Admin account's own user row only (no patients — Admin has none). Omit for a doctor export. |
| `countOnly` | No, default `false` | `true` → return counts only, no rows (used for the §1 decision count in `export-plan.md` §2 step 1). |
| `patientLimit` / `patientOffset` | No, defaults `100` / `0` | Pagination for chunked export (see §5). Omit for a normal single-file export. |

### Errors (use the live app's existing error wording where one exists)

| Condition | Result |
|---|---|
| No / invalid token, or caller is not Admin | Existing Admin-auth error (same as `adminlistusers` today). |
| `doctorId` missing and `scope` is not `"admin"` | Fail: `"doctorId is required."` |
| `doctorId` is not a doctor (e.g. an Admin/patient id, or no such user) | Fail: `"Doctor not found."` |
| `patientLimit` > 500 or < 1, `patientOffset` < 0 | Fail: `"Invalid pagination."` |
| Any database read fails | Fail with the live app's existing generic read error; export nothing partial. |

## 3. Tables exported vs NOT exported (normative)

### 3a. EXPORTED (in the JSON, §4)

| Key in JSON | Source table | Rows | Sanitisation / rules |
|---|---|---|---|
| `users` | `users` | The one doctor (doctor export) or the one Admin (`scope: "admin"`). Patient-role users belonging to that doctor are included **only if the live app links them** (via `patient_id` / matching patient phone); otherwise patient accounts are exported with their doctor's file only when they exist. | **Without `pin_hash` and `pin_salt` — keys absent entirely, not empty strings, not nulls.** `failed_attempts` → `0`, `locked_until` → `null`. All other columns preserved verbatim: `id, role, name, phone, email, photo_url, qualification, clinic, timings, bio, status, duration_key, duration_ends_at, language, mode, backup_frequency, last_backup_at, patient_id, created_at, updated_at`. |
| `patients` | `patients` | All patients with `doctor_id = doctorId`, ordered by `id`. | Verbatim, all columns. |
| `record_sections` | `record_sections` | All sections for those patients, ordered by `patient_id, kind`. | Verbatim, all columns. |
| `treatment_weeks` | `treatment_weeks` | All weeks for those patients, ordered by `patient_id, week_number`. | Verbatim, all columns. |
| `media` | `media` | All media rows for those patients, ordered by `id`. | **Metadata only.** Columns: `id, patient_id, target_kind, section_kind, week_id, media_type, file_name, mime_type, size_bytes, storage_url, storage_key, sha256, created_at`. **No media bytes, ever.** If a row's `storage_url` is empty, export it as-is and flag it in `warnings` (§4) — do not drop the row silently. |
| `sessions` | `treatment_sessions` | All treatment sessions for those patients, ordered by `id`. | Verbatim, all columns. **Name collision warning:** this key is *treatment* sessions. It is NOT the auth `sessions` table (see §3b). |
| `login_logs` | `login_logs` | Login Activity rows for the exported users, **most recent 500 only**, ordered by `created_at DESC`. | Verbatim (`id, user_id, actor_name, event, detail, created_at`). If more than 500 exist, export the newest 500 and set `counts.login_logs_dropped` to the number omitted. |
| `backups` | `backups` | Backup rows for the doctor, **metadata only**, most recent 10, ordered by `created_at DESC`. | Columns only: `id, doctor_id, kind, created_at, snapshot_sha256, chunk_count, byte_size`. **No snapshot content, no chunk text.** |

### 3b. NEVER exported (and never imported)

| Table / data | Why not |
|---|---|
| `appointments` | **Feature removed from the app entirely (2026-12-07).** No appointment data may be exported or imported. The `appointments` key must be **absent** from the JSON (not an empty array). |
| `payments` | **Feature removed from the app entirely (2026-12-07).** Same as appointments: key absent, never exported, never imported. |
| `otps` | 6-digit codes, hashed, 2-minute expiry, single-use. Expired by migration time. Users get fresh OTPs on Cloudflare. |
| `sessions` (auth sessions table) | Token hashes, 30-day sliding expiry, tied to the existing server. All users log in fresh on Cloudflare. (Not to be confused with the `sessions` key in §3a, which is treatment sessions.) |
| `signup_requests` | 10-minute pending signups. Anyone mid-signup re-does signup on Cloudflare. |
| `backup_chunks` | Chunk text is the old snapshot JSON (old `buildSnapshot()` shape, which *includes* `appointments` and `payments`). Importing it would re-introduce exactly the data this spec excludes. Metadata only (§3a). |
| `meta` | Key/value flags; Cloudflare starts with its own defaults. |
| PIN hashes / salts, OTP codes (plain or hashed), session tokens (plain or hashed), media bytes, API keys, passwords | **Never in any export, under any circumstances.** The builder must grep the produced JSON for `pin_hash`, `pin_salt`, `code_hash`, `token_hash` before calling the action done — all must be absent. |

### 3c. Known leftover — do not "fix" it inside this action

The D1 schema (`migrations/0001_init.sql`) and the Worker
`buildSnapshot()` / `restorebackup` in `src/index.js` still contain
`appointments` / `payments` tables and code, from before those features
were removed. That leftover does **not** authorise moving that data.
This export action must not emit those keys, and the importer (§6)
must reject/drop them. Dropping the leftover tables/code is a separate
future cleanup migration — not this task, not this action.

## 4. Output format (exact)

One JSON object. Field order is as shown (consumers must not depend on
order, but producers must emit it). No extra top-level keys except
`warnings` (omit `warnings` entirely when empty).

```json
{
  "version": 1,
  "app": "Rehab Easy",
  "exportAction": "exportalldata",
  "doctorId": 12,
  "scope": "doctor",
  "exportedAt": "2026-12-07T18:00:00.000Z",
  "exportedBy": "admin",
  "users": [
    {
      "id": 12, "role": "doctor", "name": "Dr Example",
      "phone": "+923394126983", "email": "doctor@example.com",
      "photo_url": "", "qualification": "", "clinic": "",
      "timings": "", "bio": "", "status": "active",
      "duration_key": "lifetime", "duration_ends_at": null,
      "language": "en", "mode": "dark",
      "backup_frequency": "daily", "last_backup_at": null,
      "patient_id": null, "created_at": 1765120000000,
      "updated_at": 1765120000000
    }
  ],
  "patients": [],
  "record_sections": [],
  "treatment_weeks": [],
  "media": [],
  "sessions": [],
  "login_logs": [],
  "backups": [],
  "counts": {
    "users": 1, "patients": 0, "record_sections": 0,
    "treatment_weeks": 0, "media": 0, "sessions": 0,
    "login_logs": 0, "login_logs_dropped": 0,
    "backups": 0, "total_migratable": 1
  },
  "pagination": {
    "patientLimit": 100, "patientOffset": 0,
    "patientsInThisChunk": 0, "hasMore": false, "nextOffset": null
  },
  "warnings": []
}
```

Rules:

- `version` is `1`. `app` is exactly `"Rehab Easy"`. `exportedAt` is
  ISO-8601 UTC. `exportedBy` is the Admin's role/name as the live app
  already identifies the caller (do not put the Admin's phone or email
  in `exportedBy` unless the live app already does so elsewhere —
  keep it to role + display name).
- `counts.total_migratable` = `users + patients + record_sections +
  treatment_weeks + media + sessions` (treatment sessions). It
  excludes `login_logs` and `backups` (audit/history, not patient
  data). This is the number the §1 decision rule in `export-plan.md`
  is applied to.
- `counts.login_logs_dropped` = number of login-log rows omitted by
  the 500 cap (0 when nothing was dropped).
- `users` **must not contain** `pin_hash`, `pin_salt`,
  `failed_attempts` or `locked_until` keys. (The importer writes
  `pin_hash = ''`, `pin_salt = ''`, `failed_attempts = 0`,
  `locked_until = NULL` — see §6.)
- There are **no** `appointments`, `payments`, `otps`, `sessions_auth`,
  `signup_requests`, `backup_chunks` or `meta` keys. If a future
  builder adds one, the importer must reject the file (§6).
- `warnings` (when present) is an array of short strings, e.g.
  `"media row 45 has an empty storage_url"`. Warnings never block the
  export; they are carried into the import report.
- `countOnly: true` response: the same object, but every data array
  is `[]` and `counts` holds the true counts. `pagination` is omitted
  for `countOnly`.
- The JSON must be valid UTF-8, no trailing data, no BOM.

## 5. Size limits / chunking

| Situation | Rule |
|---|---|
| Normal case (expected now: 1 user, 0 patients) | Single JSON file, a few KB. No chunking. Filename: `rehab-easy-export-<scope>-<doctorId>-<YYYY-MM-DD>.json`. Record its SHA-256 + byte size in the import report. |
| Export JSON **≤ 5 MB** | Single file. Importer reads the whole file (§6). |
| Export JSON **> 5 MB** (or `patients` > 100 in one export) | **Chunked export.** Caller repeats `exportalldata` with `patientLimit: 100` and increasing `patientOffset` (0, 100, 200, …) until `pagination.hasMore` is `false`. Each chunk is a complete §4 object for its patient slice: `users` (the doctor row) is repeated in every chunk; `patients` / `record_sections` / `treatment_weeks` / `media` / `sessions` hold only that slice's rows; `login_logs` and `backups` appear **only in the first chunk** (`patientOffset: 0`) and are `[]` in later chunks. The importer (§6) accepts either one file or a numbered chunk set (`…-chunk-1.json`, `…-chunk-2.json`, …) and refuses to import a chunk set with a gap in offsets. |
| Export JSON **> 25 MB** total | Stop. Do not export as JSON. Reassess: at that size the live data is far beyond the current scale and the migration needs a different transport (agreed with Zack first). This threshold should never be hit at the current scale; it exists so a runaway export fails loudly instead of truncating silently. |
| D1-side limits the importer must respect | Max row 2 MB (no snapshot rows are written by the importer, so this binds only if a single text field exceeded it — the importer rejects any single field > 1,500,000 chars and lists it); max 50 statements per `db.batch()` call — **use groups of 40**, as `restorebackup` already does; 100,000 rows written/day (account-wide) — a full import at current scale is tens of rows. |

## 6. Import counterpart (D1) — exact behaviour

The importer is a **script** (preferred: a Node script in this same
`scripts/` folder, run by the person doing the migration — e.g.
`scripts/import-export.mjs`, to be written at import time) — **not** a
new Worker action and **not** a change to the live app. It loads an
`exportalldata` JSON file (or chunk set) into the D1 database
`rehab-easy` (ID `05eab77d-a805-4d33-adad-84d4a36c43be`) via Wrangler
(`npx wrangler d1 execute rehab-easy --remote …`) or via the Worker's
D1 binding in a one-off script. Either transport is acceptable; the
behaviour below is not negotiable.

### 6a. Preconditions (fail closed if any is unmet)

1. D1 schema applied (15 tables, `migrations/0001_init.sql`), Worker
   deployed, DEPLOY.md step 6 phone test passed.
2. The export file(s) pass validation (§6b) in `--dry-run` first.
3. D1 holds **no real user data yet** (only test rows from the step 6
   phone test, which the operator deletes first and records). The
   importer refuses to run against a D1 that already contains users
   other than the ones in the file, unless `--force` is given with a
   written reason logged in the report.

### 6b. Validation (dry-run AND real run — identical checks)

1. JSON parses; `version === 1`; `app === "Rehab Easy"`;
   `exportAction === "exportalldata"`.
2. **Forbidden keys:** if the file contains `appointments`,
   `payments`, `otps`, `signup_requests`, `backup_chunks` or `meta`
   keys with **non-empty arrays/objects → reject the whole file,
   import nothing**, report the counts. If those keys exist but are
   **empty → drop them with a warning** in the report, continue.
   (Per §3b the exporter never emits them; this is defence in depth.)
3. **Forbidden fields:** if any `users` row contains `pin_hash`,
   `pin_salt`, `code_hash` or `token_hash` → reject the whole file,
   import nothing. (The exporter strips them; a file containing them
   is either stale or tampered with.)
4. **Referential checks:** every `record_sections.patient_id`,
   `treatment_weeks.patient_id`, `media.patient_id`,
   `sessions.patient_id`, `media.week_id` (when non-null) and
   `login_logs.user_id` (when non-null) refers to an ID present in
   the file (or already in D1 for a chunked import). Every
   `patients.doctor_id` equals the file's `doctorId`. Failures are
   listed per row; the run aborts (dry-run) or stops before any
   insert (real run).
5. **Value checks:** `media` rows — `media_type` in (`image`,
   `video`); picture `size_bytes ≤ 5,242,880` (5 MB), video
   `≤ 15,728,640` (15 MB); per-target caps (≤ 5 pictures + ≤ 3 videos
   per section/week) still hold after import. `treatment_weeks`
   `week_number` 1–52. `users.phone` unique within the file and
   against D1. A failing row is **skipped and listed**, not silently
   fixed; if any *user* or *patient* row fails, abort the whole run.
6. **Counts check:** recompute counts from the arrays and compare
   with `counts` in the file. Mismatch → reject the file.

### 6c. Dry-run (`--dry-run`)

- Runs all §6b checks, inserts **nothing**.
- Prints / writes a report (see §6e) with, per table: rows that
  *would* be inserted, rows skipped (with reasons), and the
  `total_migratable` it would add.
- Exit code 0 = clean (warnings allowed, listed); non-zero = rejected,
  with the reason on the first line of the report.

### 6d. Real import (only after a clean dry-run)

Insert in dependency order, **original IDs preserved** (explicit `id`
in every `INSERT`), in `db.batch()` groups of **40 statements**:

1. `users` — with `pin_hash = ''`, `pin_salt = ''`,
   `failed_attempts = 0`, `locked_until = NULL`, all other columns
   from the file. (Empty hash = no usable PIN → first login must be
   Forgot PIN; see `export-plan.md` §4.)
2. `patients`
3. `record_sections`
4. `treatment_weeks`
5. `media` (metadata + `storage_url` only; bytes never handled)
6. `treatment_sessions` (from the file's `sessions` array)
7. `login_logs` (newest 500 only, as exported)
8. `backups` — **metadata only** (`id, doctor_id, kind, created_at,
   snapshot_sha256, chunk_count, byte_size`). **No `backup_chunks`
   rows are ever inserted.**
9. **Never insert** into `appointments`, `payments`, `otps`,
   `sessions` (auth), `signup_requests`, `backup_chunks`, `meta`.

- **Idempotency:** re-running the same file uses explicit IDs; the
  importer checks each ID first — if the identical row already exists
  (same ID, same content hash), it skips it and reports "already
  present"; if the same ID exists with *different* content, it aborts
  (never overwrites live data silently). A second run without
  `--force` against a D1 that already holds the file's users aborts
  with "already imported".
- **Auto-increment safety:** after all inserts, the importer verifies
  (or sets) `sqlite_sequence` so the next auto-assigned ID in each
  table is above the maximum imported ID. A new patient created after
  import must never collide with an imported ID. Record the check in
  the report.
- **Atomicity note:** D1 has no interactive transactions; `db.batch()`
  is the atomic unit. A failed batch aborts the run; already-committed
  earlier batches stay. The report must state exactly which batches
  committed, so a re-run (idempotent per above) can resume cleanly.
  Never "fix up" a half-import by hand-editing D1.

### 6e. Import report (written file, kept with the export)

Every run (dry-run and real) writes a report, e.g.
`rehab-easy-import-report-<YYYY-MM-DD>.md`, containing:

- Export filename(s), SHA-256, byte size, `exportedAt`, `doctorId`.
- Dry-run vs real, timestamp, operator name.
- Per-table table: rows in file / rows inserted / rows skipped
  (with reasons) / rows already present.
- Warnings carried over from the export file + any new warnings.
- Forbidden-key / forbidden-field check result (pass/fail).
- `appointments` and `payments` counts in D1 after import
  (**must be 0**).
- `sqlite_sequence` check result per table.
- Final verdict: `IMPORT OK` or `IMPORT REJECTED — <reason>`, and the
  next step (verify per `export-plan.md` §8, or fix and re-run
  dry-run).

### 6f. What "done" looks like (import side)

- Dry-run clean, real import `IMPORT OK`, and D1 row counts equal the
  export file's `counts` table-by-table (verified by the §8 checklist
  in `export-plan.md`, not by the import report alone).
- Every imported user has `pin_hash = ''` in D1 (verify with a count
  query, never by displaying a hash) and completes Forgot PIN + first
  login before being counted as moved.
- One fresh Backup Now per doctor on Cloudflare succeeds afterwards
  with a matching SHA-256 (see `export-plan.md` §7).

## 7. Fallback — when NOT to build or run this at all

**Decision rule (same as `export-plan.md` §1 — apply after the live
count, before building anything):**

> Count migratable rows = `users + patients + record_sections +
> treatment_weeks + media + treatment_sessions` (from `countOnly`
> exports, or the Admin Panel counts).
>
> - **≤ 20 migratable rows AND ≤ 3 patients → DO NOT MIGRATE.**
>   Do not build `exportalldata`, do not run the importer. Fresh
>   start: recreate the Admin (and any doctor/patient accounts) by
>   normal signup on Cloudflare, approve in Admin Panel, re-add the
>   ≤ 3 patients by hand. Record the decision + counts in
>   `export-plan.md` §8 and close the migration as "fresh start".
> - **> 20 migratable rows OR ≥ 4 patients OR any media rows →
>   MIGRATE** using this spec.

**What the rule says today (expected, unverified):** live data is
~1 Admin user, 0 patients, 0 media — **1 migratable row → fresh start.
Do not build the export.** The only thing that changes this is the live
count: if Zack has added real patients since recreating Admin, recount
and re-apply the rule.

If the live app's UI edit is still running when the decision says
"migrate", wait for it to finish — do not stack a second edit on the
live app. If the export action cannot be built at all (builder
unavailable, live app frozen), the fallback is manual re-entry by each
doctor (patients + record text + weeks), which is workable only at the
current near-zero scale and loses login history; media would need
re-upload by hand.

## 8. Build checklist (for whoever adds `exportalldata` to the live app)

- [ ] Built only after the live UI edit finishes AND the §7 rule says "migrate".
- [ ] Admin-only auth; per-doctor scope; no "export everyone" mode.
- [ ] Output matches §4 exactly (keys, counts, pagination, warnings).
- [ ] `users` rows contain no `pin_hash` / `pin_salt` /
      `failed_attempts` / `locked_until` keys — verified by grep on a
      real export.
- [ ] No `appointments` / `payments` / `otps` / auth-`sessions` /
      `signup_requests` / `backup_chunks` / `meta` keys — verified by
      grep on a real export.
- [ ] `countOnly: true` returns counts with empty arrays.
- [ ] Chunked export tested (two chunks, `hasMore`/`nextOffset`
      correct) — or explicitly noted "not needed at current scale,
      code-reviewed only".
- [ ] Export tested with the Admin account first; counts match the
      Admin Panel counts.
- [ ] Importer (`scripts/import-export.mjs` or equivalent) written;
      dry-run clean on the real export file; real import verified per
      `export-plan.md` §8.
- [ ] Live app left otherwise untouched — no other action, screen or
      data changed by this build.
