# Rehab Easy — Android app (standalone, no server)

Standalone Android APK for Rehab Easy, the free digital patient-records
system for physiotherapy clinics. **No Play Store listing, no paid account,
no server needed** — install the APK file directly on the phone.

- Package: `com.rehabeasy.app`
- Version: 1.0 (versionCode 1)
- Min SDK 24 (Android 7.0+) · Target/compile SDK 34
- Icon: Rehab Easy's own logo (`icon.webp` from the web app), all densities
- APK: `app/build/outputs/apk/debug/app-debug.apk` (~250 KB)

## Install (sideload)

1. Copy `app/build/outputs/apk/debug/app-debug.apk` to the Android phone.
2. On the phone, allow "Install unknown apps" for the file manager / browser
   used to open it, then tap the APK to install.
3. Open **Rehab Easy**. First-time setup: create the Admin account, then
   doctors sign up (Pending until the Admin approves them).

## How it works

The Rehab Easy web app is a fullstack app (`rehab-easy`) whose
server has **no public URL**, so a plain WebView wrapper (the RoadxSolutions
pattern) cannot reach it. This APK therefore ships the app itself:

- `app/src/main/assets/www/` — the web app's own built client
  (`client/dist` from `~/workspace/ts-spaces/rehab-easy`, copied verbatim,
  plus a `"use strict"` prologue so it runs as a classic script) with the
  same screens, splash, 16 languages and themes.
- `app/src/main/assets/www/rehab-local.js` — a local re-implementation of
  the artifact's `./actions` backend (same action names, request fields,
  response shapes and error messages as `server/src/actions.ts`). It
  intercepts the client's `fetch("./actions")` calls and answers them from
  on-device storage (localStorage). Includes the 22 Nov 2026 audit's
  security model: salted + SHA-256-hashed PINs and codes, server-style
  sessions, strict per-doctor isolation, login activity log, 3 wrong
  tries = 15-minute lock, OTP valid 2 minutes, single use.
- `MainActivity.java` — full-screen WebView loading the local app, with a
  file chooser (camera / gallery) for patient photos and record media.

Everything in the spec works: Admin approval flow, OTP login (code shown in
the on-screen test box, as in the web test build), patient records in the
fixed order (Documentation, History, Assessment Plan, Treatment Plan weeks),
appointments / sessions / payments, Backup Now + auto-backup (last 10 kept,
restore needs typing `RESTORE`), Admin Panel with login log.

## Honest limits of the on-device build

- **Data lives on this phone only.** There is no server to sync to, so the
  same account on another device does NOT show the same records, and data
  from the web version does not carry over. Use Backup (Settings) to
  keep snapshots on the device.
- **Photos are shrunk to max 1600 px** before storing, so they fit in
  on-device storage.
- **Videos must be small** (a few MB). A long phone video is too big for
  on-device storage and is refused with a message.
- Real SMS/email code delivery is not live (same as the web test build):
  codes appear in the on-screen test box.

## Verification done on 2026-12-07

- `rehab-local.js` logic: 40/40 Node smoke tests pass — admin setup,
  doctor Pending → approve → login, patient signup gate (stranger refused),
  record sections + weeks + photo, appointments/sessions/payments totals,
  backup → delete → restore, patient limited view, per-doctor isolation,
  3-wrong-PIN lockout, admin login log.
- Render test (jsdom, exact APK assets): welcome screen, login/signup,
  first-time Admin setup and language picker all render, no app JS errors.
  (One jsdom-only failure: Google Fonts could not be fetched in the sandbox;
  on a phone the font loads or falls back — it does not affect the app.)
- APK verified: `aapt2 dump badging` shows `com.rehabeasy.app` v1.0,
  `apksigner verify` passes (v2 + v3 schemes).
- No emulator was available on this VM, so no on-device install test was
  run — please confirm on your own phone.

## Rebuild

```bash
./build-apk.sh
```

The Android SDK is reused from `~/workspace/roadxsolution-android/sdk`
(read-only). JDK 17 lives in `jdk-17.0.21.1+2/` (downloaded free from
Adoptium; Gradle's daemon handshake fails in this sandbox, so the script
builds with `aapt2` / `javac` / `d8` / `zipalign` / `apksigner` directly —
the same steps a debug Gradle build performs). A debug keystore
(`debug.keystore`, standard `androiddebugkey`) is generated on first build.
