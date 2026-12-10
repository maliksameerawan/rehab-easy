# Patient + Isolation QA — Rehab Easy (Cloudflare pack)

**Team 5, agent 5B — patient + isolation QA**
**Date/time:** 2026-12-07, run finished ~22:45 PKT (17:45 UTC)
**Result: 24 passed, 0 failed out of 24 tests (clean re-run)**
**Status: LOCAL TESTING ONLY — nothing deployed, nothing live.**

## What was tested

The rules in `DESIGN.md` §5 and `src/index.js` (header rules):

- Patient joins ONLY if a doctor already added them, and name AND phone BOTH match
  (mismatch → `"Please ask your doctor to add you first."`).
- Per-doctor isolation — a doctor sees ONLY own patients/records/weeks/media.
- Patient sees ONLY own record, only current/upcoming weeks (past weeks hidden,
  undated week = `"not_added"`, never `"upcoming"`), and the doctor's NAME only
  (no doctor photo / qualification / contact).
- Record order: Documentation / History / Assessment Plan / Weeks 1–3+.
- Payments / appointments REMOVED — no such actions exist.

## How it was tested (harness)

- Local Worker only: `npx wrangler dev --local --port 8791 --persist-to /tmp/patient-qa-state`
  (own isolated D1 file, separate from the shared project `.wrangler/state` other
  agents are using; ports 8787/8788/8899 were already taken by other agents' servers).
- Harness: `/tmp/patient-qa-harness.mjs` (Node, `fetch` against `http://127.0.0.1:8791`).
  No real credentials anywhere: all phones (`+92333…` / `0333…`), PINs, emails
  (`qa-*@example.com`) and OTP codes are obviously fake test-only values. OTP
  values are redacted from every log and from this report.
- Baseline: `src/index.js` md5 `04e6e7ca4f8139d514f76312814d6d4e`, unchanged before,
  during and after the run — no mid-edit interference, no re-run needed for that reason.
- `emailOtpEnabled: false` locally (no Brevo key in the local env), so OTPs came
  back as `testCode` in the response, exactly as the pack's documented fallback.
- Fixture built by the harness: 1 admin (first admin, active immediately),
  Doctor A (`Dr Ayesha Test`) and Doctor B (`Dr Bilal Test`), both admin-approved;
  Doctor A added Patient 1 (`Test Patient One`, `03330000201`), Patient 2
  (`Test Patient Two`, `03330000202`) and Patient 3 (`Test Patient Three`,
  `03330000203`, doctor-added row only, no user account — used for the wrong-name
  test). Doctor A's profile was deliberately loaded with identifying details
  (qualification `DPT Test`, clinic `Test Clinic`, timings, bio, email, photo URL)
  so the patient-view leak test had something to catch. Patient 1 got 4 weeks:
  wk1 start 30 days ago (completed), wk2 start 2 days ago (current), wk3 start
  13 days ahead (upcoming), wk4 no start date (undated); all three sections filled.

## Environment notes (not pack failures)

1. `wrangler dev --local` did NOT auto-apply `migrations/0001_init.sql` — the
   fresh local D1 had 0 tables and every action 500'd (`"Something went wrong…"`)
   until the migration was applied directly to the isolated local SQLite file
   (same technique another agent used on the shared state). After that, 14 tables
   existed and the API worked. This is a local-dev setup quirk, not a pack bug —
   but the deploy path should be verified to run the migration (see `DEPLOY.md`).
2. First harness run went 23/24: T02 "failed" only because the test itself was
   ordered wrong — Patient 1 had already signed up in T01, so the existing-account
   check answered before the name-match check. Fixed by testing the wrong name
   against Patient 3's phone (doctor-added, no account yet) and re-ran clean: 24/24.
3. `DESIGN.md` §3 and `buildSnapshot` in `src/index.js` are consistent with the
   removal: snapshots contain patients/sections/weeks/media/sessions only, no
   appointments/payments; the migration creates no `appointments`/`payments` tables.

## Results

| Test | Expected | Observed | Result |
|---|---|---|---|
| T01 patient signup matching name+phone succeeds | `requestsignupcode` ok:true; `completesignup` ok:true, status active | `requestsignupcode` ok:true, `emailed:false`, `testCode` present (redacted); `completesignup` ok:true, status `active`, message "Your account is ready. You can log in now." | PASS |
| T02 patient signup wrong name rejected with specific error | ok:false, error `"Please ask your doctor to add you first."`, errorCode `patient_not_added` | ok:false, error `"Please ask your doctor to add you first."`, errorCode `patient_not_added`, hint `"Ask your doctor to add you first."` (P3 phone, wrong name) | PASS |
| T03 patient signup wrong phone rejected with specific error | ok:false, error `"Please ask your doctor to add you first."`, errorCode `patient_not_added` | ok:false, error `"Please ask your doctor to add you first."`, errorCode `patient_not_added`, hint `"Ask your doctor to add you first."` (right name, unregistered phone `03330000299`) | PASS |
| T04 patient signup never added by any doctor rejected | ok:false, error `"Please ask your doctor to add you first."` | ok:false, error `"Please ask your doctor to add you first."`, errorCode `patient_not_added` (name `Nobody Here`, phone `03330000298`) | PASS |
| T05 `completesignup` re-checks match (renamed after code issued) | ok:false, error `"Please ask your doctor to add you first."` | Code issued for Patient 2, doctor renamed Patient 2, then `completesignup` ok:false, error `"Please ask your doctor to add you first."`, errorCode `patient_not_added` | PASS |
| T06 patient signup name match is case-insensitive | `requestsignupcode` ok:true; `completesignup` ok:true, status active | Name sent as `test patient two` (lowercase) against `Test Patient Two`: both ok:true, status `active` | PASS |
| T07 doctor B `listpatients` hides doctor A patients | ok:true, patients=[] (no P1, no P2) | ok:true, count 0, ids [] | PASS |
| T08 doctor B `getpatientrecord` (A patient) denied | ok:false, 404 `"Patient not found."` | status 404, ok:false, error `"Patient not found."` | PASS |
| T09 doctor B `updatepatient` (A patient) denied | ok:false, 404 `"Patient not found."` | status 404, ok:false, error `"Patient not found."` | PASS |
| T10 doctor B `addweek` (A patient) denied | ok:false, 404 `"Patient not found."` | status 404, ok:false, error `"Patient not found."` | PASS |
| T11 doctor B `savesection` / `deletemedia` / `listpatientextras` (A patient) all denied | all ok:false, 404 | `savesection` 404 `"Patient not found."`; `deletemedia` 404 `"Media not found."` (see note below); `listpatientextras` 404 `"Patient not found."` | PASS |
| T12 doctor A `listpatients` shows own patients (control) | ok:true, patients contain P1 and P2 | ok:true, count 3 (P1, P2, P3), ids contain P1 and P2 | PASS |
| T13 doctor A `getpatientrecord` shows all 4 weeks incl completed (control) | view `doctor`, weeks `[1:completed, 2:current, 3:upcoming, 4:not_added]` | view `doctor`, weeks `[1:completed, 2:current, 3:upcoming, 4:not_added]` | PASS |
| T14 patient `getmyrecord`: own record, past week hidden, undated week `not_added` | view `patient`, patient.id=P1, sections `[documentation,history,assessment]`, weeks `[2:current, 3:upcoming, 4:not_added]` (week 1 hidden) | view `patient`, patientId=P1, sections `[documentation,history,assessment]`, weeks `[2:current, 3:upcoming, 4:not_added]` | PASS |
| T15 patient view shows doctor NAME only, no photo/qualification/contact | doctorName `"Dr Ayesha Test"` present; no `DPT Test` / `Test Clinic` / doctor email / photo / bio anywhere in response | doctorName `"Dr Ayesha Test"`; leak scan over the full JSON found none of `DPT Test`, `Test Clinic`, `9-5 Test`, doctor email, photo URL, bio; top-level keys `[ok, view, patient, doctorName, sections, weeks, sectionMedia]` | PASS |
| T16 patient `getpatientrecord` (other patient) denied | ok:false, 403 `"You can only view your own record."` | status 403, ok:false, error `"You can only view your own record."` (Patient 1 asking for Patient 2) | PASS |
| T17 patient `getpatientrecord` (own id) = filtered patient view | view `patient`, weeks `[2:current, 3:upcoming, 4:not_added]` | view `patient`, weeks `[2:current, 3:upcoming, 4:not_added]` | PASS |
| T18 patient `listpatients` denied | ok:false, 403 `"Only doctors can list patients."` | status 403, ok:false, error `"Only doctors can list patients."` | PASS |
| T19 patient 2 `getmyrecord` shows only own record | view `patient`, patient.id=P2, no P1 name/phone/section text | patientId=P2, contains P1 name `false`, contains P1 section text `false` | PASS |
| T20 payment actions do not exist (add/list/delete/update) | all 404 `"Unknown action: <name>."` | `addpayment` / `listpayments` / `deletepayment` / `updatepayment` — all 404 `"Unknown action: <name>."` | PASS |
| T21 appointment actions do not exist (add/list/delete/update/cancel) | all 404 `"Unknown action: <name>."` | `addappointment` / `listappointments` / `deleteappointment` / `updateappointment` / `cancelappointment` — all 404 `"Unknown action: <name>."` | PASS |
| T22 record order: Documentation/History/Assessment, then weeks ascending | sections `[documentation,history,assessment]`, weeks `[1,2,3,4]` | sections `[documentation,history,assessment]`, weeks `[1,2,3,4]` | PASS |
| T23 doctor B `deletepatient` (A patient) denied before OTP | ok:false, 404 `"Patient not found."` | status 404, ok:false, error `"Patient not found."` (denied before any OTP check) | PASS |
| T24 unknown action returns 404 Unknown action | 404 `"Unknown action: doesnotexist123."` | status 404, error `"Unknown action: doesnotexist123."` | PASS |

**Totals: 24 passed, 0 failed.**

## Notes / minor observations (not failures)

- **T11 wording difference:** `deletemedia` by a non-owning doctor returns
  `"Media not found."` while the other cross-doctor calls return
  `"Patient not found."` — both are 404 denials and leak nothing, so this passes;
  the wording differs only because `deletemedia` looks the media row up first and
  then re-checks ownership. Worth unifying only if the team wants one message.
- **T02 first-run artifact:** the first run's T02 "failure" was a harness ordering
  bug (patient already registered), not a pack bug — see environment note 2.
  The clean re-run (fresh wiped DB) is 24/24 and is the result that counts.
- **Not covered by this QA slice:** OTP expiry/lockout timing, admin views
  (`adminlistpatients` / `admindoctorrecords` — admin intentionally sees records),
  backup/restore, session expiry / `unlockwithpin`, and the frontend. Those belong
  to other QA slices.
- **Not verified:** anything deployed/remote. The remote D1 is still empty per
  the migration header comment, and this run never touched it.

## Files

- This report: `~/workspace/rehab-easy-cloudflare/scripts/qa/patient-isolation.md`
- Harness (throwaway, test-only fake data): `/tmp/patient-qa-harness.mjs`
- Full clean-run log: `/tmp/patient-qa-run2.log`
- Isolated local D1 state: `/tmp/patient-qa-state` (test server on port 8791,
  left running at time of writing; kill with `pkill -f 'wrangler dev --local --port 8791'` if it needs stopping)
- Baseline copy of the tested source: `/tmp/patient-qa-index-baseline.js`
  (md5 `04e6e7ca4f8139d514f76312814d6d4e`, identical to the live pack file at end of run)
