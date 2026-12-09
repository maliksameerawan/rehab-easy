# Rehab Easy

Free digital patient-records system for physiotherapy clinics and doctors.

Live: https://rehab-easy.rehabeasyapp.workers.dev

## What it does

- Three roles: **Admin**, **Doctor**, **Patient**.
- Doctor signup (name, phone, email, OTP, PIN) — pending until an Admin
  approves. Login is phone + PIN, then OTP.
- Patient records with documentation, history, assessment plan and
  treatment weeks. Patients join only when a doctor has added them
  (name and phone both match).
- Treatment sessions only — no appointments and no payments.
- Sessions last 1 hour from last activity; after expiry, PIN-only
  re-entry (no OTP again).
- Daily automatic cloud backup at 03:19 PKT.

## Tech

Cloudflare Workers + D1 (free tier), static frontend in `public/`.

- `src/index.js` — Worker API (49 actions).
- `migrations/0001_init.sql` — D1 schema (13 tables).
- `public/` — frontend (index, auth, admin, doctor, patient, settings).
- `wrangler.toml` — Worker config, D1 binding, daily backup cron.

## Deploy

```bash
npx wrangler deploy
```

Secrets are set with `npx wrangler secret put BREVO_API_KEY` (and the
optional S3 secrets) — never put a secret in any file in this repo.
