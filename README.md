# Rehab Easy

Free digital patient-records system for physiotherapy clinics and doctors.

Live: https://rehab-easy.rehabeasyapp.workers.dev

## What it does

- 3 roles: Admin, Doctor, Patient
- Doctor signup (Name, Phone, Email, OTP, PIN) — Pending until the Admin approves
- Patient records in a fixed order: Documentation, History, Assessment Plan, Treatment Plan weeks
- Treatment sessions with 1-hour sliding expiry and PIN-only re-entry
- OTP login (6 digits, 2 minutes, single-use); 3 wrong tries = 15-minute lock
- Per-doctor isolation: a doctor only sees their own patients; a patient only sees their own record
- Cloud backup with daily auto-backup at 03:19 PKT, last 10 kept, restore needs `RESTORE` + SHA-256 check
- No appointments and no payments — treatment sessions only
- No media count or file-size limits

## Layout

- Repo root — the live app: Cloudflare Worker API (`src/`), D1 schema (`migrations/`), static frontend (`public/`), deploy docs and `wrangler.toml`. Deploy with `wrangler deploy`. Secrets (Brevo key) are set with `wrangler secret put` and never live in any file here.
- `app/` — the original fullstack app source (React client + server actions + Drizzle migrations).
- `android/` — standalone Android wrapper (WebView + on-device storage). Build with `./build-apk.sh`.
- `daily-log/` — a short entry for each day of work on this project.

## Deploy (Cloudflare)

```bash
npx wrangler d1 execute rehab-easy --remote --file=migrations/0001_init.sql
npx wrangler secret put BREVO_API_KEY
npx wrangler deploy
```

See `DEPLOY.md` for the full steps.
