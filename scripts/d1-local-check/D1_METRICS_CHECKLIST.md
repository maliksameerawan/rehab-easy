# Rehab Easy — D1 Metrics Checklist (Cloudflare dashboard, after remote deploy)

**Database:** `rehab-easy` (ID `05eab77d-a805-4d33-adad-84d4a36c43be`)
**Account:** rehabeasyapp@gmail.com — **free tier, no card, no R2**
**When to use:** after Zack runs the remote migration (§6 of
`D1_LOCAL_REPORT.md`) and after the Worker is deployed. Zack logs into the
dashboard himself — no token is shared for this.

## Where to look

Cloudflare Dashboard → **Workers & Pages → D1 → `rehab-easy`** → **Metrics** tab
(and **Tables** tab for the table/row check).

## Free-tier limits that matter (account-wide, reset 00:00 UTC daily)

| Limit | Value | What it means here |
|---|---|---|
| Storage per database | 500 MB | Text records for 15–20 doctors are kilobytes — effectively unreachable. Media bytes never go in D1. |
| Max row size | 2 MB | Why backups are chunked (~1 MB per `backup_chunks` row). |
| Rows read / day | **5,000,000** | Every SELECT row counts. Normal use is thousands/day. |
| Rows written / day | **100,000** | Every INSERT/UPDATE/DELETE row counts. Normal use is hundreds/day. |

## Checklist — first check (right after deploy)

- [ ] **Tables tab:** 13 tables listed — `users, patients, record_sections,
      treatment_weeks, media, treatment_sessions, otps, signup_requests,
      sessions, login_logs, backups, backup_chunks, meta`.
- [ ] **Tables tab:** every table shows **0 rows** (fresh database).
- [ ] **Tables tab:** `payments` and `appointments` are **NOT** listed.
- [ ] **Metrics tab — Storage used:** a small number (KB range, just the
      empty schema). If it shows MBs already, something unexpected was loaded.
- [ ] **Metrics tab — Rows read today:** near 0 (only the verification
      queries). **Rows written today:** near 0 (only the migration itself).
- [ ] **Metrics tab — Queries:** the migration + verification queries appear;
      no errors.

## Checklist — ongoing (once doctors use the app)

- [ ] **Rows read / day** stays well under 5,000,000. (Rough guide: even
      20 doctors doing 500 queries/day each ≈ 10,000 — 0.2% of the limit.)
- [ ] **Rows written / day** stays well under 100,000. (Rough guide: a busy
      day of patient records + logs is a few hundred writes.)
- [ ] **Storage used** grows slowly (KB per doctor per month). If it jumps
      by MBs in a day, check whether media bytes were accidentally written
      into D1 — they must live outside it (`media.storage_url` only).
- [ ] **Errors / failed queries:** 0. A spike usually means the daily cap
      was hit (queries fail past the cap) or a Worker bug — check the Worker
      logs, not just D1.
- [ ] **Daily auto-backup cron** (`19 22 * * *` = 03:19 PKT): after the first
      night, `backups` gains 1 row per doctor per day and `users.last_backup_at`
      updates. If no backup rows appear, the cron or the Worker backup action
      failed — check Worker → Logs, not D1 metrics.

## Red flags — stop and tell the team

- Rows read/written approaching the daily caps (queries will start failing).
- Storage used growing by MBs per day.
- `payments` or `appointments` tables appearing (they were removed).
- Any table showing rows before the first real doctor signs up.
