# D1 Backend API Test Report — Team T2 (final pack)

- **Date/time:** 2026-12-07, ~22:45–22:55 PKT (deadline 24:00 PKT)
- **Tester:** T2 — D1 backend API tester
- **Pack tested:** `~/workspace/rehab-easy-cloudflare/` — final pack as found (49 actions; payments/appointments actions removed; `unlockwithpin` added; 1-hour sliding sessions; upload limits removed). **Pack files NOT edited.** Only this report was written.
- **Scope:** local testing only. Nothing deployed, nothing live.
- **Result: 53 PASS / 1 FAIL out of 54 tests.**

## Setup (how it was run)

- Worker started locally: `npx wrangler dev --local --port 8795 --persist-to /tmp/t2-state` (fresh isolated state; the shared default local D1 already contained an admin from earlier QA, so it was NOT used).
- Migration applied to that fresh local D1 with `wrangler d1 execute rehab-easy --local --persist-to /tmp/t2-state`.
- Test values are obviously fake and test-only: phones `+92 300 0000001` … `+92 300 0000009`, PINs `123456` / `654321`, OTP codes from the Test Only fallback. No real API key, password, PIN, OTP or token is recorded anywhere in this report.
- Session-ageing (expired 30 min / 2 h / 25 h) was done by direct `UPDATE sessions SET expires_at=…` on the local test DB via `wrangler d1 execute --local`, keyed by SHA-256 of the test token — the Worker has no API to age a session.
- Raw machine-readable results: `/tmp/t2-results.json` (54 rows; ephemeral scratch, not part of the pack).
- Server on port 8795 stopped after testing. Other agents' servers (8787/8788/8899/8791) were not touched.

## PRAGMA workaround — did NOT reproduce (info)

- The brief said `migrations/0001_init.sql` line 30 (`PRAGMA journal_mode = WAL;`) fails under `wrangler d1 execute --local` (SQLITE_AUTH), so the migration was first applied from a `/tmp` copy with that one line removed.
- **Re-check:** the ORIGINAL, unedited migration was then applied to a second brand-new local DB (`--persist-to /tmp/t2-state2`) — it succeeded: `33 commands executed successfully`, 14 tables present, no error, no SQLITE_AUTH. Wrangler version here is 4.171.1.
- So the known PRAGMA issue **does not reproduce in this environment**. The `/tmp`-copy workaround was unnecessary but harmless. Fix team may close that issue or re-test on their own setup; do not treat it as a blocker on this evidence.

## Test table

| # | Test | Expected | Observed | Result |
|---|---|---|---|---|
| 1 | GET /api/health | ok:true, emailOtpEnabled:false | `{"status":200,"ok":true,"emailOtpEnabled":false,"time":"2026-12-07T17:48:22.596Z"}` | PASS |
| 2 | getemailotpstatus | emailOtpEnabled:false | `{"ok":true,"emailOtpEnabled":false}` | PASS |
| 3 | Admin signup (first admin) | ok, status active, testCode fallback (emailed:false) | `emailed:false, testCode present, status:"active", userId:1, "Your account is ready. You can log in now."` | PASS |
| 4 | Second admin signup blocked | ok:false, Admin already exists | `400 "An Admin account already exists. Please log in instead."` | PASS |
| 5 | Doctor A signup | ok, status pending | `status:"pending", userId:2, "Your account is created and waiting for Admin approval."` | PASS |
| 6 | Doctor B signup | ok, status pending | `status:"pending", userId:3` | PASS |
| 7 | Doctors C+D signup | both pending | `C userId:4 pending, D userId:5 pending` | PASS |
| 8 | Doctor loginstart while pending | ok:false, waiting for Admin approval | `400 "Your account is waiting for Admin approval. Please contact the Admin."` | PASS |
| 9 | Admin login phone+PIN+OTP | ok, token returned | `ok:true, token present, role:"admin"` | PASS |
| 10 | Admin approves doctor A | ok, status active | `{"ok":true,"status":"active"}` | PASS |
| 11 | Admin approves doctor B | ok, status active | `{"ok":true,"status":"active"}` | PASS |
| 12 | Admin approves doctor C | ok, status active | `{"ok":true,"status":"active"}` | PASS |
| 13 | Admin approves doctor D | ok, status active | `{"ok":true,"status":"active"}` | PASS |
| 14 | Doctor A login after approval | ok, token returned | `ok:true, token present` | PASS |
| 15 | Doctor A adds patient | ok, patientId returned | `{"ok":true,"patientId":1}` | PASS |
| 16 | Doctor A saves documentation section | ok | `{"ok":true}` | PASS |
| 17 | Doctor A adds week 1 | ok, weekId | `{"ok":true,"weekId":1,"weekNumber":1}` | PASS |
| 18 | Patient signup, wrong name | ok:false "Please ask your doctor to add you first." | `400, error exactly that, errorCode:"patient_not_added"` | PASS |
| 19 | Patient signup, wrong phone | ok:false "Please ask your doctor to add you first." | `400, error exactly that, errorCode:"patient_not_added"` | PASS |
| 20 | Patient signup, matching name+phone | ok, status active | `status:"active", userId:6, "Your account is ready. You can log in now."` | PASS |
| 21 | Patient login | ok, token, role patient | `ok:true, role:"patient"` | PASS |
| 22 | Patient getmyrecord | ok, view:"patient", doctorName only | `view:"patient", doctorName:"Test Doctor A"` | PASS |
| 23 | Doctor B login | ok, token | `ok:true` | PASS |
| 24 | Doctor B listpatients (isolation) | ok, empty list | `{"ok":true,"patients":[]}` | PASS |
| 25 | Doctor B getpatientrecord (A's patient) | ok:false, Patient not found (404) | `404 "Patient not found."` | PASS |
| 26 | Doctor B savesection (A's patient) | ok:false, Patient not found | `404 "Patient not found."` | PASS |
| 27 | Doctor D loginstart (OTP issued) | ok, testCode present | `ok:true, testCode present` | PASS |
| 28 | OTP wrong code | ok:false, "2 tries left" | `400 "The code is incorrect. 2 tries left."` | PASS |
| 29 | OTP correct code after 1 wrong | ok, token | `ok:true, token present` | PASS |
| 30 | OTP reuse | ok:false, expired/used | `400 "This code has expired. Please request a new code."` | PASS |
| 31 | 3 wrong PINs → lock (doctor C) | 2 tries left → 1 try left → locked | w1 `"PIN incorrect. 2 tries left before a 15-minute lock."`, w2 `"PIN incorrect. 1 try left before a 15-minute lock."`, w3 `"Too many wrong PINs. Your account is locked for 15 minutes. Please contact the Admin.", locked:true` | PASS |
| 32 | Correct PIN while locked | ok:false, locked message | `400 "Your account is locked for 15 minutes after too many wrong tries. Please contact the Admin."` | PASS |
| 33 | Forgot PIN code issued (doctor D) | ok, testCode present | `ok:true, testCode present` | PASS |
| 34 | Reset PIN with code | ok, message | `{"ok":true,"message":"Your PIN was changed. Please log in with the new PIN."}` | PASS |
| 35 | Old PIN after reset | ok:false, PIN incorrect | `400 "PIN incorrect. 2 tries left before a 15-minute lock."` | PASS |
| 36 | New PIN after reset | ok, token | `ok:true` | PASS |
| 37 | Pre-reset session ended by PIN reset | ok:false, session ended (401) | `401 "Your session has ended. Please log in again."` | PASS |
| 38 | unlockwithpin, STILL-VALID token | ok:false per spec (old token must have expired) | `{"ok":true,"token":true}` — fresh token issued for a not-yet-expired session | **FAIL** |
| 39 | unlockwithpin, wrong PIN (expired token) | ok:false, PIN incorrect, 2 tries left | `400 "PIN incorrect. 2 tries left before a 15-minute lock."` | PASS |
| 40 | unlockwithpin, expired token + correct PIN | ok, fresh token, no OTP involved | `ok:true, token present, testCode absent` | PASS |
| 41 | Fresh unlocked session works | ok, user doctor B | `ok:true, role:"doctor"` | PASS |
| 42 | Session expired 2h ago → rejected | ok:false, session ended (401) | `401 "Your session has ended. Please log in again."` | PASS |
| 43 | unlockwithpin, token expired 2h ago (<24h) | ok, fresh token | `ok:true, token present` | PASS |
| 44 | unlockwithpin, token expired 25h ago (>24h) | ok:false, session ended (401) | `401 "Your session has ended. Please log in again."` | PASS |
| 45 | unlockwithpin, unknown token | ok:false, session ended (401) | `401 "Your session has ended. Please log in again."` | PASS |
| 46 | backupnow | ok, backupId + sha256 (64 hex) | `{"ok":true,"backupId":1,"sha256":"932c6eef948ed831ee1ee8c9e0ab9c02d25da957a9e37be24ab0c208db52ace6","byteSize":804}` | PASS |
| 47 | restorebackup, wrong confirm | ok:false, Type RESTORE | `400 "Type RESTORE to confirm the restore."` | PASS |
| 48 | restorebackup with RESTORE | ok, restoredBackupId | `{"ok":true,"restoredBackupId":1}` | PASS |
| 49 | Data restored after restore | documentation == "ORIGINAL-DOC-TEXT" | `doc:"ORIGINAL-DOC-TEXT"` (was changed to "CHANGED-AFTER-BACKUP" before restore) | PASS |
| 50 | listbackups | ok, 1 backup listed | `ok:true, n:1` | PASS |
| 51 | addappointment removed | ok:false, Unknown action | `404 "Unknown action: addappointment."` | PASS |
| 52 | addpayment removed | ok:false, Unknown action | `404 "Unknown action: addpayment."` | PASS |
| 53 | getdoctorhome has no appointments/payments fields | ok, no upcomingAppointments/paymentTotal/paymentCount | `ok:true, patientCount:1, sessionCount:0` — none of the three fields present | PASS |
| 54 | me with valid token | ok, user returned, no pin_hash | `ok:true, pin_hash absent from user object` | PASS |

## Issues

### FAIL — 1

1. **(Minor) `unlockwithpin` accepts a still-valid (unexpired) session token** — owner: **pack team** (`src/index.js`, `unlockwithpin`).
   - DESIGN.md §5: "The old token's hash must exist and have expired less than 24 hours ago."
   - Code only rejects a token expired **more than** 24h ago (`session.expires_at <= now() - UNLOCK_WINDOW_MS`); it never checks that the token has actually expired. Calling `unlockwithpin` with a live token returns a fresh 1-hour token (test #38).
   - Impact is low (the caller already holds a valid session, and PIN is still required), but it is a spec deviation: PIN-only re-entry is meant for expired sessions only. Fix: reject when `session.expires_at > now()` with "Your session has ended. Please log in again." (401) — or update the spec if accepting live tokens is intended.

### Not reproduced / notes (not failures)

2. **(Info) PRAGMA `journal_mode = WAL` migration failure did NOT reproduce** — owner: **fix team** (owns `migrations/0001_init.sql`).
   - Original unedited migration applied cleanly twice (33 commands, 14 tables) with wrangler 4.171.1 on two fresh local DBs. No SQLITE_AUTH error. The `/tmp`-copy workaround in the brief was used for the first apply but proved unnecessary. Either the issue is environment-specific or already fixed by the wrangler version — needs no pack change on this evidence; do not treat as a blocker.
3. **(Unproven, by design) Real Brevo email OTP was NOT tested locally** — owner: **deploy team**.
   - No `BREVO_API_KEY` secret exists locally, so every OTP flow ran through the Test Only fallback (`emailed:false`, `testCode` returned). `GET /api/health` and `getemailotpstatus` both correctly report `emailOtpEnabled:false`. Real email delivery (Brevo send, 2-minute expiry in a real inbox) remains unproven until tested against the deployed Worker with the secret set. This is expected, not a pack defect.
4. **(Note) Shared default local D1 was dirty before testing** — the default local state (`~/workspace/rehab-easy-cloudflare/.wrangler/state`) already had an admin account from earlier QA, so `getbootstrap` returned `adminExists:true` before any migration. Testing used an isolated `--persist-to /tmp/t2-state` instead. Teams sharing the default local DB should expect cross-contamination; use separate `--persist-to` dirs.

## Coverage notes

- Action count verified in source: 49 handlers (17 auth + 20 patient + 7 admin + 5 backup incl. scheduler-only `runautobackups`). All 5 removed appointment/payment actions return `Unknown action` (2 tested directly; the other 3 — `setappointmentstatus`, `deleteappointment`, `deletepayment` — were not called, same code path).
- Not covered in this run (out of brief scope): OTP 2-minute expiry timing, 15-minute lock expiry timing, auto-backup cron, media upload limits removal beyond code inspection, admin login-logs/duration APIs, `wipealldata`, delete-patient OTP flow. No failures are implied for these — they were simply not in the brief.
- No real credentials, keys, PINs, OTPs or tokens appear in this report; all test values are fake.
