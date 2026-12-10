# Rehab Easy (Cloudflare) — Brevo Secret Runbook + Post-Deploy Verification

**Date prepared:** 2026-12-07, ~22:55 PKT — deadline tonight before 12:00 PKT.
**Scope:** ONLY the Brevo Worker secret (`BREVO_API_KEY`) and post-deploy verification.
**Never in this file, in chat, in a log, or in any command argument:** the Brevo API key,
any password, PIN, OTP code, or token. The key value is never written down anywhere.

---

## 0. Connector verification (done by the deploy agent, 2026-12-07 ~22:53 PKT)

Checked WITHOUT revealing the key — the key was never printed, copied, or read:

| Check | Result |
|---|---|
| Brevo connector doc read | `~/workspace/custom-connectors/custom.brevo/CONNECTOR.md` — registered as `custom.brevo`, auth `api_key` header on `api.brevo.com` |
| Key present in connector? | YES — proven by a live send (the helper swaps the real credential in only on an approved request to a registered host; a send cannot succeed without it) |
| Sender verified? | YES — sender is `Rehab Easy <rehabeasyapp@gmail.com>`, verified in the Brevo dashboard (per coordinator record; the send below confirms it in practice — Brevo rejects unverified senders) |
| Test email sent | YES — `python3 ~/workspace/custom-connectors/custom.brevo/bin/brevo.py send-email --to rehabeasyapp@gmail.com --subject "Rehab Easy — Brevo connection test (deploy runbook)" --text "Brevo is connected. This is a pre-deploy verification test for the Cloudflare Worker secret runbook."` |
| Test email messageId | `<202612071753.86906217378@smtp-relay.mailin.fr>` (messageId only — no key involved) |
| Plan / limits | Brevo free plan, 300 emails/day, no card attached |
| Key facts (from coordinator record, not re-read here) | Key named **"Rehab Easy OTP"**, expiry 7 Dec 2027, prefix `xkeysib-` |

**Conclusion:** the connector holds a working Brevo key and can send OTP email. The SAME
key must be placed into the Cloudflare Worker as the `BREVO_API_KEY` secret (step 1 below).
The live existing app already uses this key and its `getemailotpstatus` returns
`emailOtpEnabled: true` — the Worker will return `false` until the secret is set.

---

## 1. The secret — exact steps, in order

### Step (a) — Who runs it (two options, either one)

1. **Zack himself, from the Brevo dashboard** — Zack opens his Brevo account, copies the
   key, and pastes it into the `wrangler secret put` prompt on his own machine. No one
   else ever sees the value.
2. **The parent agent, via its browser + secure flow** — the parent agent opens the Brevo
   dashboard in the live browser (Zack logged in / approves), copies the key from the
   dashboard, and pastes it into the `wrangler secret put` prompt. The key is typed
   only into the wrangler prompt; it is never pasted into chat, a file, or a log.

Either way: the person running the command is the only one who ever holds the key value,
and only for the seconds it takes to paste it.

### Step (b) — Where the key comes from

- Brevo dashboard → **Settings → API Keys** → find the key named **"Rehab Easy OTP"**
  (expiry 7 Dec 2027) → **copy** it.
- **Never** from chat, from any file, from memory, or from the connector store.
  The connector holds the key in a secure flow that cannot be read out — do not try to
  extract it from there. The dashboard copy is the only source.

### Step (c) — Set the Worker secret

From the project directory `~/workspace/rehab-easy-cloudflare/`:

```bash
npx wrangler secret put BREVO_API_KEY
```

- When prompted, **paste** the key copied in step (b) and press Enter.
- The value is **never echoed** on screen and is **never stored in any file**
  (not in `wrangler.toml`, not in `.dev.vars`, not in shell history — do not use
  `echo <key> | wrangler secret put ...` or any variant that puts the value in a
  command line or pipe).
- The secret name must be exactly `BREVO_API_KEY` (all caps, one underscore).
  The Worker reads `env.BREVO_API_KEY`; any other name will not work.
- **Do NOT run this step yourself if you are an agent that does not hold the key.**
  This deploy agent did NOT run it — it does not have the key value and must not
  obtain it by extracting it from any store.

### Step (d) — Verify the secret is listed (value never shown)

```bash
npx wrangler secret list
```

- Expect `BREVO_API_KEY` to appear in the list. Wrangler never shows secret values,
  so seeing the name is the whole check.
- If the name is absent, re-run step (c).

### Step (e) — Verify with the health endpoint

The deploy executor is deploying the Worker in parallel. Get the deployed URL from its
`wrangler deploy` output (expected form `https://rehab-easy.<subdomain>.workers.dev` —
fill in the real URL; do not guess it).

```bash
curl -sS https://rehab-easy.<SUBDOMAIN>.workers.dev/api/health
```

Expected response:

```json
{"ok": true, "emailOtpEnabled": true, "time": "..."}
```

- `emailOtpEnabled` is `true` **only** when `env.BREVO_API_KEY` is set in the Worker
  (`src/index.js` line ~1313: `emailOtpEnabled: !!env.BREVO_API_KEY`).
- Before the secret is set, the same call returns `{"ok": true, "emailOtpEnabled": false, ...}`.
  That is expected, not a deploy failure.

### Step (f) — Prove it end-to-end with a REAL email

Do this on the deployed frontend URL (same Worker origin), with a real inbox you control
(e.g. `rehabeasyapp@gmail.com` or Zack's own email). OTP codes are 6 digits, valid 2 minutes.

1. **Signup:** sign up a test doctor with the real email. The OTP must arrive **by email
   only**. There must be **no "Test Only" box** showing the code on screen. (The Test Only
   box appears only when the secret is missing — its absence is the proof.)
2. **Forgot PIN:** on the login screen, use Forgot PIN with a real email. Again the code
   must arrive by email only, with no Test Only box.
3. If either code does not arrive: check the inbox/spam first, wait 1–2 minutes, use
   Resend once. Brevo free plan allows 300 emails/day — two test emails are well inside it.

> **Smoke-test note:** `scripts/smoke-test.sh` uses `example.test` emails and, when the
> secret is missing, falls back to the on-screen test code automatically. That is fine
> for API smoke testing, but it does **NOT** prove email delivery. Only step (f) with a
> real email proves the secret works.

---

## 2. If `emailOtpEnabled` stays `false`

Work through in order — do not skip ahead to rebuilding:

1. **Re-run step (c)** — `npx wrangler secret put BREVO_API_KEY`, pasting the key again.
   A mistyped or truncated paste is the most likely cause.
2. **Check the name is exactly `BREVO_API_KEY`** — run `npx wrangler secret list` and
   confirm the spelling (no `BREVO_APIKEY`, no `BREVO_API_KEY ` with a trailing space,
   no lowercase). Delete a wrongly-named secret with
   `npx wrangler secret delete <WRONG_NAME>` and re-run step (c).
3. **Check the key itself** — in the Brevo dashboard, confirm the copied key is the one
   named **"Rehab Easy OTP"** (not another key, not a revoked one). If in doubt, copy it
   fresh from Settings → API Keys.
4. **Redeploy after setting the secret** — if the secret was set after the deploy,
   run `npx wrangler deploy` once more so the Worker picks up the new secret binding,
   then repeat step (e).
5. **Still false?** Check `npx wrangler tail` during a health call for errors, and
   confirm the deploy used the same Cloudflare account (`rehabeasyapp@gmail.com`) and
   the same Worker name (`rehab-easy`). Do NOT create a second key, enable R2, add a
   payment method, or buy anything — escalate to the coordinator first.

---

## 3. Post-deploy verification checklist

Fill in the deployed URL first: `API_BASE = https://rehab-easy.<SUBDOMAIN>.workers.dev`

### 3a. Health

- [ ] `curl <API_BASE>/api/health` → `{"ok": true, "emailOtpEnabled": true, ...}`
- [ ] Same call before the secret → `emailOtpEnabled: false` (expected pre-secret state)

### 3b. Smoke test

- [ ] `API_BASE=<url> bash scripts/smoke-test.sh` — exit code **0** = all passed;
      **1** = a check failed (read which one, fix, re-run); **2** = incomplete
      (missing API_BASE, OTP code unavailable, or skipped approval checks because no
      Admin token was supplied — see the script header).
- [ ] Script header notes: payments + appointments are REMOVED (the script checks they
      stay unknown); sessions last 1 hour, re-entry after expiry is PIN-only via
      `unlockwithpin`; media has no count/size limits; backup UI shows only the last
      backup date/time.

### 3c. Real-phone E2E (Zack on his phone, on the deployed URL)

Do each step in order; stop and report at the first failure rather than working around it.

- [ ] **Admin signup** — first Admin account created becomes the Owner (phone
      +92 339 4126983). Brevo OTP email arrives; no Test Only box.
- [ ] **Doctor signup** — new doctor signs up (Name → Phone → Email → OTP → PIN),
      starts **Pending**.
- [ ] **Approval** — Admin approves the doctor in the Admin Panel; doctor becomes
      **Active Lifetime**.
- [ ] **Login** — doctor logs in with Phone + PIN, then OTP by email. (After 1 hour of
      inactivity, reopening asks PIN only, no OTP — that is the intended 1-hour session
      behaviour.)
- [ ] **Patient signup (both-match)** — doctor adds a patient; patient signs up only
      when phone + PIN match what the doctor entered.
- [ ] **Record** — create a patient record in order: (1) Documentation, (2) History,
      (3) Assessment Plan, then (4) Treatment Plan Weeks 1–3.
- [ ] **Week** — a treatment week opens and saves.
- [ ] **Photo** — patient/doctor photo upload works (no count/size limits; media goes
      to the existing blob store in Phase 1 — D1 cannot hold media, 2 MB row limit).
- [ ] **Backup Now** — Cloud Backup Now runs and completes.
- [ ] **Last-backup display** — the cloud backup screen shows only the last backup
      date/time (Restore and Delete are hidden by design).

### 3d. D1 Metrics check — next morning, after the 03:19 PKT auto-backup

- Auto-backup cron: `19 22 * * *` UTC = **03:19 PKT** daily.
- [ ] In the Cloudflare dashboard → D1 → `rehab-easy` → Metrics: confirm the database
      has tables and rows (15 tables from the migration) and storage is well under the
      free 5 GB limit.
- [ ] In the app: the last-backup display shows today's date at ~03:19 PKT (or later if
      a manual backup ran after it).
- [ ] In D1 (via `wrangler d1 execute` read-only query or dashboard): expect one `auto`
      backup row per active doctor, dated last night 22:19 UTC.
- [ ] If no `auto` row appears: check `wrangler tail` / Workers → Triggers for cron
      errors before assuming the backup failed. Full backup ops detail:
      `scripts/backup-ops.md`.

---

## 4. Hard limits — do not cross these

- **Never** write the Brevo API key (or any key/password/PIN/OTP/token) in any file,
  chat message, or log.
- **Never** run `wrangler secret put` unless you are holding the key from the Brevo
  dashboard in that moment (step b → step c, nothing in between).
- **Never** touch the live existing app (`rehab-easy` slug) as part of this deploy.
- **Never** enable R2, add a payment method, or buy anything.
- **Never** build/rebuild the APK — Zack said 2026-12-07 13:29 PKT: build it only when
  everything is ready, on his say-so.

---

## 5. Status at time of writing (2026-12-07 ~22:55 PKT)

- Brevo connector verified working (messageId `<202612071753.86906217378@smtp-relay.mailin.fr>`).
- Worker deploy is running in parallel (deploy executor agent) — secret NOT yet set.
- **Exact remaining step:** set the secret — step 1(c) above — then steps 1(d)–1(f).
