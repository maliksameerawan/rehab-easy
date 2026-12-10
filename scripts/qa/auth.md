# Auth Flows QA — Rehab Easy (Cloudflare pack)

**Agent:** TEAM 5, agent 5A (auth flows QA)
**Date/time:** 2026-12-07 ~22:40–23:05 PKT
**Scope:** LOCAL testing only. Nothing deployed, nothing live. The live existing app (slug `rehab-easy`) was never touched.
**Code under test:** `~/workspace/rehab-easy-cloudflare/src/index.js`
**`src/index.js` md5:** `04e6e7ca4f8139d514f76312814d6d4e` — identical at harness start and end, so no mid-edit code change landed during the test run (two wrangler live-reloads were seen at ~17:42 UTC *before* the run started, while another agent was editing; the run itself was on stable code).
**Harness:** `/tmp/auth-qa/harness.mjs` (+ `/tmp/auth-qa/repro-otp-lock.mjs`, `/tmp/auth-qa/repro-forgot-lock.mjs`, raw output `/tmp/auth-qa/results.json`)
**Method:** `wrangler dev --local` on port **8788** (`GET /api/health` → `{ok:true, emailOtpEnabled:false}` — no Brevo key locally, so every OTP arrived via the Test Only `testCode` fallback; the real-email OTP path was **not** tested). All phones/PINs are obviously fake test-only values (`+92 300 0000091` … `+92 300 0000097`, PINs `123456` etc.). Sessions were aged by updating `expires_at` directly in the local D1 SQLite file (test DB only).

## Result summary

| | Count |
|---|---|
| Strict PASS | **39** |
| Strict FAIL | **1 — T22 (3 wrong OTPs do NOT actually lock the account)** |
| Observation (not a pass/fail assertion) | 1 — T31 |
| **Total rows** | **41** |

The one failure is real, reproduced twice in isolation, and is a security-relevant bug (see § Failure analysis).

## Test table

| Test | Expected | Observed | Result |
|---|---|---|---|
| T01 admin signup: request code | `ok:true`, `emailed:false`, 6-digit `testCode` (no Brevo key locally) | `{"status":200,"ok":true,"emailed":false,"note":"OTP sent to your email and phone number.","testCode":"<present>"}` | PASS |
| T02 admin signup: complete → active | `ok:true`, `status=active`, `userId` present | `{"ok":true,"status":"active","userId":1,"message":"Your account is ready. You can log in now."}` | PASS |
| T03 doctor signup: request code | `ok:true`, `testCode` present | `{"ok":true,"emailed":false,"testCode":"<present>"}` | PASS |
| T04 doctor signup: complete → pending | `ok:true`, `status=pending` | `{"ok":true,"status":"pending","userId":2,"message":"Your account is created and waiting for Admin approval."}` | PASS |
| T05 pending doctor login blocked | `ok:false`, "waiting for Admin approval" | `{"ok":false,"error":"Your account is waiting for Admin approval. Please contact the Admin."}` | PASS |
| T06 admin full login (PIN+OTP) → token | `ok:true`, token returned | `{"ok":true,"token":"c0d61e614c77…","user":{"id":1,"role":"admin","status":"active"}}` | PASS |
| T07 admin approves doctor | `ok:true`, `status=active` | `{"ok":true,"status":"active"}` | PASS |
| T08 approved doctor full login → token | `ok:true`, token returned | `{"ok":true,"token":"4995de79d838…","user":{"id":2,"role":"doctor","status":"active"}}` | PASS |
| T09 lock-test user approved (setup) | `ok:true` | `{"ok":true,"status":"active"}` | PASS |
| T10 wrong PIN #1 message + tries left | `ok:false`, "PIN incorrect. 2 tries left before a 15-minute lock." | Exact match, status 400 | PASS |
| T11 wrong PIN #2 message + tries left | `ok:false`, "PIN incorrect. 1 try left before a 15-minute lock." | Exact match, status 400 | PASS |
| T12 wrong PIN #3 → 15-min lock | `ok:false`, "Too many wrong PINs. Your account is locked for 15 minutes.", `locked:true` | Exact match, `locked:true`, status 400 | PASS |
| T13 lock row in DB | `locked_until` ≈ now+15 min, `failed_attempts=0` (reset on lock) | `locked_until` in ~15 min, `failed_attempts=0` | PASS |
| T14 correct PIN while locked → still blocked | `ok:false`, lock message | `"Your account is locked for 15 minutes after too many wrong tries. Please contact the Admin."` | PASS |
| T15 after manual lock clear (test DB): correct PIN login works | `ok:true`, token | `{"ok":true,"token":"8b340b5083f5…","user":{"id":3,"role":"doctor"}}` | PASS |
| T16 login correct PIN → OTP step | `ok:true`, `emailed:false`, `testCode` present | `{"ok":true,"emailed":false,"testCode":"<present>"}` | PASS |
| T17 OTP wrong #1 → tries left | `ok:false`, "The code is incorrect. 2 tries left." | Exact match, status 400 | PASS |
| T18 OTP wrong #2 → tries left | `ok:false`, "The code is incorrect. 1 try left." | Exact match, status 400 | PASS |
| T19 OTP correct after 2 wrong → login succeeds | `ok:true`, token returned | `{"ok":true,"token":"d22fe0e982f4…"}` | PASS |
| T20 OTP replay (same code reused) → must fail | `ok:false` (code expired / already used) | `{"ok":false,"error":"This code has expired. Please request a new code."}` | PASS |
| T21 OTP wrong #3 → 15-min lock (response) | `ok:false`, "Too many wrong codes. Your account is locked for 15 minutes.", `locked:true` | Exact match, `locked:true`, status 400 — **but see T22: the lock is only in this response, not in the DB** | PASS (response text only) |
| **T22 account locked after 3 wrong OTPs** | `loginstart` with correct PIN → `ok:false`, lock message | **`loginstart` returned `ok:true` with a fresh `testCode` immediately after the "locked" response** — account was never locked | **FAIL** |
| T23 forgot-flow setup: login with old PIN works | `ok:true`, token | `{"ok":true,"token":"59c44fdaea15…"}` | PASS |
| T24 forgot PIN: request code | `ok:true`, `testCode` present | `{"ok":true,"testCode":"<present>"}` | PASS |
| T25 forgot PIN: wrong code rejected | `ok:false`, incorrect-code message | `"The code is incorrect. 2 tries left."` | PASS |
| T26 forgot PIN: reset with correct code | `ok:true`, "PIN was changed" | `{"ok":true,"message":"Your PIN was changed. Please log in with the new PIN."}` | PASS |
| T27 old PIN stops working after reset | `ok:false`, "PIN incorrect" | `"PIN incorrect. 2 tries left before a 15-minute lock."` | PASS |
| T28 new PIN works (PIN+OTP → token) | `ok:true`, token | `{"ok":true,"token":"f3c74b87d46f…"}` | PASS |
| T29 pre-reset session token ended by reset | `ok:false`, "session has ended" (401) | `{"status":401,"ok":false,"error":"Your session has ended. Please log in again."}` | PASS |
| T30 unlock setup: login → token | `ok:true`, token | `{"ok":true,"token":"984e252b940a…"}` | PASS |
| T31 OBSERVED: `unlockwithpin` on STILL-VALID token | Observed only (spec covers expired token) | **Succeeds** — returns a fresh token and deletes the old session, even though the old token had not expired. Code has no "must already be expired" check. | OBSERVED (see § Observations) |
| T32 session older than 1h → rejected | `me` → `ok:false`, "Your session has ended. Please log in again." (401) | Exact match, status 401 (session aged to 61 min via test-DB update) | PASS |
| T33 `unlockwithpin` expired token + correct PIN → new session | `ok:true`, new token, no OTP involved | `{"ok":true,"token":"eaa8ff4a7d70…","user":{"id":6,"role":"doctor"}}` — new token ≠ old token, no OTP step | PASS |
| T34 new session from unlock works (`me`) | `ok:true`, user returned | `{"ok":true,"user":{"id":6,"role":"doctor","phone":"+923000000096"}}` | PASS |
| T35 `unlockwithpin` wrong PIN #1 → tries left | `ok:false`, "PIN incorrect. 2 tries left before a 15-minute lock." | Exact match, status 400 | PASS |
| T36 `unlockwithpin` wrong PIN #2 → 1 try left | `ok:false`, "PIN incorrect. 1 try left before a 15-minute lock." | Exact match, status 400 | PASS |
| T37 `unlockwithpin` wrong PIN #3 → 15-min lock | `ok:false`, `locked:true`, lock message | Exact match, `locked:true` | PASS |
| T38 unlock-lock also blocks normal login | `ok:false`, lock message | `"Your account is locked for 15 minutes after too many wrong tries. Please contact the Admin."` | PASS |
| T39 `unlockwithpin` with NO oldToken → fails | `ok:false`, 401 "session has ended" | `{"status":401,"ok":false,"error":"Your session has ended. Please log in again."}` | PASS |
| T40 `unlockwithpin` with unknown oldToken → fails | `ok:false`, 401 "session has ended" | `{"status":401,"ok":false,"error":"Your session has ended. Please log in again."}` | PASS |
| T41 `unlockwithpin` token expired >24h ago → fails | `ok:false`, 401 "session has ended" | `{"status":401,"ok":false,"error":"Your session has ended. Please log in again."}` (session aged 25h) | PASS |

## Failure analysis — T22: 3 wrong OTPs do NOT lock the account

**What the user sees:** after the 3rd wrong OTP the API answers `locked:true` + "Too many wrong codes. Your account is locked for 15 minutes." — but the account is not locked at all. A `loginstart` with the correct PIN immediately succeeds and issues a fresh OTP.

**Reproduced in isolation** (`/tmp/auth-qa/repro-otp-lock.mjs`, fresh test user `+92 300 0000097`):

| Step | `users.failed_attempts` | `users.locked_until` | OTP row `attempts` |
|---|---|---|---|
| After `loginstart` | 0 | null | 0 |
| After wrong OTP #1 | 0 | null | 1 |
| After wrong OTP #2 | 0 | null | 2 |
| After wrong OTP #3 (response says `locked:true`) | **1** | **null** | 3 |
| `loginstart` correct PIN right after | 0 (cleared) | null | new code issued, `ok:true` |

No `account_locked` row appears in `login_logs` for the OTP case (the PIN-lock and unlock-PIN-lock cases do log it).

**Root cause (code, `src/index.js`):** `verifyOtp` counts wrong guesses only on the OTP row (`otps.attempts`), and calls `lockAccount` only inside the `attempts >= MAX_TRIES` branch. `lockAccount` decides from the *user's* `failed_attempts` counter (the PIN-tries counter), which wrong OTPs never increment — so on the 3rd wrong OTP it runs once with `failed_attempts = 0`, computes `tries = 1 < 3`, sets `failed_attempts = 1`, and returns "not locked", while `verifyOtp` still returns `locked:true`. The wrong-PIN path works (T10–T14) precisely because `loginstart` calls `lockAccount` on *every* wrong PIN.

**Impact:** the OTP 3-strike lock is effectively non-functional — unlimited OTP guessing is possible by requesting a fresh code after every 3 wrong guesses (each fresh `loginstart` also resets `failed_attempts` to 0). The API's lock message is misleading.

**Same flaw, same shared function:** verified for the forgot-PIN path too (`/tmp/auth-qa/repro-forgot-lock.mjs` — 3 wrong `forgot_pin` codes → `locked:true` in the response, `locked_until` stays null, correct-PIN `loginstart` succeeds at once). The signup OTP path uses the same `verifyOtp`, so it follows the same code path (not directly exercised — no separate test run for it).

**Suggested fix (for the owning agent, not applied here):** in `verifyOtp`, lock on OTP attempts directly — e.g. when `attempts >= MAX_TRIES`, set `locked_until = now + 15 min` on the user (and log `account_locked`) instead of routing through the PIN counter; or call `lockAccount` on every wrong OTP so the shared counter actually reaches 3.

## Observations (not failures)

1. **T31 — `unlockwithpin` accepts a still-valid token.** The code checks only that the old token exists and expired < 24h ago; it never requires the session to have expired first. So a valid token + correct PIN yields a fresh token (old session deleted). Not a spec violation as written (spec only defines the expired-token case), but it means PIN-only re-entry can also silently rotate/extend a live session. Worth a product decision, not a QA fail.
2. **Email OTP path untested.** Locally `emailOtpEnabled:false` (no Brevo key in the local env), so all OTPs came back as `testCode` with `emailed:false`. The `emailed:true` / Test Only box hidden path needs a separate check with a key configured.
3. **Baseline/harness caveats.**
   - The local D1 file shipped with **no tables**: `wrangler dev --local` did not auto-apply `migrations/0001_init.sql`, and `wrangler d1 execute --local --file=…` fails on the migration's first line (`PRAGMA journal_mode = WAL;` → `SQLITE_AUTH`). I applied the migration directly to the local SQLite file with Python, skipping only that PRAGMA line (WAL was already on; all statements are `CREATE … IF NOT EXISTS`, so this is idempotent and touched no pack file). This is a deploy-pipeline note, not an auth result.
   - Port 8787 was already occupied by another workerd process when I started (it died during setup); I ran my own server on **8788** and stopped it afterwards. Another QA agent is running its own dev server on 8791 with its own `--persist-to` state — untouched.
   - All test data lives only in the local D1 file; nothing was written to any pack file except this report. No real API key, password, PIN, OTP or token appears in any file or in this report (only truncated test tokens and fake test phones/PINs).

## What was NOT tested here

- Real Brevo email delivery / `emailed:true` path (see observation 2).
- OTP 2-minute expiry (only single-use/replay was tested).
- Patient signup / patient login flows, admin block/reject/duration, backup/restore (other teams' scope).
- Anything on a deployed URL — all local only.
