# Rehab Easy — Consolidated Issues Log (F4, sole writer)

**Scope:** every issue found in the pack's reports, deduplicated, one row per
issue. QA agents write their own report files; only F4 writes this file.
**Status key:** open = not fixed · fixed = fix applied in the pack ·
pending-retest = fix applied, needs a re-run / live check to confirm.
Nothing here is deployed or live — all findings are local/static unless noted.

**Counts (2026-12-07 ~22:55 PKT):** total 27 · open 13 · fixed 12 · pending-retest 2.

## Pass 1 — docs/scripts fixes by F4 (verified by grep / re-run)

| # | Issue | Where found | Severity | Owner | Status | Re-test result |
|---|---|---|---|---|---|---|
| F4-01 | `export-plan.md` §0 claimed schema + Worker snapshot "still contain" appointments/payments tables/code | `scripts/export-plan.md` §0; flagged in `scripts/data-rules.md` §8.4 | major | F4 | fixed | Grep 2026-12-07: 0 occurrences of appointments/payments in `migrations/0001_init.sql` and `src/index.js` (only the header comment stating removal). Text corrected to the verified truth. |
| F4-02 | `export-plan.md` §5/§8 told the reader to run `SELECT COUNT(*) FROM appointments/payments` — those tables do not exist, so the query errors | `scripts/export-plan.md` §§5, 8a, 8b; `scripts/data-rules.md` §8.4 | major | F4 | fixed | Replaced with a table-absence check (`sqlite_master` / D1 Tables list → 0 rows). No `SELECT COUNT(*) FROM appointments/payments` check remains in the file. |
| F4-03 | `export-plan.md` §6 enforced the old media limits at import (picture ≤ 5 MB, video ≤ 15 MB, ≤ 5 pics + ≤ 3 videos per target) — would silently drop valid post-2026-12-07 media rows | `scripts/export-plan.md` §6; flagged in `scripts/data-rules.md` §8.5 and `scripts/media-phase1.md` §7.2 | major | F4 | fixed | §6 rewritten: no size/count limits; checks are now `storage_url` non-empty, `media_type` in (image, video), required metadata present. Matches `addmedia` (`src/index.js:856-859`, no limits) and backup-media QA T7/T8 (6 photos + 25 MB video accepted). |
| F4-04 | `export-plan.md` said the schema has 15 tables; the migration has 13 `CREATE TABLE` statements | `scripts/export-plan.md` §2; `scripts/data-rules.md` §8.3 | minor | F4 | fixed | Corrected to 13 tables in `export-plan.md` §2, `DEPLOY.md` step 3, `DEPLOY_CHECKLIST.md`, `scripts/deploy-commands.sh` step 3. `grep -c "CREATE TABLE" migrations/0001_init.sql` = 13. |
| F4-05 | `export-plan.md` called auth sessions "30-day sliding expiry"; the code is 1-hour sliding | `scripts/export-plan.md` §§0, 3; `scripts/data-rules.md` §8.7 | minor | F4 | fixed | Both mentions corrected to 1-hour sliding (`SESSION_TTL_MS = 3,600,000` in `src/index.js`). |
| F4-06 | `export-plan.md` imported `login_logs` capped at newest 500, contradicting the fresh-start rule (old logs are NOT imported) | `scripts/export-plan.md` §§2 step 5, 3, 8a; `scripts/data-rules.md` §§6.3, 8.6 | major | F4 | fixed | Import order, §3 table row and §8a row aligned to data-rules §6.3: `login_logs` NOT imported, Cloudflare logs start empty, old logs stay on the live app. Fresh-start decision rule and PIN-reset rule unchanged. |
| F4-07 | `DEPLOY.md` step 7.6 said photo is "max 5 photos, 5 MB each" — old limits, removed 2026-12-07 | `DEPLOY.md` step 7 | minor | F4 | fixed | Step 7.6 now says "no count or size limits". |
| F4-08 | `DEPLOY_CHECKLIST.md` blockers were stale: "frontend incomplete (only 3 files)", "appointments/payments actions still present in Worker", "`npm install` not yet run" | `DEPLOY_CHECKLIST.md` | major | F4 | fixed | Verified 2026-12-07 ~22:50 PKT: `public/` holds all 9 files; Worker has 49 actions, 0 appointments/payments occurrences, patient-isolation T20/T21 confirm `Unknown action`; `node_modules/` present. Items re-marked done with evidence. |
| F4-09 | `scripts/deploy-commands.sh` step 3 said "Creates the 15 tables" | `scripts/deploy-commands.sh` | minor | F4 | fixed | Now says 13 tables + PRAGMA-fix note. `bash -n scripts/deploy-commands.sh` = PASS. |
| F4-10 | `scripts/local-dev-runbook.md` §4a/§5/§7 still presented the PRAGMA line as a live blocker and the frontend JS as missing | `scripts/local-dev-runbook.md` | minor | F4 | fixed | §4a rewritten: PRAGMA removed (see `scripts/migration-fix-note.md`), run the shipped migration directly; §5.3 and §7 verdict updated. Frontend JS now present (9 files). |
| F4-11 | `scripts/smoke-test.sh` — checked for stale counts/actions; no fix needed | `scripts/smoke-test.sh` | — | F4 | fixed (verified, no change) | `bash -n scripts/smoke-test.sh` = PASS. Header already states 1-hour sessions, `unlockwithpin`, no media limits, payments/appointments stay unknown; removed-feature checks present at the end of the script. |
| F4-12 | `export-plan.md` §9 listed "dropping the leftover appointments/payments tables" as future work — nothing exists to drop | `scripts/export-plan.md` §9 | minor | F4 | fixed | Replaced with "nothing to drop: verified zero occurrences". |

## Code / product issues found by QA (not F4's files — logged here, owned elsewhere)

| # | Issue | Where found | Severity | Owner | Status | Re-test result |
|---|---|---|---|---|---|---|
| C-01 | **3 wrong OTPs do NOT lock the account (T22).** Response says `locked:true` + "locked for 15 minutes", but `locked_until` stays NULL; a correct-PIN `loginstart` succeeds immediately after. Unlimited OTP guessing by requesting a fresh code each time. Root cause: `verifyOtp` routes through the PIN counter (`lockAccount`), which wrong OTPs never increment. Also verified on the forgot-PIN path; signup path shares the same function. | `scripts/qa/auth.md` T21/T22 + failure analysis | **blocker** | F2 (Worker) | open | Not re-tested — no fix applied yet. Wrong-PIN lock works (T10–T14 PASS); only the OTP path is broken. |
| C-02 | Auto-backup `backup_frequency` is effectively ignored: `dueDaily` fires for every active doctor ≥ 24 h since last backup, whatever the frequency is — a "weekly" doctor is backed up daily anyway | `scripts/backup-ops.md` §4 | major | F2 (Worker) | open | Not re-tested. Honest statement until fixed: auto-backup runs daily for every active doctor not backed up in the last 24 h. Do not promise weekly/monthly. |
| C-03 | `DESIGN.md` §5 contains the media-limits bullet twice — once correct (no limits) and once stale ("Limits are enforced server-side (5 pics / 3 videos; 5 MB / 15 MB)") | `scripts/data-rules.md` §8.5; `scripts/media-phase1.md` §7.1; `scripts/backup-ops.md` §0; `scripts/qa/backup-media.md` finding 2 | major | F1 (DESIGN.md) | open | Not re-tested. Code is correct (no limits); only the doc bullet is stale. |
| C-04 | `DESIGN.md` §3 describes the backup snapshot as containing "appointments, sessions, payments" — the code's snapshot has no appointments/payments | `scripts/backup-ops.md` §0; `scripts/qa/backup-media.md` finding 2 | major | F1 (DESIGN.md) | open | Not re-tested. Code correct (`buildSnapshot`: patients, sections, weeks, media, sessions). |
| C-05 | Migration `PRAGMA journal_mode = WAL;` made `wrangler d1 execute --local` fail with `SQLITE_AUTH` (also broke local QA setup in two reports) | `scripts/local-dev-runbook.md` §4a; `scripts/d1-local-check/D1_LOCAL_REPORT.md` §5; `scripts/qa/auth.md` observations; `scripts/qa/backup-media.md` finding 1 | blocker | migration agent (separate) | fixed | Fix note `scripts/migration-fix-note.md` exists; grep confirms no PRAGMA/VACUUM/ATTACH/DETACH in `migrations/0001_init.sql`; fresh-SQLite apply verified there (13 tables, 0 appointments/payments). Remote apply still unrun. |
| C-06 | Remote D1 `rehab-easy` is still EMPTY (0 tables) — migration never applied remotely; nothing may be called "ready" until DEPLOY.md step 3 runs | `scripts/d1-local-check/D1_LOCAL_REPORT.md` §5 | blocker | Zack (login) + deploy | open | Not re-tested. Needs Zack's Cloudflare login (Blocker 1) + `wrangler d1 execute --remote`. No remote command run from here. |
| C-07 | `requestmediaupload`'s 501 message assumes a signer can be "enabled in this build" — no signer code exists at all; the 501 really means "not implemented" | `scripts/media-phase1.md` §7.3 | minor | F2 (Worker) | open | Cosmetic; fix when Phase 2 is built. |
| C-08 | `wrangler.toml` defines `S3_BUCKET`/`S3_REGION` (empty) but the code also checks `S3_ENDPOINT`/`S3_ACCESS_KEY`/`S3_SECRET_KEY`, which have no entry in `wrangler.toml` | `scripts/media-phase1.md` §7.4 | minor | F2 (Worker/config) | open | Add the three (empty) when Phase 2 starts. |
| C-09 | Last-10 pruning tie risk: `storeBackup` orders by `created_at` (ms epoch) only; backups in the same millisecond tie and the pruned row is nondeterministic | `scripts/backup-ops.md` §3; `scripts/qa/backup-media.md` finding 3 | minor | F2 (Worker) | open | Theoretical, not observed. Suggested: `ORDER BY created_at DESC, id DESC`. |
| C-10 | Auto-backup success is NOT logged anywhere (only failures log `auto_backup_failed`); Admin Login Activity can prove a failure but never a success | `scripts/backup-ops.md` §4 | minor | F2 (Worker) | open | Verify success from `backups` / `listbackups` / `last_backup_at` instead. |
| C-11 | `unlockwithpin` accepts a still-valid token (T31, observation, not a fail): code never requires the old session to have expired first, so PIN-only re-entry can silently rotate/extend a live session | `scripts/qa/auth.md` T31 | minor | F2 (Worker) | open | Product decision needed, not a QA fail. Spec only defines the expired-token case. |
| C-12 | Cross-doctor `deletemedia` returns "Media not found." while other cross-doctor calls return "Patient not found." — both are 404 denials and leak nothing, so it passes; message is inconsistent | `scripts/qa/patient-isolation.md` notes (T11) | minor | F2 (Worker) | open | Cosmetic only. |
| C-13 | CORS is wide open until deploy (`PUBLIC_ORIGIN` is `""` → `Access-Control-Allow-Origin: *`); lock it to the real origin before going live | `scripts/local-dev-runbook.md` §5.6 | minor | F2 (Worker/config) | open | Not re-tested. |
| C-14 | Empty-PIN login message unverified: whether the Worker answers an empty `pin_hash` with a clear "no PIN set — use Forgot PIN" message (instead of a generic failure / lockout loop) was not confirmed in the data-rules pass | `scripts/data-rules.md` §8.8 | major | F2 (Worker) | open | Pre-import fix if missing — verify in the DEPLOY.md step 6/7 phone test with a migrated test user before real users move. |
| C-15 | Patient "Edit details" affordance on the `patient_not_added` mismatch error is a frontend requirement; the API returns `errorCode` + `hint`, but no frontend check confirmed the button exists | `scripts/data-rules.md` §§2.3, 8.9 | minor | F3 (frontend) | open | Frontend QA (48/48, static) did not cover this screen flow. Needs a live check. |

## Not failures, but unproven — needs a live/deploy check before anyone is told it works

| # | Issue | Where found | Severity | Owner | Status | Re-test result |
|---|---|---|---|---|---|---|
| U-01 | Backup Now has NOT been proven live; Restore has NEVER been live-tested (incl. the multi-batch partial-restore risk); auto-backup has NEVER been observed running at 03:19 PKT | `scripts/backup-ops.md` §7; `scripts/qa/backup-media.md` finding 4 | major | Zack (phone test) + F2 | open | Smoke test covers backup → restore only against a deployed Worker; no deploy exists yet. |
| U-02 | Frontend never run in a browser: rendering, taps, OTP delivery, actual 1-hour lock, backup round-trip still need a live device/browser check | `scripts/qa/frontend.md` (48 PASS / 0 FAIL, static only); `scripts/qa/patient-isolation.md` | major | F3 + Zack (device) | pending-retest | Static QA passed (frontend 48/48; patient-isolation 24/24; backup-media 12/12; auth 40/41 with T22 failing). Runtime check outstanding. |
| U-03 | Live state not re-checked: remote D1 emptiness, live app row counts, DEPLOY.md step 6 phone test not run by any report agent | `scripts/data-rules.md` §8.10 | major | Zack / parent | open | Count live before deciding fresh-start vs migrate (`export-plan.md` §1). |
| U-04 | Duplicate screen keys across `app.js` and `auth.js` (auth.js re-registers welcome/login/lock) — looks intentional by load order, not a bug | `scripts/qa/frontend.md` observations | minor | F3 (frontend) | open | Noted only; no action unless the frontend team says otherwise. |
| U-05 | OTP expiry / lockout timing and admin views not covered by the patient-isolation QA slice | `scripts/qa/patient-isolation.md` | minor | F2 (Worker) | open | Auth QA covers OTP lockout timing partially (T22 FAIL is the blocker, C-01). |

## Clean passes recorded (no issue raised)

- Frontend QA (`scripts/qa/frontend.md`): **48 PASS / 0 FAIL** (22:44 PKT).
- Patient isolation (`scripts/qa/patient-isolation.md`): **24/24 PASS**.
- Backup + media (`scripts/qa/backup-media.md`): **12/12 PASS** (earlier 2 FAILs were harness bugs, fixed in the harness, clean re-run 12/12).
- Auth (`scripts/qa/auth.md`): **40/41 PASS, 1 strict FAIL (T22, C-01)** + 1 observation (T31, C-11).
- D1 local check (`scripts/d1-local-check/`): migration applies cleanly to local SQLite, 13 tables, per-doctor isolation query verified; only blocker is the empty remote D1 (C-06).
- `scripts/export-action-spec.md` now exists (data-rules §8.2 said it did not at write time) — verified present, 375 lines.
- Admin Login Activity action name verified: `adminloginlogs` exists in `src/index.js:984` (data-rules §8.11 was unverified).

## Pass 2 — new testing-team reports (checked 2026-12-07 ~22:52 PKT)

- `scripts/qa/auth.md` (new) and `scripts/qa/backup-media.md` (new) read and logged above as C-01, C-11, C-05 (setup note), C-04, C-09, U-01.
- `scripts/qa/frontend-integration-check.sh` (new T3 checker script) — started ~22:53 PKT; it starts a local HTTP server on port 18124 and had not finished within ~60 s, so the run was stopped (SIGTERM) to meet the midnight deadline. Result: **not completed — re-run it separately** (`bash scripts/qa/frontend-integration-check.sh`). No FAIL/PASS recorded from it.
- No files named T1–T4 exist in `scripts/qa/` at this check; if T1–T4 reports land later, append them here in the same table format.

## Sources read for this log

`scripts/qa/frontend.md`, `scripts/qa/patient-isolation.md`, `scripts/qa/auth.md`,
`scripts/qa/backup-media.md`, `scripts/d1-local-check/D1_LOCAL_REPORT.md`,
`scripts/d1-local-check/D1_METRICS_CHECKLIST.md`, `scripts/media-phase1.md`,
`scripts/backup-ops.md`, `scripts/data-rules.md`, `scripts/local-dev-runbook.md`,
plus grep verification against `migrations/0001_init.sql` and `src/index.js`
(49 actions counted; 13 tables; 0 appointments/payments occurrences).
