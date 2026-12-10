# T4 — Backup / Cron / Media QA Report (D1 final pack)

- **Tester:** T4 (backup / cron / media)
- **Date/time:** 2026-12-07, ~22:48–22:52 PKT (test run 17:48–17:49 UTC)
- **Pack tested:** `~/workspace/rehab-easy-cloudflare/` — final pack (payments/appointments removed, 1-hour sessions, upload limits removed)
- **Scope:** LOCAL testing only. Nothing deployed, nothing live. Real Brevo email and real-phone checks are **out of scope / unproven**.
- **How tested:** `wrangler dev --local --port 8796 --persist-to /tmp/t4-state`; migration applied with `wrangler d1 execute rehab-easy --local --persist-to /tmp/t4-state --file=migrations/0001_init.sql`. All API calls via `curl` against `http://127.0.0.1:8796/api/*` with test-only fake values (test phones `03001111111` admin / `03002222222` doctor / `03003333333` patient, test PINs). No API key, password, PIN, OTP or token is written in this report (only hashes/IDs returned by the API). Server stopped at end of run.
- **Result: 15 / 15 PASS, 0 FAIL.**

## Results table

| # | Test | Expected | Observed | Verdict |
|---|---|---|---|---|
| T15 | `backupnow` | Returns `{backupId, sha256, byteSize}` | `{"ok":true,"backupId":1,"sha256":"efdbcd1ba2d674719e2e93ac2aba2e539697b6f9328f1cc156a501a77ec81c33","byteSize":2975}` | **PASS** |
| T16 | `listbackups` after 1 backup | Contains it, newest first | 1 row: `id:1, kind:"manual", created_at:1796665739397, snapshot_sha256:"efdbcd…81c33" (identical to backupnow sha256), chunk_count:1, byte_size:2975` | **PASS** |
| T23–T25 | Restore round-trip (patient + section + week → backup → delete patient → restore with `confirm:"RESTORE"`) | Data restored, hash matches | `{"ok":true,"restoredBackupId":1}`; `listpatients` shows Test Patient back (id 1, same name/phone/condition/diagnosis); `getpatientrecord` shows documentation text `Test documentation text for restore check.`, week 1 with exercises/outcomes/goals, all 7 media rows | **PASS** |
| T21–T22 | `restorebackup` wrong confirm `"restore"` | Fails, no data restored | `{"ok":false,"error":"Type RESTORE to confirm the restore."}`; `listpatients` still `[]` | **PASS** |
| T27–T28 | `restorebackup` with tampered snapshot (chunk 0 first char replaced via local D1 `UPDATE backup_chunks …`) | Fails hash check, data untouched | `{"ok":false,"error":"This backup failed its integrity check and was not restored."}`; patient still present afterwards | **PASS** |
| T29–T30 | Create 11th backup (11 total) | Oldest pruned, only 10 remain | After backups 2–11: `listbackups` returns exactly 10 rows, ids 11→2 newest first; id 1 gone | **PASS** |
| T17 | Snapshot contents: no appointments/payments, no media bytes | Snapshot JSON has no `appointments`/`payments` keys, media metadata only | Direct chunk dump (server stopped): top-level keys `app, doctorId, exportedAt, media, patients, sections, sessions, version, weeks`; `appointments`/`payments` keys absent, substrings `appointment`/`payment` absent from whole snapshot; 7 media rows with keys `created_at, file_name, id, media_type, mime_type, patient_id, section_kind, sha256, size_bytes, storage_key, storage_url, target_kind, week_id` — no byte/base64/data field; `size_bytes` values `[123456×6, 52428800]` | **PASS** |
| T13 | `addmedia` 6 photos to one section | All succeed (no count limit) | 6× `{"ok":true,"mediaId":1..6,"storageUrl":"https://blob.test/test-photo-N.jpg"}` on `documentation` section | **PASS** |
| T14 | `addmedia` large `sizeBytes` (50 MB video metadata) | NOT rejected for size | `{"ok":true,"mediaId":7,"storageUrl":"https://blob.test/test-video.mp4"}` with `sizeBytes:52428800` | **PASS** |
| T37 | Cron string in `wrangler.toml` | Exactly `"19 22 * * *"` (= 03:19 PKT) | `crons = ["19 22 * * *"]` under `[triggers]`; 22:19 UTC = 03:19 PKT (UTC+5) | **PASS** |
| T32 | Last-backup shape (`me`) | `created_at` usable as "Last backup: \<date/time\>" | `me` returns `last_backup_at:1796665783748` (ms epoch) → `2026-12-07 22:49:43 PKT`; `listbackups` rows also carry `created_at` ms epoch | **PASS** |
| T33 | `getdoctorhome` | No appointment/payment keys | Returns only `patientCount, sessionCount, recentPatients` (`patientCount:1, sessionCount:0`) | **PASS** |
| T34 | `listpatientextras` | Only `sessions` | Returns `{"ok":true,"sessions":[]}` — no appointments/payments keys | **PASS** |
| T35–T36 | Removed actions | `addappointment` / `addpayment` return `Unknown action` | `{"ok":false,"error":"Unknown action: addappointment."}` and same for `addpayment` | **PASS** |
| Cron smoke | Local scheduled endpoint `GET /cdn-cgi/local/scheduled` | Handler runs without error | HTTP 200, body `ok` (note: no auto-backup was due — doctor's last backup was minutes old — so this proves the handler runs, not that an auto-backup was created) | **PASS** (smoke only) |

## Supporting checks (setup path, all passed)

- Migration `migrations/0001_init.sql` applied cleanly as-is with plain `wrangler d1 execute --local` (33 statements, all `"success": true`; all 14 tables + `sqlite_sequence` present). **The known `PRAGMA journal_mode = WAL;` issue did NOT reproduce: the current file contains no PRAGMA line at all (grep found none), so no `/tmp` copy was needed.** If the fix agent already removed it, this is now verified fixed; if the line is re-added, the failure will return.
- Admin signup → active immediately; doctor signup → `pending`; admin approve → `active`; doctor login (phone + PIN, then OTP via Test Only box, no Brevo key set locally) → token works for all doctor actions.
- `deletepatient` (OTP-gated) removed patient + sections + weeks + media; restore brought all of it back with identical IDs/text.

## Issues

**No pack defects found — 0 FAILs. Nothing in this section blocks the pack.**

### Test-environment notes (NOT pack bugs — procedure for future local runs)

1. **(Low, owner: QA/test procedure)** `wrangler dev --local` with default persistence (`.wrangler/state` inside the project) reloads itself constantly: every D1 write changes files the watcher sees, causing mid-request `503 "Your worker restarted mid-request"` (hit once on doctor `loginverify`; the OTP was consumed and no token returned). Workaround used: `--persist-to /tmp/t4-state` (outside the project) — zero reloads after that. Recommend all local QA runs use a `--persist-to` dir outside the repo.
2. **(Low, owner: QA/test procedure)** Running `wrangler d1 execute --local` while the dev server is running crashed the server (`SQLITE_BUSY_RECOVERY`, database locked). Workaround used: stop the server before any `d1 execute`, restart after. Direct DB reads/tampers must follow that sequence.
3. **(Info)** First run's empty responses were caused by issue 1/2 (server dead), not by the pack — re-run with the workarounds passed everything.

## Not proven (out of scope for T4)

- Real Brevo email OTP delivery (local run had no Brevo key; OTPs came back as `testCode` in the Test Only path).
- Real-phone / real-device behaviour; auto-backup actually firing on the live cron schedule (only the cron string + handler smoke were checked locally).
- Anything on the deployed/remote D1 (remote is untouched; all tests ran against a fresh local DB in `/tmp/t4-state`, since deleted from the server's point of view — local state dir left on disk at `/tmp/t4-state`).
- Chunked snapshots > 1 MB (test snapshot was 2,975 bytes, 1 chunk); multi-chunk restore path not exercised.

## Files

- This report: `~/workspace/rehab-easy-cloudflare/scripts/qa/backup-cron-media-report.md`
- Raw test logs (local only, contain test tokens — do not share): `/tmp/t4-results.log`, `/tmp/t4-results2.log`
