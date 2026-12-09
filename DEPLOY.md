# Rehab Easy on Cloudflare — Deploy Runbook

**Backend + frontend together, one deploy. Do the steps in order.
Nothing here buys anything or needs a card.
The live existing app keeps running until the Cloudflare version is proven —
do not switch anyone over before step 7 passes.**

> **Deploy only when BOTH are in place:** the Worker in `src/index.js`
> (including the `unlockwithpin` action — payments/appointments removed)
> **and** the frontend in `public/` (`index.html`, `app.js`, `styles.css`,
> `auth/`, `doctor/`, `admin/`, `patient/`, `settings/`, `i18n/`).
> `wrangler deploy` fails if the `public/` folder is missing, because
> `wrangler.toml` serves it as `[assets]`.
> The live existing app (slug `rehab-easy`) is never touched by any step here.

## 0. What you need on your computer

- Node.js 18 or newer (`node --version`) — verified working here:
  Node v24.22.1, npm 10.9.4, Wrangler 4.171.1 (via `npx wrangler`)
- A terminal (Command Prompt / PowerShell on Windows, Terminal on Mac/Linux)
- The files in this folder (`~/workspace/rehab-easy-cloudflare/`)
- The Brevo API key **"Rehab Easy OTP"** — open it in the Brevo
  dashboard (Settings → API Keys) when step 4 asks for it. Never paste
  it in chat, email, or any file.
- Your Cloudflare account: **rehabeasyapp@gmail.com**
  (account ID `2d3d814cc0cf09430793f6a03ace8b3c`)

## 1. Install the tools (once, ~1–2 min)

```bash
cd rehab-easy-cloudflare
npm install
```

This installs Wrangler (devDependency in `package.json`).

## 2. Cloudflare login — ZACK, this is BLOCKER 1 (~2 min)

Wrangler needs permission to deploy to your account. Pick one way:

**Way A (easiest): log in with the browser**

```bash
npx wrangler login
```

A browser window opens — sign in as **rehabeasyapp@gmail.com** and
click Allow. Done; no token to copy.

**Way B (token, for a computer without a browser):**

1. Cloudflare dashboard → top-right avatar → **My Profile** → **API Tokens**
2. **Create Token** → use the **"Edit Cloudflare Workers"** template
3. It must include: Account — **Workers Scripts: Edit**, **D1: Edit**,
   **Account Settings: Read** (the template includes these)
4. **Continue to summary → Create Token**, copy the token once, then:

```bash
# Windows PowerShell:
$env:CLOUDFLARE_API_TOKEN = "paste-the-token-here"
# Mac/Linux:
export CLOUDFLARE_API_TOKEN="paste-the-token-here"
```

Keep the token private. If it ever leaks, revoke it in the same
API Tokens page and make a new one.

**Nothing after this step can run without step 2.** No login/token =
no migration, no secret, no deploy.

## 3. Apply the database schema (once, ~1 min)

```bash
npx wrangler d1 execute rehab-easy --remote --file=migrations/0001_init.sql
```

> Migration fix applied 2026-12-07 (see `scripts/migration-fix-note.md`):
> the `PRAGMA journal_mode = WAL;` line was removed from
> `migrations/0001_init.sql` — D1 rejects it (`SQLITE_AUTH`). The file now
> applies cleanly and creates 13 tables. Do not re-add any PRAGMA line.

Check it worked:

```bash
npx wrangler d1 info rehab-easy
# Expect: database "rehab-easy", and 13 tables exist.
# (Not 15 — the 2 missing are the removed appointments/payments tables.)
# (Or in the dashboard: Storage & databases → D1 → rehab-easy → Tables.)
```

If you ever change the schema later, add a new file
`migrations/0002_....sql` and run the same command with that file —
never edit `0001_init.sql` after it has been applied.

## 4. Set the Brevo secret — ZACK, this is BLOCKER 2 (~2 min)

```bash
npx wrangler secret put BREVO_API_KEY
```

When it asks, **paste the "Rehab Easy OTP" key from the Brevo
dashboard** (Settings → API Keys → the key starting `xkeysib-`).
The key is stored encrypted by Cloudflare and never appears in any
file, log, or chat message.

Check it without revealing it:

```bash
npx wrangler secret list
# Expect: BREVO_API_KEY listed (value never shown).
```

Without this secret, OTP emails do not send and the app falls back to
the on-screen Test Only code — real-phone testing (step 7) cannot pass.

## 5. Deploy — backend + frontend together (~1–2 min)

```bash
npx wrangler deploy
```

Wrangler prints a URL like:

```
https://rehab-easy.<your-subdomain>.workers.dev
```

That one URL serves **both** the app and the API:

- `https://rehab-easy.<your-subdomain>.workers.dev/` → the frontend
  (static files from `public/`, SPA fallback to `index.html`)
- `https://rehab-easy.<your-subdomain>.workers.dev/api/*` → the Worker
  (`run_worker_first = ["/api/*"]` in `wrangler.toml`)
- The daily auto-backup cron (`19 22 * * *` = 03:19 PKT) is attached
  to the same Worker and starts working on the first deploy.

## 6. Health check (~30 seconds)

```bash
curl https://rehab-easy.<your-subdomain>.workers.dev/api/health
# Expect: {"ok":true,"emailOtpEnabled":true,"time":"..."}
```

`emailOtpEnabled: true` proves the Brevo secret is live. If it says
`false`, repeat step 4 — the secret is missing or misnamed.
(Also open the base URL in a browser — the Rehab Easy login screen
should load. `GET /` now serves the frontend, not the old API status.)

## 7. Prove it end-to-end on a REAL PHONE (before anyone moves over)

Run the smoke tests first (edit `API_BASE` at the top of the script):

```bash
bash scripts/smoke-test.sh
```

Then, on a **real phone**, against the deployed URL, in this order:

1. **Admin signup** — first Admin is active immediately → log in with
   Phone + PIN + OTP sent **by email only** (no Test Only box).
2. **Doctor signup** — doctor signs up (Name → Phone → Email → OTP →
   PIN), starts **Pending** → Admin approves in Admin Panel →
   doctor logs in with Phone + PIN + OTP.
3. **Patient signup** — doctor adds the patient first, then the
   patient signs up; **name + phone must match** what the doctor
   entered → patient logs in and sees **only their own record**.
4. **Record** — doctor fills Documentation, History, Assessment Plan
   (text).
5. **Week** — doctor adds a Treatment Week (start date, exercises,
   outcomes, goals); patient sees current/upcoming weeks only.
6. **Photo** — doctor adds a photo to a section/week (no count or
   size limits — limits were removed 2026-12-07); it displays in
   the record.
7. **Backup Now** — doctor runs Backup Now in Settings; it succeeds.
8. **Last-backup display** — Settings shows the last backup date/time
   from step 7.
9. **Next morning** — check the D1 dashboard / backups list: a daily
   auto-backup (03:19 PKT) should have appeared.

Only when all of that passes do you tell any doctor to use the
Cloudflare version — and the existing app stays live as the fallback
until then.

## If something goes wrong

| Symptom | Fix |
|---|---|
| `emailOtpEnabled: false` | Step 4 again — secret missing/misnamed. |
| `Database is not connected` | `wrangler.toml` D1 binding / database_id mismatch — check `npx wrangler d1 list`. |
| OTP email never arrives | Check Brevo dashboard → Transactional → Logs; free plan = 300/day; check spam. |
| `D1_ERROR: no such table` | Step 3 was not run (or ran on `--local` only) — run it with `--remote`. |
| Daily row limit errors | D1 Metrics in the dashboard; limits reset 00:00 UTC. At 15–20 doctors this should never happen. |
| `wrangler login` fails | Use Way B (API token) in step 2. |
| Deploy fails: assets directory missing | `public/` is not built yet — deploy only after the frontend lands in `public/`. |
| Frontend loads but API calls fail | Check `wrangler.toml` `[assets] run_worker_first = ["/api/*"]` is present and redeploy. |
| `wrangler deploy` fails: not logged in | Step 2 was not done (Blocker 1). |

## Rollback

The live existing app is untouched by all of this. If the Cloudflare
version ever misbehaves, just keep using the existing app — nothing was
switched off. To remove the Cloudflare copy entirely:
`npx wrangler delete` (Worker + assets) and delete the D1 database in
the dashboard — only after confirming no live data depends on it.

## After the Cloudflare version is proven

- **Data:** follow `scripts/export-plan.md` to move the live data.
- **Cron:** verify the daily trigger in Workers → rehab-easy →
  Triggers after the first deploy.
