# Migration fix note — 0001_init.sql (2026-12-07)

## What was removed

One line only, from `migrations/0001_init.sql` (was line 30):

```sql
PRAGMA journal_mode = WAL;
```

Nothing else in the file was changed.

## Why

`PRAGMA journal_mode = WAL;` makes `wrangler d1 execute --local` fail with
`SQLITE_AUTH` ("not authorized") — D1 does not allow changing the journal
mode. WAL is a local SQLite performance setting; D1 manages its own storage
and does not need it.

## Other D1-unsafe statements checked

After the removal, the whole migration was grepped for other statements D1
rejects:

```text
grep -n -i -E 'pragma|vacuum|attach|detach' migrations/0001_init.sql
```

Result: **no matches** — no other PRAGMA, VACUUM, ATTACH or DETACH
statements exist in the file. No further removals were needed.

## Why editing 0001 in place is safe

The remote D1 database `rehab-easy` is still EMPTY (0 tables) — this
migration was never applied remotely — so there is no applied-migration
history to conflict with. The file still contains 13 `CREATE TABLE`
statements and no DROP TABLE.

## Verification (fresh local SQLite, 2026-12-07 17:45 UTC)

Applied the fixed file to a fresh database in `/tmp/rehab-fix-verify/test.db`
with the sqlite3 CLI (`sqlite3 test.db < migrations/0001_init.sql`).
Apply succeeded with no errors.

Tables created (13, excluding `sqlite_sequence`):

```text
backup_chunks
backups
login_logs
media
meta
otps
patients
record_sections
sessions
signup_requests
treatment_sessions
treatment_weeks
users
```

Checks:

- Table count: **13** (matches the expected list exactly).
- `payments` / `appointments` tables: **absent** (0 rows) — correctly
  removed per Zack's latest rules.
- Indexes created: **20** (`idx_*`).

## Remote deploy

The remote deploy command should now work — it was NOT run as part of this
fix:

```bash
npx wrangler d1 execute rehab-easy --remote --file=migrations/0001_init.sql
```

The remote database was not touched by this fix.
