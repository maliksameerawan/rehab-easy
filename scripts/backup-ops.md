# Rehab Easy — Backup Operations Runbook

> Scope: Cloudflare pack only (`~/workspace/rehab-easy-cloudflare/`).
> Sources read 2026-12-07: `src/index.js` (backup actions, lines 1059–1265),
> `migrations/0001_init.sql` (tables `backups`, `backup_chunks`, `users.last_backup_at`),
> `wrangler.toml` (`[triggers]`), `DESIGN.md` §3/§5, `public/i18n.js` (backup strings),
> `public/admin.js` (Admin "Last backup" line), `scripts/smoke-test.sh`, `DEPLOY.md`.
> Code is authoritative where it disagrees with DESIGN.md (see §7).
> The live existing app (slug `rehab-easy`) was NOT touched.
> No secrets, keys, PINs, OTPs or tokens are in this file.

## 0. What a backup is — and is not

- A backup is a **snapshot of one doctor's full text data as JSON**: `patients`,
  `record_sections` (Documentation / History / Assessment Plan),
  `treatment_weeks`, `media` **metadata only** (file name, mime type, size,
  `storage_url`, `storage_key`, SHA-256 — **no photo/video bytes**),
  and `treatment_sessions`.
- **NOT in a backup:** no media bytes (D1 rows cap at 2 MB; a 5 MB photo or
  15 MB video can never be a D1 row), no users/accounts, no OTPs, no sessions,
  no login logs, no other doctor's data.
- **No appointments, no payments** — both were removed entirely on 2026-12-07
  (no tables in `0001_init.sql`, no actions, no snapshot data). If you read
  DESIGN.md §3 saying the snapshot includes "appointments, sessions,
  payments", that sentence is stale; the code (§1 below) is correct.
- Snapshot JSON shape (`buildSnapshot`, `src/index.js`):
  `{ version: 1, app: "Rehab Easy", doctorId, exportedAt: "<ISO-8601>",
  patients: [...], sections: [...], weeks: [...], media: [...], sessions: [...] }`
- Storage: one row in `backups` (metadata) + N rows in `backup_chunks`
  (the JSON text, see §1). `backups.kind` is `'manual'` or `'auto'`.
- Per-doctor isolation: every backup query filters `doctor_id = <own id>`;
  a doctor can never see, list, restore or delete another doctor's backup.

## 1. `backupnow` — exact flow

Endpoint: `POST /api/backupnow`, auth by `body.token` or
`Authorization: Bearer <token>` (1-hour sliding session; expired token = 401).

**Request fields:** none besides auth. There is no body parameter to set.

**Server steps** (`backupActions.backupnow` → `storeBackup`, `src/index.js`):

1. `requireAuth` — no/invalid token →
   `{ ok: false, error: "Your session has ended. Please log in again." }`, HTTP 401.
2. Role check — only `role = "doctor"` →
   `{ ok: false, error: "Only doctors can back up their data." }`, HTTP 403.
   (Admins and patients cannot back up.)
3. `buildSnapshot(db, doctorId)` — reads, in order: all `patients` for the
   doctor (by id), then per patient `record_sections`, `treatment_weeks`,
   `media`, `treatment_sessions`. Empty doctor = valid snapshot with empty arrays.
4. `text = JSON.stringify(snapshot)`; `hash = SHA-256(text)` (hex, via
   `crypto.subtle.digest`).
5. Chunking — `CHUNK_CHARS = 1_000_000`: text is sliced into 1,000,000-character
   pieces (`chunk_count = ceil(length / 1,000,000)`; an empty-ish snapshot is 1 chunk).
   Chunks are inserted into `backup_chunks` (`backup_id, chunk_index, chunk_text`)
   in batches of 40 statements (D1 allows max 50 per `db.batch()` call).
6. `backups` row inserted first:
   `(doctor_id, kind='manual', created_at=<ms epoch>, snapshot_sha256=<hash>,
   chunk_count, byte_size=<text.length>)`; the new id is the `backupId`.
7. `users.last_backup_at` is set to `now()` (ms epoch) for that doctor.
8. Last-10 pruning runs (see §3).
9. A `login_logs` row is written: event `backup_created`, detail `manual #<backupId>`.
   (Logging failure never breaks the request.)

**Success response** (HTTP 200):

```json
{ "ok": true, "backupId": 12, "sha256": "<64 hex chars>", "byteSize": 48321 }
```

- `backupId` — the `backups.id` of the new snapshot. Keep it: restore needs it.
- `sha256` — SHA-256 of the exact snapshot JSON text, stored as
  `backups.snapshot_sha256` and re-checked on restore (§2).
- `byteSize` — `text.length`, i.e. the JSON string length in UTF-16 code units.
  For non-ASCII text (e.g. Urdu) this is **not** exact UTF-8 bytes; treat it as
  an approximate size, not a byte-exact figure.

**Failure modes:** only the 401/403 above, or a generic 500
`"Something went wrong. Please try again, or contact the Admin."` if D1 fails
mid-write. There is no "backup too large" error in code — a snapshot grows
chunk by chunk; the practical ceiling is D1 write limits, not a coded cap.

### `listbackups` — what the UI reads

`POST /api/listbackups` (doctor only; non-doctor → 403
`"Only doctors can list backups."`; no token → 401 as above).

```json
{ "ok": true, "backups": [
  { "id": 12, "kind": "manual", "created_at": 1765135140000,
    "snapshot_sha256": "<64 hex>", "chunk_count": 1, "byte_size": 48321 }
] }
```

- Ordered `created_at DESC`, `LIMIT 10`. `created_at` is a **ms epoch**
  (UTC); the UI must format it into the doctor's local date/time.
- **"Last backup" on screen comes from `users.last_backup_at`** (ms epoch,
  returned inside the `user` object by `me` / login responses — `publicUser`
  strips only `pin_hash`/`pin_salt`), **not** from `listbackups`.
  `backups[0].created_at` is the equivalent fallback and should equal
  `last_backup_at` for the newest backup. Both are updated by every backup
  (manual and auto) in step 7 above.
- `kind` tells the UI whether the newest backup was `"manual"` (Backup Now)
  or `"auto"` (03:19 PKT cron, §4).

## 2. `restorebackup` — exact procedure

`POST /api/restorebackup`, doctor only. **UI rule (Zack, 2026-12-07 evening):
no Restore button and no Delete button are shown to the user.** The server
action stays for Admin/operator use (e.g. via `curl` or a future Admin-only
screen). Never expose it in the doctor Settings screen.

**Request:**

```json
{ "token": "<session token>", "backupId": 12, "confirm": "RESTORE" }
```

**Server steps, in order** (`backupActions.restorebackup`):

1. Auth (401 if session ended) → role check (403 `"Only doctors can restore backups."`).
2. Confirm check — `String(b.confirm) !== "RESTORE"` →
   `{ ok: false, error: "Type RESTORE to confirm the restore." }`, HTTP 400.
   Checked **before** the backup is even looked up. Case-sensitive; `"restore"`,
   `"RESTORE "` (trailing space) and a missing field all fail.
3. Lookup — `backups WHERE id = ? AND doctor_id = ?` (own backups only).
   Not found → `{ ok: false, error: "Backup not found." }`, HTTP 404.
   (A backup that exists but belongs to another doctor returns the same 404.)
4. Completeness — chunk rows counted vs `backup.chunk_count`. Mismatch →
   `{ ok: false, error: "This backup is incomplete and cannot be restored." }`, HTTP 400.
5. Integrity — chunks joined in `chunk_index` order, SHA-256 recomputed and
   compared with `snapshot_sha256`. Mismatch →
   `{ ok: false, error: "This backup failed its integrity check and was not restored." }`,
   HTTP 400. **Nothing has been changed at this point.**
6. Parse — `JSON.parse` fails →
   `{ ok: false, error: "This backup is damaged and cannot be restored." }`, HTTP 400.
7. Ownership — `snapshot.app !== "Rehab Easy"` or
   `snapshot.doctorId !== <own id>` →
   `{ ok: false, error: "This backup does not belong to your account." }`, HTTP 400.
8. **Replace (destructive, no undo):** in `db.batch()` groups of 40 statements,
   the doctor's current data is deleted, then the snapshot rows are re-inserted
   **with their original ids**:
   - Deletes: `media`, `treatment_weeks`, `record_sections` (via patient ids),
     `treatment_sessions` (by `doctor_id`), then `patients` (by `doctor_id`).
   - Inserts: `patients`, `record_sections`, `treatment_weeks`, `media`
     (metadata rows), `treatment_sessions` — all from the snapshot.
   - **Not touched by restore:** `users` (account, PIN, settings,
     `last_backup_at` is NOT updated), `otps`, `sessions`, `login_logs`,
     and the `backups`/`backup_chunks` tables themselves.
9. `login_logs` row: event `backup_restored`, detail `backup #<id>`.

**Success response:** `{ "ok": true, "restoredBackupId": 12 }`.

**Error table (exact strings):**

| Situation | HTTP | `error` |
|---|---|---|
| No/expired session | 401 | `Your session has ended. Please log in again.` |
| Not a doctor | 403 | `Only doctors can restore backups.` |
| `confirm` missing / not exactly `RESTORE` | 400 | `Type RESTORE to confirm the restore.` |
| `backupId` missing, unknown, or another doctor's | 404 | `Backup not found.` |
| Chunk rows ≠ `chunk_count` | 400 | `This backup is incomplete and cannot be restored.` |
| SHA-256 mismatch | 400 | `This backup failed its integrity check and was not restored.` |
| Snapshot JSON unparseable | 400 | `This backup is damaged and cannot be restored.` |
| Snapshot `app`/`doctorId` mismatch | 400 | `This backup does not belong to your account.` |

**Operator rules for a restore:**

1. **Take a fresh manual backup FIRST** (`backupnow`) — restore deletes all
   current data first, and anything created after the chosen backup is lost
   permanently. Restore does NOT take a safety backup itself.
2. Pick the `backupId` from `listbackups` (newest = `backups[0]`); confirm the
   `created_at` is the one you mean. There is no "restore the latest" shortcut.
3. Send `confirm: "RESTORE"` exactly.
4. **Atomicity caveat (read before restoring a large account):** D1 has no
   interactive transactions. The delete+insert runs as several `db.batch()`
   calls of 40 statements; each batch is atomic, but the batches together are
   NOT one transaction. If a later batch fails (e.g. D1 limit/error), earlier
   batches are already committed and the doctor's data is left **partially
   restored** — some tables deleted, some re-inserted. There is no automatic
   rollback. For a large restore, verify counts afterwards
   (`patients`, `record_sections`, `treatment_weeks`, `media`,
   `treatment_sessions` vs the snapshot) and re-run the same restore if needed
   (re-running is safe: it deletes whatever is there and re-inserts the snapshot).
5. Media files themselves are NOT restored — only their metadata rows return.
   The actual photo/video bytes live in blob storage under `storage_url`; if a
   blob was deleted, the record will point at a dead URL. Verify one media URL
   after any restore.

### `deletebackup` — server action, UI-hidden

`POST /api/deletebackup` `{ token, backupId }` → doctor only (403
`"Only doctors can delete backups."`), unknown/other doctor's id → 404
`"Backup not found."`. Deletes that backup's `backup_chunks` rows first, then
its `backups` row; success is `{ ok: true }`. **No Delete button is shown in
the UI** (Zack's decision); use only as an operator action. Deleting a backup
does **not** change `users.last_backup_at` — after deleting the newest backup,
"Last backup" still shows the deleted backup's time until the next backup runs.
(That is a known display quirk; do not "fix" it by hand-editing the user row.)

## 3. Last-10 pruning rule

- Constant: `MAX_BACKUPS = 10` (`src/index.js`).
- **When:** inside `storeBackup`, immediately after every new backup is stored
  (manual AND auto) and `last_backup_at` is updated.
- **What:** `SELECT id FROM backups WHERE doctor_id = ?
  ORDER BY created_at DESC LIMIT -1 OFFSET 10` — i.e. every backup from the
  11th-newest onward. Each is deleted **chunks first, then the `backups` row**,
  in the order returned (11th-newest first, then older).
- **Result:** a doctor never holds more than 10 backups; creating the 11th
  deletes exactly the single oldest (12th creation deletes the next-oldest,
  and so on). If somehow more than 10 exist (e.g. rows inserted by hand), one
  `storeBackup` call deletes all of the excess at once.
- Pruning is **per doctor** — one doctor's 11th backup never deletes another
  doctor's backups.
- **Caveat:** ordering is by `created_at` (ms epoch) only. Two backups created
  within the same millisecond tie, and which one counts as "11th" is then
  decided by SQLite's internal order, not by id. In practice backups are
  seconds apart, so this is theoretical — but do not rely on id order for
  pruning; rely on `created_at`.
- `listbackups` also caps at `LIMIT 10`, so even if pruning ever lagged, the
  API never returns more than 10.

## 4. Daily auto-backup — cron

**Cron string (verified in `wrangler.toml`, `[triggers]`):**

```toml
crons = ["19 22 * * *"]
```

- Cloudflare cron is **always UTC**; there is no timezone field.
  `19 22 * * *` = **22:19 UTC every day** = **03:19 PKT** (Pakistan, UTC+5,
  no daylight saving), matching the live app's schedule. Comment in both
  `wrangler.toml` and `src/index.js` says the same; the string above is the
  deployed value, not the comment.
- Handler: `scheduled(event, env, ctx)` in `src/index.js` calls
  `backupActions.runautobackups(env, env.DB)` inside `ctx.waitUntil`. A
  top-level failure is swallowed (`catch {}`) — per-doctor failures are what
  get logged (below). The cron fires only on the **deployed** Worker; it never
  runs from this pack on disk, from `wrangler dev`, or from the existing app.

**What `runautobackups` does, each run:**

1. Loads all users `WHERE role = 'doctor' AND status = 'active'`.
   Pending / blocked / rejected doctors, Admins and patients are **skipped**.
2. Per doctor, computes `last = last_backup_at || 0` (never backed up = 0,
   i.e. due immediately) and backs up if **any** of these is true:
   - `dueDaily`: `now() - last >= 24h`
   - `dueWeekly`: `backup_frequency = 'weekly'` AND `now() - last >= 7 days`
   - `dueMonthly`: `backup_frequency = 'monthly'` AND `now() - last >= 30 days`
3. Each due doctor gets `storeBackup(db, id, "auto")` — same snapshot/chunk/
   hash/prune/`last_backup_at` path as manual (§1, §3), `kind = 'auto'`.
   A per-doctor failure is caught and logged as `auto_backup_failed`
   (detail = error message); other doctors still run.
4. Returns `{ ok: true, backupsMade: <n> }` — the return value goes nowhere
   (the scheduled handler discards it); it is only useful in tests.

**⚠️ Known logic quirk — `backup_frequency` is effectively ignored:**
`dueDaily` has **no frequency check** — it fires for every active doctor whose
last backup is ≥ 24 h old, whatever their `backup_frequency` is. The weekly /
monthly conditions are therefore subsumed: a "weekly" doctor is backed up
daily anyway (as soon as 24 h have passed), because `dueDaily` is already
true. The setting (stored by `updatesettings`, default `'daily'` in the
schema) currently changes nothing. Intended behaviour is presumably
daily→24 h, weekly→7 days, monthly→30 days; the code needs a fix
(`dueDaily` should require `backup_frequency = 'daily'`, or the default
branch should apply) before anyone promises a doctor "weekly backups".
Do not promise weekly/monthly behaviour until that is fixed and re-tested.
Until then, the honest statement is: **auto-backup runs daily for every
active doctor who has not backed up in the last 24 hours.**

**Logging asymmetry — know where to look:**
- Manual backup success → `login_logs` event `backup_created`, `manual #<id>`.
- Restore → `login_logs` event `backup_restored`, `backup #<id>`.
- Auto-backup **success is NOT logged anywhere.** Only auto **failures** are
  logged (`auto_backup_failed` + error message). So the Admin Login Activity
  log can prove a failure, but it can never prove a successful auto-backup.
  Verify success from the `backups` table / `listbackups` / `last_backup_at`
  instead (below).

**How to verify the next morning that it ran (do all three):**

1. **As the doctor (or Admin checking a doctor):** open Settings — "Last
   backup" should show today's date ~03:19 PKT (or later if a manual backup
   ran after). Or call `listbackups` and check `backups[0].kind = "auto"`
   with `created_at` ≈ 03:19 PKT today.
2. **In D1 (Cloudflare dashboard → D1 → `rehab-easy` → Console):**
   `SELECT doctor_id, kind, created_at, byte_size FROM backups
   WHERE kind = 'auto' ORDER BY created_at DESC LIMIT 20;`
   Expect one `auto` row per active doctor, dated last night 22:19 UTC.
   Also: `SELECT id, name, last_backup_at FROM users WHERE role='doctor';`
   — `last_backup_at` should be last night for every active doctor.
3. **In the Worker dashboard (Workers & Pages → `rehab-easy` → Settings →
   Triggers):** the cron `19 22 * * *` is listed with a next/last invocation
   time; Logs / Observability should show the scheduled invocation around
   22:19 UTC. `wrangler tail` during the window shows it live.
   If step 2 shows no `auto` row but step 3 shows the trigger fired, check
   `login_logs` for `auto_backup_failed` — and note the masking case: if a
   doctor ran Backup Now manually within the last 24 h, the cron correctly
   skips them (`now() - last < 24h`), so "no auto row" is expected for that
   doctor, not a failure.

## 5. What the user sees (Settings screen)

- **Only two backup elements are shown:** a **"Backup Now"** button and a
  **"Last backup: <date/time>"** line. No Restore button, no Delete button,
  no backup list (Zack's decision, 2026-12-07 evening).
- Strings are in `public/i18n.js`: `backup: "Cloud Backup"`,
  `backupNow: "Backup Now"`, `backingUp: "Backing up…"`,
  `backupDone: "Backup saved."`, `backupFailed: "Backup failed. Please try again."`,
  `lastBackup: "Last backup"`, `noBackupYet: "No backup yet"`.
- **Admin side:** Admin Panel doctor detail (`public/admin.js`) shows
  `Last backup` as a formatted date, or `—` when none (see §6).
- **Status 2026-12-07 evening:** the Settings screen itself is **not yet in
  this pack's `public/`** — `index.html` loads `settings.js`, but that file
  does not exist yet (only `admin.js` is present alongside `i18n.js`,
  `index.html`, `styles.css`). So the button and the "Last backup" line are
  defined by strings and API only; no frontend in this pack renders them yet.
  That is frontend-team work, not a server gap — but it means nothing about
  backup UI can be called "done" until `settings.js` lands and is tested.

## 6. Empty state — no backup exists yet

- Database truth: `users.last_backup_at` is `NULL` for a doctor who has never
  backed up (column is nullable, no default), and `listbackups` returns
  `{ ok: true, backups: [] }`.
- **Settings screen:** `Last backup: No backup yet`
  (i18n key `noBackupYet`). Do NOT show a date, `1970`, `—`, or a blank line
  here — `last_backup_at = 0`/epoch-zero must be treated the same as NULL
  (the auto-backup code already treats NULL as 0 = "due immediately").
- **Admin Panel doctor detail:** `Last backup: —` (literal em dash,
  `public/admin.js`).
- **Current live position:** live data was wiped on 2026-12-07 evening, so
  every live doctor is currently in this empty state — ~0 live backups exist.
  The first backup for each doctor will be either their first manual
  "Backup Now" or the first 03:19 PKT cron run after they become active.

## 7. Honest gaps — what is NOT proven (do not claim otherwise)

1. **Backup Now has NOT been proven live.** Zack reported on 2026-12-07
   evening that Backup Now was not visible on the live app. The server action
   exists in this pack and the smoke test covers it against a deployed Worker
   only (see 5). Nothing here proves the button renders or the call succeeds
   on the live app.
2. **Restore has NEVER been live-tested.** The code path is written and
   covered by `scripts/smoke-test.sh` (backup → restore round-trip), but no
   restore has run against real deployed data. In particular, the partial-
   restore risk in §2 step 4 (multi-batch, no single transaction) is
   untested at real data sizes.
3. **Auto-backup has NEVER been observed.** The cron string is verified in
   `wrangler.toml`, the handler is written — but no 03:19 PKT run has been
   seen in logs, D1, or the UI. First observation must be the morning-after
   check in §4.
4. **This pack is NOT deployed.** D1 `rehab-easy`
   (`05eab77d-a805-4d33-adad-84d4a36c43be`) was created empty (0 tables);
   `smoke-test.sh` targets a placeholder Worker URL
   (`https://rehab-easy.<your-subdomain>.workers.dev`, `API_BASE` env) and
   has not been run against a real deployment from this pack. The "60/60
   local tests" were local; they are not a live proof.
5. **Settings UI missing from this pack** (§5): `settings.js` (and `app.js`,
   `auth.js`, `doctor.js`, `patient.js`) are referenced by `index.html` but
   absent from `public/`. Backup Now / "Last backup" cannot be seen or tapped
   in this pack's frontend until that lands.
6. **`backup_frequency` weekly/monthly does not work as labelled** (§4 quirk)
   — every active doctor is effectively daily. Needs a code fix + test before
   promising anything else.
7. **DESIGN.md §3 is stale** where it says the snapshot includes appointments
   and payments; the code and migration say otherwise (§0). Do not quote the
   DESIGN.md sentence to Zack or a doctor.
8. **`byteSize` is a string length, not exact bytes** (§1) — do not present it
   as a precise byte count for non-ASCII records.
9. **Restore does not update `last_backup_at` and delete does not either**
   (§2) — after a restore or a delete of the newest backup, "Last backup"
   can describe data that is no longer the newest snapshot. Cosmetic, but
   do not be surprised by it during testing.
10. **Media bytes are outside the backup.** If blob storage loses a file, the
    backup cannot bring it back — only its metadata row. That is the design
    (Phase 1), not a bug, but say it plainly to anyone who assumes "backup"
    means "photos included".

## 8. Exact live tests still needed (checklist — run in order)

From `DEPLOY.md` verification steps 7–9, expanded with the gaps above:

- [ ] T1 — Deploy the Worker + D1 migrations; `GET /api/health` returns
  `{ ok: true, emailOtpEnabled: true }`.
- [ ] T2 — Doctor runs **Backup Now** in Settings; response is
  `{ ok: true, backupId, sha256, byteSize }`; Settings then shows
  "Last backup: <today's date/time>"; `listbackups` returns the row with
  `kind: "manual"`. (Proves §1 + §5 end to end — the test Zack is waiting on.)
- [ ] T3 — Fresh doctor with no backup: Settings shows
  "Last backup: No backup yet" and `listbackups` returns `backups: []`. (Proves §6.)
- [ ] T4 — Create an 11th backup for a test doctor; confirm only 10 rows
  remain and the oldest is gone (chunks too). (Proves §3.)
- [ ] T5 — Restore test on a scratch doctor: add a patient, back up, delete
  the patient, restore with `confirm: "RESTORE"`, confirm the patient is
  back; then repeat with `confirm: "restore"` (expect 400
  `Type RESTORE to confirm the restore.`) and with a wrong `backupId`
  (expect 404 `Backup not found.`). (Proves §2 incl. error strings.)
- [ ] T6 — Corrupt a scratch backup's chunk (test data only) and restore:
  expect 400 `This backup failed its integrity check and was not restored.`
  and confirm current data is untouched.
- [ ] T7 — Next morning after a deploy: run the §4 three-step check
  (Settings / D1 `auto` rows / Worker Triggers + Logs). (Proves the cron.)
- [ ] T8 — Set a test doctor to `backup_frequency = 'weekly'`, wait a day,
  confirm whether an auto-backup still appears (expected YES under current
  code — the §4 quirk). Decide the fix, then re-test.
- [ ] T9 — `settings.js` lands and renders Backup Now + "Last backup" on a
  real phone; Zack confirms on his device. Until then, no backup claim is
  "done".

## 9. File / line references (for the next agent)

| Fact | Where |
|---|---|
| `backupnow` / `listbackups` / `deletebackup` / `restorebackup` / `runautobackups` | `src/index.js` 1110–1210 |
| `buildSnapshot` (snapshot contents) | `src/index.js` 1060–1082 |
| `storeBackup` (chunking, hash, `last_backup_at`, pruning) | `src/index.js` 1083–1108 |
| `MAX_BACKUPS = 10`, `CHUNK_CHARS = 1_000_000` | `src/index.js` 59–60 |
| Cron handler | `src/index.js` 1258–1265 |
| Cron string | `wrangler.toml` `[triggers]`, `crons = ["19 22 * * *"]` |
| `backups` / `backup_chunks` DDL | `migrations/0001_init.sql` 214–236 |
| `last_backup_at`, `backup_frequency` default `'daily'` | `migrations/0001_init.sql` 56–58 |
| Backup UI strings incl. `noBackupYet` | `public/i18n.js` 78–85 |
| Admin "Last backup" / `—` empty state | `public/admin.js` 649 |
| Smoke test (backup → restore) | `scripts/smoke-test.sh` 63–67 |
| Deploy acceptance steps 7–9 | `DEPLOY.md` 167–170 |
