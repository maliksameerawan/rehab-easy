# Rehab Easy — Local Dev Runbook (Team 3C dry-run)

> **Scope:** run the Cloudflare Worker + D1 backend on your own machine only.
> Nothing in this file deploys anything. NEVER run `wrangler deploy`,
> `wrangler login`, or any `--remote` command from these steps.
> NEVER put any API key, password, PIN, OTP or token in a file or in chat.
> The live existing app (slug `rehab-easy`) is out of scope — do not touch it.

Pack: `~/workspace/rehab-easy-cloudflare/` — Worker `src/index.js` (1,264 lines),
`wrangler.toml`, migration `migrations/0001_init.sql` (13 tables), frontend in `public/`
(built in parallel by other agents; do not edit `wrangler.toml`, `DEPLOY.md`,
`smoke-test.sh` — other agents own them).

## 1. Environment — verified 2026-12-07 ~22:40 PKT (dry-run by agent 3C)

| Tool | Version found |
| --- | --- |
| `node --version` | **v24.22.1** |
| `npm --version` | **10.9.4** |
| `npx wrangler --version` / local `./node_modules/.bin/wrangler --version` | **4.171.1** |
| `node --check src/index.js` | **SYNTAX OK** |
| `wrangler.toml` parse (python `tomllib`) | **OK** — name `rehab-easy`, main `src/index.js`, compatibility date `2026-12-07`, `nodejs_compat`, D1 binding `DB` → database `rehab-easy` (`05eab77d-a805-4d33-adad-84d4a36c43be`), cron `19 22 * * *` (= 03:19 PKT), assets `./public` with `run_worker_first = ["/api/*"]` |

`package.json` exists (wrangler `^4.0.0` devDependency, `private: true`).
`node_modules/` did **not** exist at the start of the dry-run; `npm install` was run
inside the pack dir (authorised: `package.json` exists) and installed **80 packages**
in ~14 s. No `package.json` was created — if it is ever missing, that is a gap:
stop at the version check and hand it to the agent that owns it.

## 2. Start the local server

```bash
cd ~/workspace/rehab-easy-cloudflare
./node_modules/.bin/wrangler dev --local --port 8787
# (or: npx wrangler dev --local --port 8787)
```

**Healthy startup output** (exact, observed 2026-12-07):

```
 ⛅️ wrangler 4.171.1
────────────────────
Your Worker has access to the following bindings:
Binding                               Resource                  Mode
env.DB (rehab-easy)                   D1 Database               local
env.ASSETS                            Assets                    local
env.APP_NAME ("Rehab Easy")           Environment Variable      local
env.PUBLIC_ORIGIN ("")                Environment Variable      local
env.S3_BUCKET ("")                    Environment Variable      local
env.S3_REGION ("")                    Environment Variable      local

⎔ Starting local server...
▲ [WARNING] Scheduled Workers are not automatically triggered during local development.
  To manually trigger a scheduled event, run:
    curl "http://localhost:8787/cdn-cgi/local/scheduled"
⎔ Local server updated and ready
[wrangler:info] Ready on http://localhost:8787
```

Notes:
- A `Proxy environment variables detected` warning is normal in this VM; ignore it.
- `wrangler dev` reloads on file change; you will see extra
  `⎔ Reloading local server... / Local server updated and ready` lines. Normal.
- Use a **different port per agent** if several agents run at once
  (other agents were seen on 8788, 8899, 8791 during the dry-run).
  Do **not** kill another agent's server.

## 3. Health checks — expected responses (observed)

```bash
curl -s -i http://127.0.0.1:8787/
curl -s http://127.0.0.1:8787/api/health
```

- `GET /` → **HTTP 200**, `Content-Type: text/html`, serves `public/index.html`
  (the static frontend; the Worker's own `/` JSON route is shadowed by the
  Assets binding because `run_worker_first` covers only `/api/*`).
- `GET /api/health` → **HTTP 200**, JSON:
  `{"ok":true,"emailOtpEnabled":false,"time":"2026-12-07T17:43:36.560Z"}`
  (`emailOtpEnabled:false` is expected locally — see §5.)
- `GET /cdn-cgi/local/scheduled` → **HTTP 200** (manually fires the cron
  handler; it runs `runautobackups` against the local DB. Cron does **not**
  fire automatically in local dev.)

## 4. Local D1 database — migrate BEFORE testing API actions

The local D1 is a **separate SQLite file** under
`.wrangler/state/v3/d1/miniflare-D1DatabaseObject/` — it is **not** the remote
database (remote is still empty, 0 tables). Data written locally never reaches
the remote DB, and vice versa.

### 4a. FIXED: `PRAGMA journal_mode = WAL;` removed (was migration line 30)

~~Running the migration as shipped failed on local D1 with `SQLITE_AUTH` —
miniflare's local D1 rejects PRAGMA statements.~~ **Fixed 2026-12-07 by the
migration agent** (see `scripts/migration-fix-note.md`): the single PRAGMA
line was removed from `migrations/0001_init.sql`; grep now finds no PRAGMA /
VACUUM / ATTACH / DETACH in the file. Run the migration directly:

```bash
./node_modules/.bin/wrangler d1 execute rehab-easy --local --file=migrations/0001_init.sql
# → success: true (batch of results)
```

(The old `/tmp/0001_init_nopragma.sql` workaround copy is no longer needed —
use the shipped file.)

Verify the 13 tables exist:

```bash
sqlite3 .wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite ".tables"
# backup_chunks  backups  login_logs  media  meta  otps  patients
# record_sections  sessions  signup_requests  treatment_sessions
# treatment_weeks  users
```

### 4b. Lock contention — stop the dev server before migrating

`wrangler d1 execute --local` while `wrangler dev --local` is running against
the **same** local state fails with `database is locked: SQLITE_BUSY`, and the
running dev server then **crashes** with:

```
✘ [ERROR] *** Uncaught exception ***
workerd/util/sqlite.c++:926: failed: SQLite failed; dbErrorMessage(...) =
database is locked: SQLITE_BUSY (extended: SQLITE_BUSY_RECOVERY)
✘ [ERROR] The Workers runtime failed to start.
```

Rule: **stop `wrangler dev` → run `d1 execute --local` → restart `wrangler dev`.**
Never run `d1 execute --local` against a state dir another live dev server is
using. (A teammate running with `--persist-to /tmp/<own-dir>` uses a separate
state file and is unaffected — check `ps` before assuming a lock is yours.)

### 4c. API actions after migration (observed, server restarted)

Action names are **all lowercase** — the route regex is `/^\/api\/([a-z0-9]+)$/`,
so camelCase 404s (e.g. `POST /api/getEmailOtpStatus` → `404 {"ok":false,
"error":"Not found."}`). Use the lowercase name:

```bash
curl -s -X POST http://127.0.0.1:8787/api/getemailotpstatus \
  -H 'Content-Type: application/json' -d '{}'
# {"ok":true,"emailOtpEnabled":false}

curl -s -X POST http://127.0.0.1:8787/api/getbootstrap \
  -H 'Content-Type: application/json' -d '{}'
# {"ok":true,"adminExists":false}        ← fresh empty local DB, no Admin yet

curl -s -X POST http://127.0.0.1:8787/api/requestsignupcode \
  -H 'Content-Type: application/json' -d '{"name":"Test","phone":"+923001234567","email":"test@example.com"}'
# {"ok":false,"error":"Please choose Doctor or Patient."}   ← validation runs, DB reachable

curl -s -X POST http://127.0.0.1:8787/api/nope -H 'Content-Type: application/json' -d '{}'
# {"ok":false,"error":"Unknown action: nope."}
```

Before migration, DB-backed actions fail (no tables); `/api/health` and `GET /`
still answer 200 because they do not touch the DB.

## 5. Known gaps / what does NOT work locally

1. **Brevo email is off locally.** No `BREVO_API_KEY` secret exists in local dev
   (secrets are never in files; the real key is set on deploy with
   `wrangler secret put BREVO_API_KEY`). So `emailOtpEnabled` is `false` and
   OTP email sending is skipped — signup/forgot-PIN flows fall back to the
   **Test Only box** showing the code on screen, exactly as designed.
   To test real email locally you would need the key in a local `.dev.vars`
   (never commit it; ask the owner — this was **not** done in the dry-run).
2. **Local D1 ≠ remote D1.** Local state lives in `.wrangler/state/`; the
   remote `rehab-easy` database is still empty (0 tables) and the migration has
   never been applied to it. Nothing tested here proves the remote deploy.
3. ~~Migration as shipped cannot run locally~~ — **fixed** (§4a): the PRAGMA line is removed; the shipped file now applies locally. The remote apply (DEPLOY.md step 3) is still unrun — it needs Zack's login.
4. **Cron does not auto-fire locally** (§3). The 03:19 PKT daily backup only
   runs on the deployed Worker; locally you must hit
   `/cdn-cgi/local/scheduled` by hand.
5. **No real media storage locally.** `S3_BUCKET`/`S3_REGION` are empty
   (Phase 1): media rows store only metadata + existing blob URLs; no file upload
   path is exercised by this dry-run.
6. **CORS is wide open until deploy.** `PUBLIC_ORIGIN` is `""`, so the Worker
   answers `Access-Control-Allow-Origin: *` locally. Lock it to the real origin
   before going live (see `wrangler.toml` comments).
7. **Frontend is in progress.** `public/` currently holds `index.html`,
   `styles.css`, `i18n.js`, `admin.js` — `index.html` references `app.js`,
   `auth.js`, `doctor.js`, `patient.js`, `settings.js`, which do **not** exist
   yet in `public/` (parallel frontend build). `GET /` returns 200, but the app
   JS will 404 until those files land. Do not treat a 200 on `/` as "frontend works".

## 6. Stop the server

```bash
# Ctrl+C in the wrangler dev terminal, or kill only YOUR port's process:
pkill -f "wrangler dev --local --port 8787"   # careful: pkill -f matches your own
                                              # shell too if the pattern is in its
                                              # command line — prefer Ctrl+C.
curl -s -m 3 -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8787/api/health
# expect 000 / connection refused when stopped
```

## 7. Dry-run verdict (2026-12-07 ~22:40–22:50 PKT)

- ✅ Toolchain present, versions recorded (§1).
- ✅ `wrangler.toml` parses; `src/index.js` syntax OK.
- ✅ `npm install` works (80 packages).
- ✅ Local server starts; `GET /` → 200 HTML; `GET /api/health` → 200 JSON;
  cron trigger → 200; DB-backed actions work after local migration.
- ✅ **Migration PRAGMA fix landed** (§4a) and the frontend JS files referenced by `index.html` have now landed in `public/` (9 files; frontend QA 48 PASS / 0 FAIL, static only). Remaining: live browser/device check + remote deploy (needs Zack).
- ❌ Nothing was deployed, no remote command was run, no secret was used or
  written anywhere. Local state only.
