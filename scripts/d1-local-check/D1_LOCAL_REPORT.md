# Rehab Easy — D1 Local Verification Report

**Date:** 2026-12-07 ~22:45 PKT
**Agent:** TEAM 1, agent 1B — D1 schema / local verification (STREAM B: database active)
**Source checked:** `~/workspace/rehab-easy-cloudflare/migrations/0001_init.sql`
**Method:** Applied the migration to a throwaway local SQLite database at
`/tmp/rehab-easy-local.db` with the `sqlite3` CLI (v3.45.1). **No remote
commands were run. No credentials were used or written anywhere.**
**Live existing app (slug `rehab-easy`): NOT touched.**

---

## 1. Result — PASS (local schema verified)

The migration applies cleanly to local SQLite with zero errors, all required
tables exist, the removed tables are absent, and sample data round-trips
correctly (insert → query → isolation check → delete). **The remote D1
database is still EMPTY (0 tables) — see Blocker in §5.**

## 2. Table inventory (local DB after applying `0001_init.sql`)

### Required tables — ALL PRESENT (13/13)

| Table | Rows after apply | Purpose |
|---|---|---|
| `users` | 0 | Admin / Doctor / Patient accounts (PIN hash + salt only) |
| `patients` | 0 | Patient rows, owned by a doctor (`doctor_id`) |
| `record_sections` | 0 | 1 Documentation, 2 History, 3 Assessment Plan |
| `treatment_weeks` | 0 | Week 1–52 plan rows |
| `media` | 0 | Media metadata ONLY (bytes live outside D1) |
| `treatment_sessions` | 0 | Per-patient session notes (NOT removed — still present) |
| `otps` | 0 | Hashed 6-digit codes, 2-min, single-use |
| `sessions` | 0 | Server sessions, 1-hour sliding expiry |
| `login_logs` | 0 | Admin Panel Login Activity log |
| `backups` | 0 | Backup snapshot headers (last 10 per doctor) |
| `backup_chunks` | 0 | Snapshot JSON in ~1 MB chunks (D1 row limit 2 MB) |
| `meta` | 0 | Key/value store |
| `signup_requests` | 0 | Pending signup details (extra table in the pack, see §4) |

### Forbidden tables — ABSENT (0/2 present)

| Table | Present? |
|---|---|
| `payments` | **No — absent** (removed per 2026-12-07 rules) |
| `appointments` | **No — absent** (removed per 2026-12-07 rules) |

Verification query: `SELECT COUNT(*) FROM sqlite_master WHERE type='table'
AND name IN ('payments','appointments');` → **0**.

### Notes on the inventory

- `sqlite_sequence` also appears in `sqlite_master`. That is SQLite's own
  internal table for `AUTOINCREMENT` — not an app table, ignore it.
- 20 indexes created, all present (per-doctor / per-patient / token lookups,
  e.g. `idx_patients_doctor`, `idx_sessions_token`, `idx_otps_phone_purpose`).
- Total app tables: **13** (12 required + `signup_requests`).

## 3. Sample queries (throwaway test data, /tmp only — deleted afterwards)

Test data inserted: Doctor A (`+920000000001`), Doctor B (`+920000000002`),
one patient of Doctor A with 3 record sections, 1 treatment week, 1 media
row, 1 treatment session, 1 session row, 1 login log, 1 backup + 1 chunk,
1 meta row. **All test data was deleted after the checks; final row counts
are 0 in every table (verified).**

| # | Check | Query / result |
|---|---|---|
| Q1 | Doctor A sees own patient | `SELECT id,name,doctor_id FROM patients WHERE doctor_id=1;` → `1 \| Test Patient One \| 1` ✅ |
| Q2 | **Per-doctor isolation** — Doctor B cannot see Doctor A's patient | `SELECT ... FROM patients WHERE doctor_id=2;` → **0 rows** ✅ |
| Q3 | **Session 1-hour expiry shape** | `expires_at - created_at` = **3,600,000 ms (exactly 1 hour)** ✅; `last_used_at` column present for sliding expiry |
| Q4 | Week + sections + media join | Patient → 3 sections (documentation/history/assessment) + Week 1 + media `test.jpg` — all joined correctly ✅ |
| Q5 | Backup chain | `backups` row (manual, chunk_count 1) → 1 `backup_chunks` row ✅ |
| Q6 | Cleanup | All test rows deleted; every table back to **0 rows** ✅ |

**Caveat (important):** D1 does **not** enforce FOREIGN KEY constraints, and
the migration header says so explicitly. Per-doctor isolation is therefore
enforced **in Worker code, not by the database**. The Q2 result above proves
the *schema* can express isolation (every child row carries `doctor_id` /
`patient_id`); it does not prove the Worker always filters by it. That is a
code-level check for the Worker agent, not a schema check.

## 4. What the schema still lacks for the new rules — nothing blocking

Checked each 2026-12-07 rule against the schema (and, read-only, against
`src/index.js` / `wrangler.toml` for cross-reference):

| New rule | Schema support | Verdict |
|---|---|---|
| Payments removed | No `payments` table | ✅ Covered |
| Appointments removed | No `appointments` table | ✅ Covered |
| 1-hour session + PIN-only re-entry | `sessions` table with `expires_at` + `last_used_at`; Worker has `SESSION_TTL_MS = 60*60*1000` (1 h), `UNLOCK_WINDOW_MS = 24h`, and an `unlockwithpin` action (src/index.js:57–58, 425) | ✅ Covered |
| OTP auto-focus | Frontend behaviour, no schema needed | ✅ N/A |
| Upload limits removed | `media` table has no count/size constraints; header comment confirms "no count or file-size limits" | ✅ Covered |
| Greeting "Salam" | Frontend string, no schema needed | ✅ N/A |
| Backup UI shows only last backup date/time | `users.last_backup_at` column exists | ✅ Covered |
| Photo area: round avatar + camera icon only | `users.photo_url` / `patients.photo_url` exist | ✅ Covered |
| Only Dark/Light themes | `users.mode CHECK (mode IN ('light','dark'))` | ✅ Covered |
| `treatment_sessions` kept | Table present | ✅ Covered |

**Non-blocking observations (no action needed before deploy):**

1. `signup_requests` is a 13th table not in the required list. It is part of
   the pack (pending signup details kept separate from OTP rows, 10-min
   expiry) — harmless, keep it.
2. `users.backup_frequency` column still exists (`daily`/`weekly`/`monthly`).
   The backup UI hides frequency and the auto-backup cadence is driven by
   the wrangler cron (`19 22 * * *` = 03:19 PKT daily), not by this column.
   Harmless — leave as-is, do not use it to drive the UI.
3. Media bytes can never go in D1 (2 MB row limit). `media.storage_url`
   points at existing blob storage in Phase 1; a Phase-2 file store is still
   undecided. This is a known design decision, not a gap.

## 5. BLOCKER — remote D1 is still EMPTY

**The remote Cloudflare D1 database `rehab-easy`
(ID `05eab77d-a805-4d33-adad-84d4a36c43be`) still has 0 tables.** Nothing in
this task deployed anything remotely, and nothing can until Zack provides
his Cloudflare login / API token. Local verification proves the migration
*works*; it does not put anything in the remote database.

**Do not tell Zack the database is ready until the remote apply in §6 is
done and verified in the dashboard.**

## 6. Exact remote deploy commands (for Zack, when he is ready)

Run from `~/workspace/rehab-easy-cloudflare/` on a machine with Wrangler
logged in (Zack's Cloudflare login / API token required first):

```bash
# 1. Log in (one time — Zack does this himself, token never shared in chat)
npx wrangler login

# 2. Apply the migration to the REMOTE database (this is the deploy step)
npx wrangler d1 execute rehab-easy --remote --file=migrations/0001_init.sql

# 3. Verify it landed — expect the 13 tables, 0 rows each
npx wrangler d1 execute rehab-easy --remote \
  --command="SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"

# 4. Confirm the removed tables are really absent
npx wrangler d1 execute rehab-easy --remote \
  --command="SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('payments','appointments');"
#    → must print 0
```

Then deploy the Worker (separate step, owned by the deploy agent):

```bash
npx wrangler deploy
```

**Verify in the Cloudflare dashboard** (Zack logs in himself):
Cloudflare Dashboard → Workers & Pages → D1 → **`rehab-easy`** →
**Tables** tab: the 13 tables above must be listed, each with 0 rows.
**Metrics** tab: see the checklist in `D1_METRICS_CHECKLIST.md`.

**If the remote apply ever needs re-running:** the migration uses
`CREATE TABLE IF NOT EXISTS`, so re-running it on an already-migrated
database is safe (no-op). Never run it with `--local` expecting it to reach
the remote DB, and never run anything with `--remote` without Zack's login.

---

*Local test DB: `/tmp/rehab-easy-local.db` (throwaway, all test rows deleted,
final state: 13 tables, 0 rows each). No secrets, keys, PINs, OTPs or tokens
were used or written in this check.*
