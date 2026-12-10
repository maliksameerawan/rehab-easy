# Rehab Easy on Cloudflare — Migration Pack (build + plan only)

**Status: backend code written and test-verified (65/65 end-to-end checks).
Nothing is deployed. Nothing on the live existing app was changed. No live
patient data was moved. No Cloudflare account change was made here.**

**Updated 2026-12-07 for the latest app rules:** appointments and
payments removed entirely, sessions changed to 1-hour sliding expiry
with PIN-only re-entry (`unlockwithpin`), media count/size limits
removed. Still undeployed — see "Rules kept" below. The D1 migration
(`migrations/0001_init.sql`) was edited in place for these changes:
it was **never applied to the remote D1 database** (remote is still
empty, 0 tables), so no DROP TABLE / new migration is needed.

## What this is

A complete, ready-to-deploy rebuild of the Rehab Easy backend on
**Cloudflare Workers + D1 (free tier, no card)**:

| Piece | File | State |
|---|---|---|
| D1 schema (13 tables) | `migrations/0001_init.sql` | Written, applied cleanly in test |
| Worker API (49 actions, same names/fields) | `src/index.js` (1,264 lines) | Written, **65/65 tests pass** |
| Wrangler config (D1 binding + daily backup cron) | `wrangler.toml` | Written |
| Design + limits + media decision | `DESIGN.md` | Written |
| Exact deploy steps | `DEPLOY.md` | Written |
| How live data leaves the existing app | `scripts/export-plan.md` | Written |
| Curl smoke tests for the deployed API | `scripts/smoke-test.sh` | Written |

## Verified facts (2026-12-07 evening)

- Cloudflare account: **rehabeasyapp@gmail.com**, account ID
  `2d3d814cc0cf09430793f6a03ace8b3c`
- D1 database: **rehab-easy**, ID `05eab77d-a805-4d33-adad-84d4a36c43be`,
  empty (0 tables), region Western Europe
- D1 free limits (re-checked today against current docs): **5 GB total /
  10 databases / 500 MB per database / 5M rows read per day / 100k rows
  written per day**, reset 00:00 UTC, **queries fail past the daily cap**;
  max row 2 MB; max 50 queries per Worker invocation; Workers Free
  100,000 requests/day, 10 ms CPU per request
- Brevo: key **"Rehab Easy OTP"** (expiry 7 Dec 2027), sender
  `Rehab Easy <rehabeasyapp@gmail.com>`, free plan 300 emails/day.
  It is set as a Worker **secret** at deploy time — the real key is
  never in any file here.
- Owner phone: **+92 339 4126983** (already updated everywhere in the
  live app).

## Rules kept (from the live app — not weakened)

3 roles (Admin/Doctor/Patient); doctor signup Name → Phone → Email →
OTP → PIN, Pending until Admin approves; login Phone + PIN then OTP;
3 wrong tries = 15-minute lock; OTP 6 digits, 2 minutes, single-use;
patient joins only if a doctor added them (**name AND phone both
match**); record order Documentation / History / Assessment Plan /
Weeks 1–3+; **appointments and payments are gone entirely** (no
tables, no actions, no backup data — treatment sessions stay);
**sessions last 1 hour from last activity (sliding)** — after expiry,
PIN-only re-entry via `unlockwithpin` while the old token expired
less than 24 hours ago, no OTP, wrong PIN counts toward the same
3-strike lock; **no media count or file-size limits are enforced**
(any pictures/videos per section/week, any size — metadata still
recorded); per-doctor isolation enforced in code on every query;
patient sees own record only, current/upcoming weeks only, doctor's
name only; backups last 10, restore needs `RESTORE` + SHA-256 check;
daily auto-backup 03:19 PKT; Brevo OTP email with Test Only fallback
when email cannot be sent (a failed email never blocks a flow).

## The one big decision — media (read DESIGN.md §3 before deploying)

**Photos/videos cannot live in D1** (a single video can exceed D1's
2 MB max row). On the free tier with **no card**, R2 is not available
(it needs a card/PayPal on file even for $0 use).

- **Phase 1 (recommended, what this pack does):** media bytes stay in
  the existing **existing blob storage**; D1 stores only metadata + URL.
  No new vendor, no card, no data risk. The app works fully.
- **Phase 2 (optional, later):** a no-card S3-compatible file store
  (e.g. Neon Object Storage, 5 GB free per research — **verify in its
  dashboard before relying on it**). The Worker already has a
  `requestmediaupload` endpoint stub for it; it fails honestly until
  that store is configured.

## What still blocks a live switch

1. **Data export from the existing app.** There is no bulk-export tool in
   the live artifact today. See `scripts/export-plan.md` — an export
   action must be added to the existing app first (or data re-entered by
   hand). Do NOT switch off the existing app until the export is tested.
2. **Frontend rebuild.** This pack is the backend. The screens must be
   rebuilt as a static frontend served by the Worker (same UI, same
   action names — the API contract is in `DESIGN.md` §5). Biggest
   remaining piece of work.
3. **Zack must create a Cloudflare API token** (for `wrangler deploy`)
   and set the **Brevo key as a Worker secret** — exact steps in
   `DEPLOY.md`. The real key is never pasted in chat or files.
4. **Live test on the Cloudflare URL first**: signup → approval →
   login → patient → record → media → backup → restore, on a real
   phone, before any doctor is told to move.

## Time estimate (realistic, not one evening)

| Step | Time |
|---|---|
| Deploy backend + apply schema + set secrets (DEPLOY.md) | ~1 hour |
| Frontend rebuild (same screens on Cloudflare) | 2–4 days |
| Data export from the existing app + import into D1 | 0.5–1 day |
| Full live test (signup/login/OTP/records/media/backup) | 1 day |
| **Total to go live on Cloudflare** | **~4–7 days of build work** |

The existing app keeps running normally until the Cloudflare version is
proven — there is no rush and no downtime.
