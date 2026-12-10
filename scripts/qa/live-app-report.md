# Rehab Easy — Live App Test Report (Team T1, agent T1)

- **Tested:** 2026-12-07, ~22:47–22:52 PKT (deadline 12:00 PKT same night)
- **Tester:** T1 — live existing app tester, READ-ONLY (nothing edited, sent, or logged into; no PIN/OTP/key written anywhere)
- **App:** Rehab Easy, existing app slug `rehab-easy`
- **Scope:** the 2026-12-07 evening UI edit — payments/appointments removal, OTP focus, 1-hour session + PIN-only re-entry, upload limits removed, gender-error fix, photo avatar + camera only, backup UI last-backup-only, greeting "Salam".

## ⚠️ How this was tested — read first

This subagent has **no `artifact.*` tools** (`artifact.status`, `artifact.list_actions`, `artifact.invoke` are not available at depth 2), so the three live-action calls in the brief **could not be run as specified**. Instead I verified the **live artifact itself** by its own on-disk source tree, built bundle, version pointer, and live database — all read-only:

- Live source: `~/workspace/ts-spaces/rehab-easy/` (client `client/src/App.tsx` + `i18n.ts`, server `server/src/actions.ts`)
- Live built bundle actually served: `client/dist/assets/index-2e5fpqf6.js` (built 2026-12-07 17:36 UTC)
- Live version pointer: `~/workspace/space-versions/rehab-easy/live` contains `v23`
- Live database: one read-only query on `app.db` (`sqlite3 "file:app.db?mode=ro"`, counts by role/status only — no names, phones, PINs or tokens read)

So "PASS" below means **verified in the live build's own code/bundle/DB**, not "clicked through in a browser". Anything that needs a real tap/keyboard/render still needs Zack's phone check — exact steps are in §4. Nothing in this report is claimed from an action I did not run.

## 1. Build status

| Item | Evidence |
|---|---|
| Live version | **v23** — `space-versions/rehab-easy/live` contains `v23`, updated 2026-12-07 17:37 UTC (22:37 PKT) |
| Build finished | **Yes.** `.space-build/manifest.json`: `built_at 2026-12-07T17:36:14Z` (22:36 PKT). `client/dist` and `server/dist` rebuilt 17:36–17:37 UTC. `client/src/App.tsx` last edited 17:35 UTC, `i18n.ts` 17:32 UTC — the UI edit is in the live build. |
| `artifact.status` | **NOT RUN — no such tool in this subagent.** Status above is from the version pointer + build manifest instead. Parent to confirm with `artifact.status` if a formal status string is needed. |

## 2. Action inventory (live server source `server/src/actions.ts`, 2,906 lines)

**48 actions defined** (`defineAction`, lines 691–2863). Full list:

`getBootstrap`, `getEmailOtpStatus`, `requestSignupCode`, `completeSignup`, `loginStart`, `loginVerify`, `requestPasswordResetCode`, `resetPinWithCode`, `me`, `logout`, `unlockWithPin`, `updateProfile`, `setMyPhoto`, `deleteMyPhoto`, `updateSettings`, `requestChangePinCode`, `changePin`, `getDoctorHome`, `listPatients`, `addPatient`, `updatePatient`, `setPatientPhoto`, `deletePatientPhoto`, `requestDeletePatientCode`, `deletePatient`, `getPatientRecord`, `getMyRecord`, `saveSection`, `addWeek`, `updateWeek`, `deleteWeek`, `addMedia`, `deleteMedia`, `listPatientExtras`, `addSession`, `deleteSession`, `backupNow`, `listBackups`, `restoreBackup`, `deleteBackup`, `runAutoBackups`, `purgeTestData`, `adminListUsers`, `adminListPatients`, `adminDoctorRecords`, `adminSetUserStatus`, `adminSetDuration`, `adminLoginLogs`.

| Check | Result |
|---|---|
| Payment actions (`addPayment`/`deletePayment`) | **ABSENT** — zero hits for `payment` in `actions.ts` and in the built bundle; migration `drizzle/0008_drop_appointments_and_payments.sql` drops the tables |
| Appointment actions (`addAppointment`/`setAppointmentStatus`/`deleteAppointment`) | **ABSENT** — zero hits for `appointment` in `actions.ts` and in the built bundle |
| `unlockWithPin` | **PRESENT** (`actions.ts:1228`) |
| Backup actions | **PRESENT** — `backupNow`, `listBackups`, `restoreBackup`, `deleteBackup`, `runAutoBackups` |
| `getBootstrap` / `getEmailOtpStatus` | **PRESENT** (`actions.ts:691`, `:706`) |

Note: `restoreBackup` / `deleteBackup` still exist **server-side** (API level) but the UI no longer calls them — see backup row in §3. `listPatientExtras` returns sessions only (no appointments/payments).

## 3. Result table

| # | Check | Evidence | Result |
|---|---|---|---|
| 1 | Build finished, UI edit live | v23 live 22:37 PKT; manifest `built_at` 22:36 PKT; `App.tsx` edited 22:35 PKT | **PASS** |
| 2 | No payment actions | 0 hits for `payment` in `actions.ts` + built bundle; migration 0008 drops tables | **PASS** |
| 3 | No appointment actions | 0 hits for `appointment` in `actions.ts` + built bundle | **PASS** |
| 4 | `unlockWithPin` exists | `actions.ts:1228`; used by lock screen `App.tsx:3743` | **PASS** |
| 5 | Backup actions exist | `backupNow`, `listBackups`, `restoreBackup`, `deleteBackup`, `runAutoBackups` | **PASS** |
| 6 | `getBootstrap` → Admin exists? | **NOT INVOKED (no artifact tool).** Equivalent read-only DB query: `SELECT role,status,COUNT(*) FROM users` → `admin\|active\|1`, `doctor\|active\|1` ⇒ **adminExists = true**. (Only 2 users in the live DB now — 1 active Admin, 1 active doctor — down from the 5 reported before the 2026-12-07 test-data wipe; Zack recreated the Owner himself that evening.) | **PASS** (via DB, not via action) |
| 7 | `getEmailOtpStatus` → Brevo email OTP enabled? | **NOT INVOKED — no artifact tool in this subagent, so no value was obtained by me.** Code path verified: `getEmailOtpStatus` (`actions.ts:706`) returns `emailOtpEnabled = status.configured`, where privileged `emailOtpStatus` (`privileged.ts:135-139`) returns `configured: brevoApiKey() !== ""`. Prior report (not mine, 2026-12-07 evening): builder-verified in sandbox `emailOtpEnabled: true`. **Parent must invoke `getemailotpstatus` via the artifact tool to confirm the live value.** | **NEEDS-DEVICE** (needs parent artifact invoke) |
| 8 | Payments/appointments nowhere in UI | 0 hits for `payment`/`appointment` in `App.tsx`, `i18n.ts`, and the built bundle; `getDoctorHome`/`listPatientExtras` return no appointment/payment fields | **PASS** |
| 9 | OTP focus moves to OTP box after code sent (every OTP screen) | `OtpBoxesInput` (`App.tsx:501-508`) auto-focuses on mount (`useEffect → inputRef.current?.focus()`); comment: "The input takes focus the moment it appears: the OTP step only ever renders after a code has been sent". Used on all 4 OTP screens: login (`:785`), forgot PIN (`:922`), signup (`:1173`), delete patient (`:1878`). Single invisible input over 6 boxes, paste-in-one-go supported (`:548`). | **PASS** (code; device spot-check in §4) |
| 10 | 1-hour session + PIN-only re-entry | Server: `PIN_WINDOW_MS = 60*60*1000` (`actions.ts:276`); `sessionWindowExpired` checks token age > 1h; `me` returns `pinRequired` from it (`:1192`); `unlockWithPin` (`:1228-1268`) takes PIN only, no phone/OTP, re-stamps session for a fresh 1h window, wrong PIN counts toward 3-strike 15-min lock. Client `LockScreen` (`App.tsx:3738-3780`): PIN input only + Unlock + Log out, no phone/OTP fields. **Nuance:** absolute session cap is 30 days (`SESSION_TTL_MS`, `:275`) — after 30 days only a full login works; within 1h of activity the app never interrupts. | **PASS** (code; device spot-check in §4) |
| 11 | Upload limits gone (no count/size limit, no limit text) | 0 hits in `App.tsx`, `actions.ts`, `i18n.ts`, built bundle for `5 photos`, `3 videos`, `5 MB`, `15 MB`, or any photo/video count/size limit code. Media inputs accept `image/*,video/*` with `multiple` (`App.tsx:1339`). `addMedia` records metadata only, no limit check. | **PASS** |
| 12 | Select Gender error below the field, left-aligned, not stuck to right border | Add Patient (`App.tsx:2593-2620`): one full-width error line **directly under the Age/Gender row**, `text-left`, `w-full`, inside form padding; comment: "a full-width, left-aligned line that never touches the card's border on either side". Edit-patient details use the same `ErrorNote` under the grid (`:2190`). Note: it is one shared form error line, not a gender-only inline message. | **PASS** (code; device spot-check in §4) |
| 13 | Photo area = round avatar + camera icon only (no "Picture Only" text, no Upload button) | 0 hits for `Picture Only`/`Photo Only` in source and bundle. Patient photo (`App.tsx:2080-2087`), Add Patient (`:2562-2566`), doctor profile (`:2737-2740`): round `Avatar` + small camera-icon badge, tap opens camera/gallery picker. No button labelled Upload anywhere; the 4 `Upload` hits in the bundle are the `CloudUpload` icon name and the `Uploading…` progress status (incl. Roman Urdu `Upload ho raha hai…`), not a button. Camera/Gallery buttons (`:1346-1352`) are the *media* (section/week) picker, not the photo area. | **PASS** (code; device spot-check in §4) |
| 14 | Cloud backup shows ONLY last backup date/time | `BackupPanel` (`App.tsx:2847-2883`, used in Settings): renders only `Last Backup: <date/time>` (from `user.lastBackupAt` or latest `listBackups` row) — comment: "no list, frequency picker, restore or delete control here any more". No Restore/Delete buttons or frequency picker in the Settings/Home backup card. **But see Issue #2 (minor):** frequency text still appears in the Admin Panel. | **PASS** (with minor Issue #2) |
| 15 | Greeting is "Salam", never "Hello" | `Hello`/`hello`: **0 hits** in `App.tsx`/`i18n.ts` — that half passes. **But the literal word "Salam" appears NOWHERE** in the live client source or built bundle (0 hits). English greeting is **`Salaam`** (`i18n.ts:58`, also German `:433`), Roman Urdu `Assalam-o-Alaikum` (`:458`), Urdu `السلام علیکم`, others localised (`Hola`, `Bonjour`, `Merhaba`…). Rendered on Home as `{greeting}, {name}` (`App.tsx:2325`). So the user sees "Salaam, <name>" in English, not the specified "Salam" (S-A-L-A-M). | **FAIL** (minor — spelling; see Issue #1) |

## 4. Counts

- **PASS: 13** (checks 1–6, 8–14; check 6 via read-only DB query, not via the action)
- **FAIL: 1** (check 15 — greeting spelling "Salaam" vs specified "Salam")
- **NEEDS-DEVICE / NOT VERIFIED BY ME: 1** (check 7 — `getEmailOtpStatus` live value; parent must invoke it with the artifact tool)
- **Not run as specified:** `artifact.status`, `artifact.list_actions`, `artifact.invoke` — no such tools exist in this subagent. Everything above is from the live source tree + built bundle + version pointer + read-only DB query instead.

## 5. Issues

| # | Severity | Issue | Owner |
|---|---|---|---|
| 1 | **Minor** | Greeting word is **"Salaam"** (EN + DE, `i18n.ts:58,433`), not the specified **"Salam"** (S-A-L-A-M). No literal "Salam" string exists anywhere in the live client source or built bundle. Other languages use localised greetings (Roman Urdu "Assalam-o-Alaikum", Urdu "السلام علیکم", Spanish "Hola", etc.) — only the EN/DE spelling is the mismatch. Fix: change EN (and DE, if intended) greeting to "Salam"; confirm whether other languages should also literally start with "Salam". | live-app (frontend) |
| 2 | **Minor** | Backup **frequency text still visible in the Admin Panel**, although the Settings/Home backup card is correctly last-backup-only: doctor rows show `Last backup <dt> · <frequency>` (`App.tsx:3275`) and doctor detail shows the same (`:3374`); `updateSettings` still accepts `backupFrequency` (`:3496`). If the rule "no Daily frequency text" covers the Admin Panel too, remove the `· {frequency}` suffix there. If Admin-only frequency display is intentional, no change needed — confirm. | live-app (frontend) |
| 3 | **— (blocker for the report, not the app)** | `getEmailOtpStatus` live value **not verified by this tester** — no artifact-invoke tool in this subagent. Code path is correct (returns `configured = Brevo key present`), and a prior sandbox check reported `emailOtpEnabled: true`, but the live value still needs one `artifact.invoke getemailotpstatus` call by the parent/main agent. | parent (one invoke call) |

No blockers in the app itself. No payment/appointment remnants, no upload-limit text, no "Hello", no Upload button, no Restore/Delete backup buttons in the user-facing backup UI.

## 6. Exact steps for Zack to check on his phone (device checks)

Do these in the live app on his phone; each takes under a minute. Hard-reload first if anything looks stale.

1. **OTP focus** — Log out, log in with phone + PIN, tap through to the code step. The cursor/keyboard must already be in the OTP boxes with no extra tap. Repeat on Sign Up (new doctor flow) and Forgot PIN. Expected: keyboard opens straight on the 6 boxes on every OTP screen.
2. **1-hour session + PIN-only** — Log in, use the app, close it, reopen after more than 1 hour (or use Lock). Expected: a "Rehab Easy is locked" screen asking for PIN only — no phone field, no OTP/code step. Enter PIN → straight back in. (Full login is only needed after 30 days.)
3. **Gender error position** — Add New Patient → leave Gender on "Select gender" (fill the other fields) → submit. Expected: one red error line directly under the Age/Gender row, left-aligned, with clear space from the card's right edge — not stuck to the border.
4. **Photo avatar** — Open a patient (or doctor profile) → tap the round photo. Expected: only the round avatar with a small camera icon; tapping opens camera/gallery choice. No "Picture Only"/"Photo Only" text, no Upload button.
5. **Backup card** — Settings → Cloud Backup. Expected: only "Backup Now" button + one "Last Backup: <date/time>" line. No Restore/Delete buttons, no Daily/Weekly/Monthly frequency text. (Admin Panel doctor rows still show "· daily" — see Issue #2 — tell us if that should also go.)
6. **Greeting** — Home screen (English). Expected per spec: "Salam, <name>". Currently the build shows **"Salaam, <name>"** — confirm whether "Salaam" is acceptable or must be changed to "Salam".
7. **Payments/appointments gone** — Doctor Home and patient record: no Payments section, no Appointments section, no payment totals anywhere.
8. **Upload limits gone** — Add several photos and a video to a record section/week. Expected: no "5 photos / 3 videos / 5 MB / 15 MB" message appears at any point.

## 7. Files / evidence pointers (live artifact, read-only)

- `~/workspace/ts-spaces/rehab-easy/client/src/App.tsx` (182 KB, edited 2026-12-07 17:35 UTC)
- `~/workspace/ts-spaces/rehab-easy/client/src/i18n.ts` (greeting `Salaam` :58)
- `~/workspace/ts-spaces/rehab-easy/server/src/actions.ts` (48 actions; `unlockWithPin` :1228; `PIN_WINDOW_MS` :276)
- `~/workspace/ts-spaces/rehab-easy/client/dist/assets/index-2e5fpqf6.js` (live built bundle, 17:36 UTC)
- `~/workspace/space-versions/rehab-easy/live` → `v23` (17:37 UTC)
- `~/workspace/ts-spaces/rehab-easy/.space-build/manifest.json` (`built_at` 2026-12-07T17:36:14Z)
- Live DB read-only query result: `admin|active|1`, `doctor|active|1` (adminExists = true)
