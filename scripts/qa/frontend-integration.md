# Rehab Easy — Frontend Integration Test (T3)

- **When:** 2026-12-07 ~22:45–23:00 PKT (before the 12:00 PKT deadline)
- **Scope:** `~/workspace/rehab-easy-cloudflare/public/` only — read-only testing, nothing edited.
- **Method:** file inventory, `node --check`, `python3 http.server` + curl, node stub-load of all 7 JS files in index order (minimal DOM stub — see script), grep checks for forbidden/required strings, static code reads. **No live browser here, so no render/tap-through testing was done and nothing is claimed deployed or live.**
- **Re-runnable check:** [frontend-integration-check.sh](sandbox://workspace/rehab-easy-cloudflare/scripts/qa/frontend-integration-check.sh) — `bash scripts/qa/frontend-integration-check.sh [port]`
- **Result: report table 27 PASS / 3 FAIL / 2 PENDING** (32 checks below); the re-runnable script's own count is **54 PASS / 2 FAIL / 2 PENDING** (it checks more granular items and does not cover the duplicate-screen check). Re-run finished ~23:05 PKT.
- **Files were still landing during the test** (other agents working; admin.js/auth.js/doctor.js/patient.js/settings.js/i18n.js re-saved 22:46–22:49 PKT). The final numbers above are from the last re-run; two findings changed mid-test — see rows 28–29.

## Verdict

The frontend is **largely integrated and passing**: all 9 files exist, all JS parses, the site serves 200 on every file, all 22 required screens register, Salam/unlockwithpin/Backup Now/16 languages/RTL/Dark-Light are all correct, and there are **no** appointment/payment UI or API calls and **no** literal limit texts ("5 photos", "3 videos", "5 MB", "15 MB", "Picture Only", "Photo Only", "Daily frequency").

**3 real FAILs, all fixable without redesign:**

1. **Roman Urdu code mismatch (auth)** — auth.js uses `'ur-rom'`, everything else uses `'roman'`; picking Roman Urdu in the auth language popup stores a code with no i18n table, so it falls back to English.
2. **Photo size cap + "too large" text still present (patient + doctor)** — both files now enforce a ~1.5 MB data-URL cap with "This picture is too large to save. Please choose a smaller picture." It is documented as a technical D1 guard (2 MB row limit), not the old 5 MB/15 MB user limits — but a size cap + limit text still exists, against the brief's "remove all media upload limits and remove the limit text". Parent/Zack call whether to accept it as a technical guard.
3. **Duplicate welcome/lock screens (shell/auth, low)** — app.js and auth.js both define `welcome` and `lock`; auth.js (loaded later) wins. The shell's lock has dead forgot-PIN wiring (`RE.screens.forgot` never exists). Now documented in the app.js header as intentional override/fallback, but the shell fallback path is still broken.

**Fixed by a late landing during this test:** the admin Profile tab had no screen at 22:45 PKT; `adminProfile` was registered in admin.js:370 at ~22:49 PKT and now resolves correctly — no longer a FAIL.

## Check table

| # | Check | Expected | Observed | Result |
|---|---|---|---|---|
| 1 | All public/ files exist | index.html, styles.css, 7 JS files | All 9 present (index.html 1,245 B; app.js 727 lines; auth.js 999; doctor.js 1,077; admin.js 734; patient.js 452; settings.js 455; i18n.js 717; styles.css 333) | PASS |
| 2 | `node --check` every .js | All parse | All 7 OK | PASS |
| 3 | index.html script order | i18n, app, auth, doctor, admin, patient, settings | Exactly that order; styles.css linked; `data-theme="dark"` default | PASS |
| 4 | Serve + curl GET / | 200 + index.html | 200, 1,245 B, text/html (python http.server, port 18123, stopped after) | PASS |
| 5 | Serve + curl each .js/.css | 200 each | 200 for all 9 files; /missing.js correctly 404 | PASS |
| 6 | RE.screens registry (node stub load, all files in order) | 22 required screens register | All 22 present: welcome, login, signup, forgotPin, lock, pending, adminSetup, doctorHome, patients, addPatient, patientDetail, sectionEdit, weekDetail, weekForm, doctorProfile, adminHome, adminPanel, doctorProfileAdmin, loginActivity, myRecord, patientProfile, settings — plus alias `patientRecord` (23 keys total). Stub-load crash after enumeration is a stub gap only (`window.addEventListener` not stubbed; `RE.boot()` auto-runs at load) | PASS |
| 7 | Greeting "Salam" present | Salam in greeting strings, all languages | 24 hits; `RE.greet()` returns "Salam, <First>"; all 16 i18n `greeting` strings start with Salam | PASS |
| 8 | "Hello" as greeting absent | No user-visible Hello greeting | 3 hits, all in comments stating "Never Hello" (i18n.js:15, app.js:75, app.js:705) | PASS |
| 9 | `unlockwithpin` present | Lock screen uses it | 9 hits; app.js lock + auth.js lock + settings.js change-PIN step 1 all call `unlockwithpin` | PASS |
| 10 | Lock screen PIN-only | PIN field only, no OTP | Both lock screens are PIN-only; auth.js lock: "Only a PIN field — no phone field, no OTP" | PASS |
| 11 | "Last backup" + "Backup Now" present | Both in settings UI | "Last backup" 10 hits, "Backup Now" 4 hits; settings renders `Last backup: <date/time>` (Asia/Karachi) | PASS |
| 12 | Settings backup section | ONLY Backup Now + Last backup line | settings.js:199–213 renders exactly that; comment confirms "No frequency text, no Restore button, no Delete button" | PASS |
| 13 | No Restore/Delete backup buttons in UI | None rendered | None rendered in settings. "Restore"/"Delete" appear only in comments, the `restorebackup` doc comment (app.js:720), and admin login-activity log labels (`backup_restored` event name, not a button) | PASS |
| 14 | 16 languages in i18n.js | en, ur, roman, ar, hi, pa, ps, sd, bn, tr, fa, es, fr, de, zh, ru | All 16 keys in `RE.I18N` and `RE.LANGUAGES`; en/ur/roman/ar/hi full 91 keys each, other 11 core-only 26 keys each (by design per i18n.js header) | PASS |
| 15 | RTL for Urdu/Arabic | dir=rtl for ur/ar | `RE.RTL_LANGS = ["ur","ar","fa"]`; app.js + settings.js set `dir` rtl/ltr accordingly | PASS |
| 16 | ONLY Dark/Light themes | No Ocean/Forest/Plum/Sunset/Slate theme | `setTheme` coerces to dark/light only; single toggle. Ocean/Forest/Plum/Sunset appear only in the settings.js:46–47 comment saying they do NOT exist; "Slate" hits are CSS `translate` matches, not a theme | PASS |
| 17 | No limit texts | "5 photos", "3 videos", "5 MB", "15 MB" absent | 0 hits each as standalone texts. Note: "1.5 MB" appears in a comment (patient.js:341, "Threshold ~1.5 MB") — substring of the forbidden "5 MB" pattern, not the old 5 MB limit; the script excludes that form. The live 1.5 MB cap itself is row 28. | PASS |
| 18 | No "Picture Only"/"Photo Only" | Absent | 0 hits each; doctor profile has only round avatar + camera icon, no such lines, no Upload button (see #20) | PASS |
| 19 | No "Daily frequency" | Absent | 0 hits | PASS |
| 20 | No Upload button / "Upload" text | Photo = round avatar + camera icon only | No visible "Upload" text anywhere. Doctor avatar picker is a `<button>` wrapping the round avatar + camera SVG (aria-label "Change photo", hidden file input); patient profile uses a camera-icon button. No literal Upload button. | PASS |
| 21 | No appointment/payment UI or API calls | None | 0 API calls to addappointment/setappointmentstatus/deleteappointment/addpayment/deletepayment; 0 `upcomingAppointments`/`paymentTotal`/`paymentCount`. "appointment"/"payment" appear only in 3 comments stating they were removed | PASS |
| 22 | OTP auto-focus on code send | focus() moves to OTP box after send | auth.js:479 `apiObj.focus()` in `setSent()` ("auto-focus: code sent -> focus moves to the OTP box"); also called from signup/forgot flows (auth.js:707, 728, 809, 968) | PASS |
| 23 | OTP auto-focus in settings change-PIN | focus() after code request | settings.js:402 `if (otp) otp.focus();` after `requestchangepincode` | PASS |
| 24 | Doctor profile photo | Round photo + camera icon only, no "Photo only" lines, no Upload button | doctor.js:872+ avatarPickerHtml only; "Remove photo" link only when a photo exists; no forbidden lines | PASS |
| 25 | Session 1-hour expiry wired | 1h sliding, boot on load | app.js `SESSION_TIMEOUT_MS = 3600000`; `RE.boot()` on DOMContentLoaded + immediate; expired session routes to lock screen | PASS |
| 26 | Admin setup routing | First-run no-admin → adminSetup | auth.js welcome calls `getbootstrap`; `adminExists === false` → `go('adminSetup')`; no Admin button on welcome page | PASS |
| 27 | Roman Urdu code consistent | One code everywhere | **FAIL — auth.js:29 uses `'ur-rom'` for Roman Urdu; i18n.js uses `'roman'` (RE.I18N key, RE.LANGUAGES code).** Auth popup stores `'ur-rom'` in localStorage/setState with no mapping; `RE.setLang` falls back to `'en'` for unknown codes, so Roman Urdu picked in the auth popup silently becomes English. Settings popup is correct (uses RE.LANGUAGES, `'roman'`). | FAIL |
| 28 | No media size limit enforced | No count/size cap, no limit text | **FAIL — a ~1.5 MB photo data-URL cap is enforced in BOTH files, with limit text.** doctor.js:171 `MAX_PHOTO_DATA_URL = 1500000` + `PHOTO_TOO_LARGE_MSG = "This picture is too large to save. Please choose a smaller picture."` (enforced :190, videos exempt); patient.js:341–343 same 1,500,000 threshold + `photoTooLarge` message (i18n.js:151/188). Comment claims it is a technical cap only (D1 2 MB row limit), "NOT a user upload limit" — but the brief's "remove all media upload limits and remove the limit text" is not literally met: a cap + "too large" text remain. Raised from ~900k chars in the first run to 1.5M by a late landing during this test. | FAIL |
| 29 | Admin Profile screen exists | Admin nav Profile tab resolves to a screen | **PASS (fixed by a late landing during this test).** At 22:45 PKT no `adminProfile` existed and admin Profile fell back to welcome; admin.js:370 now registers `RE.screens.adminProfile` (landed ~22:49 PKT, confirmed in the final stub run: 24 screens incl. adminProfile). Doctor (`doctorProfile`) and patient (`patientProfile`) resolve fine. | PASS |
| 30 | Single ownership of welcome/lock screens | One definition each | **FAIL (low) — both app.js (welcome:444, lock:508) and auth.js (welcome, lock via register() lines 987/991) define `welcome` and `lock`; auth.js loads later so it wins.** The shell's lock has dead wiring: it checks `typeof RE.screens.forgot === "function"` (never true — the screen is `forgotPin`, reachable only via `SCREEN_ALIASES.forgot`) and would call `RE.go("forgot")`. Harmless while auth.js loads, but the shell fallback is broken. | FAIL |
| 31 | `unlockwithpin` call shape consistent with DESIGN §5 | { phone, pin, oldToken } | **PENDING — three shapes in the frontend:** auth.js lock `{ phone, pin, oldToken, token }` (matches DESIGN §5); app.js lock `{ pin, phone }` (no oldToken); settings.js:382 change-PIN step 1 `{ pin }` only (token attached by RE.api). app.js:716 documents the token-auth `{pin}` variant, but DESIGN §5 specifies `{phone, pin, oldToken}` and the Worker may reject the live-session verify. Needs backend-team confirmation; not marked FAIL because the documented token-auth variant exists in the shell. | PENDING |
| 32 | Live browser render + tap-through | Welcome → login → home renders, nav works | **PENDING — no live browser in this subagent.** Static stub-load only proves files parse and screens register; real DOM rendering, tap flows, and OTP/lock flows on a device are NOT verified here. | PENDING |

## Issues list

| # | Severity | Issue | Owning fix team |
|---|---|---|---|
| 1 | **High** | Roman Urdu code mismatch: auth.js:29 `'ur-rom'` vs i18n.js `'roman'`. Auth language popup pick silently falls back to English. Fix: change auth.js LANGUAGES entry to `['roman', 'Roman Urdu']` (or map `ur-rom` → `roman` on pick). | auth |
| 2 | **Medium** | Photo size cap + limit text remain: ~1.5 MB data-URL cap in doctor.js:171/190 and patient.js:341–343, message "This picture is too large to save…" (i18n photoTooLarge). Documented as a D1 2 MB technical guard, not the old 5/15 MB user limits — but the brief asked for all limits + limit text removed. Needs a parent/Zack call: accept as technical guard, or remove. | patient + doctor |
| 3 | ~~**Medium**~~ **FIXED during test** | ~~Admin Profile tab dead~~ — `adminProfile` registered at admin.js:370 (~22:49 PKT). No action needed; verify on device. | admin (done) |
| 4 | **Low** | Duplicate welcome/lock definitions (app.js vs auth.js); shell lock's forgot-PIN wiring references non-existent `RE.screens.forgot`. Fix: keep one owner (auth) and delete the shell copies, or fix the shell lock to use `forgotPin`. | shell + auth |
| 5 | **Low (confirm)** | `unlockwithpin` called three ways (see check 31); settings change-PIN step 1 sends `{pin}` only. Confirm with backend which shape the Worker accepts for a live-session PIN verify; align all callers. | shell/auth + backend |
| 6 | **Note (not a fail)** | auth.js lock comment says "server session is 30-day sliding" — contradicts DESIGN §5 (1-hour sliding server expiry). Comment only; behaviour uses 1h client-side lock + `unlockwithpin` <24h rule. Fix the comment. | auth |
| 7 | **Note (not a fail)** | `RE.AUTH_SCREENS` lists `"otp"` and `"resetpin"` screens that are never registered (OTP is an inline box, not a screen). Harmless — only used to hide the nav — but dead names. | shell |

## Notes for the parent

- Re-ran all checks via the script at ~23:05 PKT (final: 54 PASS / 2 FAIL / 2 PENDING); files were still landing during the test (22:46–22:49 PKT) — adminProfile landed mid-test and the photo cap was raised 900k → 1.5M mid-test, both reflected above.
- The first script run hung (node stub never exited because `RE.boot()` leaves timers running); fixed with `process.exit(0)` in the stub plus curl timeouts — the committed script runs in ~2s.
- "Hello"/"appointment"/"payment"/theme-name hits are comment-only (comments stating the ban); the script's non-comment filter confirms this.
- No secrets were read or written. No public/ or pack file was edited; only the two QA files below were written.
- Not verified here (needs a browser/device pass): actual rendering, language switching end-to-end (esp. Roman Urdu after fix #1), OTP/lock flows against the live Worker, admin Profile navigation after fix #3, patient photo upload after fix #2.
