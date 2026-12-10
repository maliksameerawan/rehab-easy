# Rehab Easy — Frontend QA Report (Team 5, agent 5D)

- **Scope:** `~/workspace/rehab-easy-cloudflare/public/` — static frontend only.
  The live existing app (slug `rehab-easy`) was **never touched**.
- **Checker:** `scripts/qa/frontend-check.sh` — re-runnable, grep-based.
  Run it with `bash scripts/qa/frontend-check.sh` from the pack root.
  Exit 0 = all checks pass; exit 1 = any check fails. A file that does not
  exist yet is reported as FAIL with reason "not yet built" (the script
  never crashes on a missing file).
- **Runs:** 22:41 PKT — 43 PASS / 4 FAIL (all 4 were checker false positives
  from rule statements inside comments + one missed `r.screens.*`
  registration pattern; fixed in the script, verified by hand);
  22:44 PKT — **48 PASS / 0 FAIL, exit 0**;
  final re-run 22:47 PKT — **48 PASS / 0 FAIL, exit 0** (app.js had been
  edited by a parallel builder at 22:46 PKT between runs; all checks still pass).
- **Method:** grep checks + a full static read of every file present
  (`index.html`, `styles.css`, `i18n.js`, `app.js`, `auth.js`, `doctor.js`,
  `admin.js`, `patient.js`, `settings.js`; 5,429 lines total). `node --check`
  passes on all 7 JS files (parse only, nothing executed).
- **Not verified here:** nothing was run in a browser and nothing was
  deployed — rendering, tap behaviour, OTP delivery and the lock screen
  still need a live device/browser check. No deploy/live claim is made.

## Result table

| check | expected | observed | result |
|---|---|---|---|
| file index.html exists | present | present (31 lines) | PASS |
| file styles.css exists | present | present (333 lines) | PASS |
| file i18n.js exists | present | present (637 lines) | PASS |
| file app.js exists | present | present (711 lines) | PASS |
| file auth.js exists | present | present (999 lines) | PASS |
| file doctor.js exists | present | present (1,077 lines) | PASS |
| file admin.js exists | present | present (734 lines) | PASS |
| file patient.js exists | present | present (452 lines) | PASS |
| file settings.js exists | present | present (455 lines) | PASS |
| index.html script order | i18n, app, auth, doctor, admin, patient, settings | exactly that order | PASS |
| screen adminHome in admin.js | `RE.screens.adminHome` registered | registered (admin.js:325) | PASS |
| screen adminPanel in admin.js | registered | registered (admin.js:366) | PASS |
| screen doctorProfileAdmin in admin.js | registered | registered (admin.js:618) | PASS |
| screen loginActivity in admin.js | registered | registered (admin.js:607) | PASS |
| screens registered in app.js | ≥1 `RE.screens.*` | welcome, login, lock, forgot | PASS |
| screens registered in auth.js | ≥1 `RE.screens.*` | welcome, login, signup, forgotPin, lock, pending, adminSetup (via `r.screens.*`, `r = RE()`) | PASS |
| screens registered in doctor.js | ≥1 `RE.screens.*` | doctorHome, patients, addPatient, doctorProfile, patientDetail, sectionEdit, weekDetail, weekForm | PASS |
| screens registered in patient.js | ≥1 `RE.screens.*` | myRecord, patientProfile, patientRecord | PASS |
| screens registered in settings.js | ≥1 `RE.screens.*` | settings | PASS |
| greeting Salam in all 16 languages | 16 `greeting: "Salam…"` keys in i18n.js | 16/16 | PASS |
| no Hello greeting | no "Hello" used as a greeting in code | none in comment-stripped code; the only hits are rule statements in comments (i18n.js:15, app.js:74, app.js:689) | PASS |
| no "5 photos" limit text | absent | absent from comment-stripped code | PASS |
| no "3 videos" limit text | absent | absent | PASS |
| no "5 MB" limit text | absent | absent | PASS |
| no "15 MB" limit text | absent | absent | PASS |
| no "Picture Only" text | absent | absent | PASS |
| no "Photo Only" text | absent | absent | PASS |
| no "Daily frequency" text | absent | absent (only in settings.js header comment describing the rule) | PASS |
| no appointment UI/API | absent | absent from code; only in comments stating removal (app.js:705, admin.js:18, settings.js:59) | PASS |
| no payment UI/API | absent | absent from code; same comments as above | PASS |
| no Upload button | no button labelled Upload | none; photo pickers are round avatar + camera icon, tap to choose (doctor.js:181-186, patient.js:260) | PASS |
| no Restore in backup UI (settings.js) | no "restore" word in settings.js code | none in comment-stripped code | PASS |
| no Restore/Delete backup buttons | no restoreBackup/deleteBackup or "Restore/Delete Backup" label | none | PASS |
| i18n key backupNow | present | present (i18n.js) | PASS |
| i18n key lastBackup | present | present (i18n.js) | PASS |
| 16 languages in i18n.js | en ur roman ar hi pa ps sd bn tr fa es fr de zh ru in RE.LANGUAGES and RE.I18N | all 16 in both | PASS |
| RE.LANGUAGES count = 16 | 16 entries | 16 | PASS |
| RTL for Urdu + Arabic | RE.RTL_LANGS lists ur and ar | `["ur", "ar", "fa"]` (fa extra, see notes) | PASS |
| "Salam" greeting in admin.js | adminHome renders Salam | `"<h1>Salam" + name` (admin.js:327) | PASS |
| dark + light themes in styles.css | both `[data-theme="dark"]` and `[data-theme="light"]` | both present | PASS |
| no extra themes | no Ocean/Forest/Plum/Sunset/Slate theme names | none (word-boundary grep; "translate" in CSS transforms is not a theme) | PASS |
| gender error below field, left-aligned | error element below the Select Gender field, left-aligned | doctor.js:455-462 — `<select id="re-f-gender">` followed by `<div class="re-err" id="err-gender">`; `.re-err` CSS is `display:block;text-align:left;margin:6px 2px 0` (doctor.js injected CSS); styles.css `.field-error` also has no right alignment | PASS |
| OTP auto-focus in auth.js | `.focus()` calls on OTP inputs | auth.js:428, 437, 441-443 (box-to-box advance, paste, backspace/arrows) | PASS |
| OTP focus after code sent (setSent → focus) | focus moves to OTP box when the code is sent | auth.js:475-479 — `setSent()` calls `apiObj.focus()` ("auto-focus: code sent -> focus moves to the OTP box"); called by all 4 send flows: login (597), signup (708), forgot-PIN (801), adminSetup (951), plus resend (457) | PASS |
| unlockwithpin used | `unlockwithpin` action called | app.js:558 (lock screen), auth.js:854 (expired-session unlock) | PASS |
| lock screen code present | PIN-only lock screen | app.js:508 `RE.screens.lock` — PIN input + dots, "Enter your PIN to continue", no phone re-entry, no OTP; auth.js:825-854 same path for expired sessions | PASS |
| 1-hour session | 1-hour constant | `RE.SESSION_TIMEOUT_MS = 60 * 60 * 1000` (app.js:22); `SESSION_MS = 60 * 60 * 1000` (auth.js:20); expiry → lock screen via `RE.checkSessionExpiry` / `isSessionExpired` (app.js:427-440, 605-625) | PASS |
| no secret literals in public/ | no API key / token literal | none found | PASS |

**Counts: 48 PASS, 0 FAIL, 0 PENDING.**

## Static-read notes (evidence behind the table)

- **Screens (all registered as `RE.screens.<name>`):** welcome, login, signup,
  forgotPin, lock, pending, adminSetup (auth.js); forgot, lock, login, welcome
  (app.js); doctorHome, patients, addPatient, doctorProfile, patientDetail,
  sectionEdit, weekDetail, weekForm (doctor.js); adminHome, adminPanel,
  doctorProfileAdmin, loginActivity (admin.js); myRecord, patientProfile,
  patientRecord (patient.js); settings (settings.js).
- **Greeting:** `RE.greet(name)` (app.js:74-78) returns `"Salam, <First>"` or
  `"Salam"`; every i18n `greeting` key in all 16 languages starts with
  "Salam". No "Hello" greeting anywhere in code.
- **Backup UI (settings.js:199-207):** the Cloud Backup card renders exactly
  a "Backup Now" button (`t("backupNow")`) and one
  `"Last backup: <date/time>"` line (`t("lastBackup")`). No frequency text,
  no Restore button, no Delete button. Last backup refreshes silently from
  `me` / `listbackups` (settings.js:325-331). Admin doctor profile shows a
  read-only "Last backup" field (admin.js:649).
- **Photo/avatar:** doctor add/edit patient uses `avatarPickerHtml`
  (doctor.js:181-186) — "round avatar + camera icon only. Tap to choose /
  replace", camera SVG badge, `aria-label="Change photo"`. Patient profile
  uses a camera button (📷, patient.js:260) with hidden file input. No Upload
  button, no "Photo Only" / "Picture Only" text, no media-limit text
  anywhere (patient.js:5 and doctor.js header state the rule; the only
  "Delete" in media code is the per-media "Delete media?" confirm in
  doctor.js:236, not a backup control).
- **Gender error:** see table row; the error div sits directly under the
  select in markup and is explicitly `text-align:left`.
- **Lock/session:** 1-hour inactivity clock (`lastActivity`, refreshed on
  every successful `RE.api` call); expiry shows the PIN-only lock screen and
  keeps the stored token so `unlockwithpin` can authenticate (app.js:427-440).
  A 401 during unlock clears the session and goes to welcome.
- **i18n coverage:** en/ur/roman/ar/hi have full key coverage; the other 11
  languages carry the core keys only and fall back to English via `RE.t()`
  (stated in the i18n.js header). RTL list is `["ur", "ar", "fa"]`.

## Observations (not failures — for the parent to note)

1. **"Backup restored" text in admin.js is an activity-log label only**
   (LOG_FILTERS "Backups restored", admin.js:58; `logLabel` "Backup restored",
   admin.js:561). It is not a Restore button and no restore UI exists in the
   frontend. The word-boundary check in the script deliberately does not
   flag "restored".
2. **Duplicate screen keys across app.js and auth.js:** app.js registers
   welcome/login/lock/forgot; auth.js (loaded after app.js) re-registers
   welcome/login/lock and adds signup/forgotPin/pending/adminSetup, so the
   auth.js versions win by load order. This matches auth.js's header
   ("Owns ONLY the auth screens") and looks intentional, not a bug — but it
   is the one place where two files own the same screen names.
3. **Server-side backup/restore still exists behind the API** (settings.js
   header: `restorebackup` needs confirm "RESTORE"; `updatesettings` accepts
   `backupFrequency`; auto-backup runs daily 03:19 PKT server-side). None of
   it is exposed in the backup UI, which is what the frontend rule requires.
4. **Files were still changing during this QA run** (parallel builders;
   timestamps 22:39–22:43 PKT). This report reflects the state at the 22:44
   PKT checker run; re-run `scripts/qa/frontend-check.sh` before relying on
   it after further builds.
5. **Not covered by this pass:** runtime behaviour (rendering, taps, OTP
   delivery, actual lock after 1 hour, backup round-trip). Static checks
   only — a live browser/device check is still needed before calling the
   frontend done.
