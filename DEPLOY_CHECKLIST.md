# Rehab Easy — Deploy Checklist

**Status: READY TO PREPARE, NOT DEPLOYED. Deploy is blocked on Zack
(see Blockers below). Nothing has been deployed, no secret has been set,
no login has been done from here.**

Full runbook: `DEPLOY.md`. Versions verified in this environment:
Node v24.22.1, npm 10.9.4, Wrangler 4.171.1.

## READY ✅

- [x] `wrangler.toml` — `[assets]` added: `directory = "./public"`,
      `binding = "ASSETS"`, `not_found_handling = "single-page-application"`,
      `run_worker_first = ["/api/*"]`. D1 binding, cron
      (`19 22 * * *` = 03:19 PKT), name, compatibility settings unchanged.
- [x] `wrangler.toml` parses (Python `tomllib`) and `wrangler deploy
      --dry-run` passes (Wrangler 4.171.1): reads the assets directory,
      binds `env.DB` (D1 rehab-easy) + `env.ASSETS`. **No deploy happened.**
- [x] `src/index.js` loads — `node --check` passes (syntax only; the
      file itself was not edited).
- [x] `package.json` exists — name `rehab-easy-cloudflare`,
      Wrangler `^4.0.0` as devDependency, `deploy` / `db:migrate` /
      `dev` scripts present. No change needed.
- [x] `migrations/0001_init.sql` present (13 tables — verified by grep;
      not 15; the 2 missing are the removed appointments/payments tables).
      `PRAGMA journal_mode = WAL;` removed — see `scripts/migration-fix-note.md`.
- [x] `DEPLOY.md` rewritten as the single runbook for backend +
      frontend together (one URL serves both).
- [x] D1 database `rehab-easy` already exists in Cloudflare
      (ID `05eab77d-a805-4d33-adad-84d4a36c43be`, account
      `rehabeasyapp@gmail.com`) — created 2026-12-07, empty.
- [x] Brevo "Rehab Easy OTP" key exists in the Brevo dashboard
      (expiry 7 Dec 2027) — it only needs to be pasted as a Worker
      secret (Blocker 2); the key itself is never in any file.
- [x] Live existing app untouched — stays the fallback if anything goes wrong.

## BLOCKED / NOT YET READY ⛔

- [ ] **BLOCKER 1 — Zack's Cloudflare login/token.** No login exists in
      this environment and no deploy, migration, or secret can run
      without it. Zack must run ONE of:
      - `npx wrangler login` (sign in as **rehabeasyapp@gmail.com**), or
      - Create an API token from the **"Edit Cloudflare Workers"**
        template and set `CLOUDFLARE_API_TOKEN`.
      (~2 min)
- [ ] **BLOCKER 2 — Zack pastes the Brevo Worker secret.** Only Zack
      has the key. He must run:
      - `npx wrangler secret put BREVO_API_KEY` and paste the
        **"Rehab Easy OTP"** key from the Brevo dashboard
        (Settings → API Keys). Never in chat or any file.
      (~2 min)
- [x] **Frontend landed in `public/`.** All 9 files present
      (`index.html`, `styles.css`, `i18n.js`, `app.js`, `auth.js`,
      `doctor.js`, `admin.js`, `patient.js`, `settings.js`).
      Frontend QA (`scripts/qa/frontend.md`, 22:44 PKT): 48 PASS / 0 FAIL.
      Static checks only — a live browser/device check is still pending.
- [x] **Worker verified (F4, 2026-12-07 ~22:50 PKT).** `src/index.js`
      contains `unlockwithpin` and implements **49 actions** (counted);
      grep finds **zero** appointments/payments occurrences, and
      patient-isolation QA (T20/T21) confirms those actions return
      `Unknown action`. The earlier "actions still present" note is stale.
- [x] `npm install` has been run in this environment (`node_modules/`
      present, Wrangler 4.171.1). On Zack's machine it still runs as
      DEPLOY.md step 1 if needed. (~1–2 min)

## DEPLOY STEPS + ESTIMATED TIME (once blockers clear)

| Step | Command / action | Est. time |
|---|---|---|
| 1 | `npm install` | 1–2 min |
| 2 | `npx wrangler login` (Blocker 1) | 2 min |
| 3 | `npx wrangler d1 execute rehab-easy --remote --file=migrations/0001_init.sql` (13 tables; PRAGMA line already removed) | ~1 min |
| 4 | `npx wrangler secret put BREVO_API_KEY` (Blocker 2) | 2 min |
| 5 | `npx wrangler deploy` | 1–2 min |
| 6 | `curl <url>/api/health` → expect `emailOtpEnabled: true` | 30 sec |
| 7 | Smoke test + real-phone end-to-end (Admin → doctor → approval → login → patient both-match signup → record → week → photo → Backup Now → last-backup display) | 30–60 min |
| 8 | Next-morning check: daily auto-backup (03:19 PKT) appears | next day |
| **Total hands-on deploy time (steps 1–6)** | | **~10 min** |

## UNVERIFIED

- The real deploy, the migration, the secret, and the health check
  have NOT been run — they all need Zack's login (Blocker 1).
- No end-to-end test has been run against a deployed URL.
- The frontend files still arriving in `public/` have not been
  checked against the API contract (DESIGN.md §5) here.
- `wrangler deploy --dry-run` validates config + assets only; it does
  not prove the Worker runs correctly against live D1.
