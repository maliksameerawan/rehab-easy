#!/usr/bin/env bash
# Rehab Easy (Cloudflare) — deploy command sequence for ZACK.
#
# WHAT THIS IS: the exact commands to run, in order, to deploy the
# Rehab Easy Worker + D1 database + frontend. Run it from the
# rehab-easy-cloudflare folder:
#
#     cd rehab-easy-cloudflare
#     bash scripts/deploy-commands.sh
#
# The script runs the safe commands itself and STOPS at the two steps
# only Zack can do (marked [ZACK] below), waiting for him to do them in
# this same terminal before it continues.
#   --print-only   only print the commands, run nothing.
#
# NEVER paste any API key, token, password, PIN or OTP into chat, email
# or any file. The Brevo key is pasted ONLY when `wrangler secret put`
# asks for it, and the Cloudflare token (if used) ONLY as an environment
# variable in this terminal. Both are stored encrypted by Cloudflare.
# This script NEVER runs `wrangler login` for you and never deploys
# anything to the live existing app (slug rehab-easy) — that app is untouched.
set -u

PRINT_ONLY=0
[ "${1:-}" = "--print-only" ] && PRINT_ONLY=1

step()  { echo; echo "== STEP $1 =="; }
cmd()   { echo "  \$ $*"; }
run()   { # run <description> <command...>
  local desc="$1"; shift
  if [ "$PRINT_ONLY" = "1" ]; then cmd "$@"; return 0; fi
  echo "  -> $desc"
  cmd "$@"
  "$@"
  local rc=$?
  if [ $rc -ne 0 ]; then
    echo "  !! FAILED (exit $rc). Fix the error above, then re-run this script;"
    echo "     steps already done do not need repeating (migration and secret"
    echo "     are safe to run again)."
    exit $rc
  fi
}
pause_for_zack() { # pause_for_zack <what-zack-must-do>
  if [ "$PRINT_ONLY" = "1" ]; then return 0; fi
  echo "  [ZACK] $1"
  read -r -p "  Press Enter when done (or Ctrl+C to stop here) ... " _
}

cd "$(dirname "$0")/.." || { echo "ERROR: cannot find the project folder."; exit 1; }
echo "Rehab Easy — Cloudflare deploy sequence"
echo "Folder: $(pwd)"
echo "Account: rehabeasyapp@gmail.com | D1: rehab-easy (05eab77d-a805-4d33-adad-84d4a36c43be)"
echo "Nothing here buys anything or needs a card."

# ---- Step 0: tools -------------------------------------------------------
step "0 — Check the tools (Node 18+, npm)"
run "check Node and npm versions" node --version
run "check npm version" npm --version

# ---- Step 1: install -----------------------------------------------------
step "1 — Install Wrangler (once, ~1-2 min)"
run "install dependencies from package.json" npm install

# ---- Step 2: login — ZACK, BLOCKER 1 ------------------------------------
step "2 — Cloudflare login  [ZACK — BLOCKER 1]"
echo "  Wrangler needs permission to deploy to your account. Pick ONE way:"
echo
echo "  Way A (easiest — browser login):"
cmd npx wrangler login
echo "  A browser window opens — sign in as rehabeasyapp@gmail.com and click Allow."
echo
echo "  Way B (token, for a computer without a browser):"
echo "    Cloudflare dashboard -> avatar -> My Profile -> API Tokens"
echo "    -> Create Token -> 'Edit Cloudflare Workers' template"
echo "    -> Create Token, copy it once, then in THIS terminal:"
echo "    Windows PowerShell:  \$env:CLOUDFLARE_API_TOKEN=<paste-token-here>"
echo "    Mac/Linux:           export CLOUDFLARE_API_TOKEN=<paste-token-here>"
echo "  (The token is shown here only as a placeholder — never paste a real"
echo "   token into any file, chat or email. If it ever leaks, revoke it in"
echo "   the same API Tokens page and make a new one.)"
echo "  Nothing after this step can run without it."
pause_for_zack "log in with Way A, or set CLOUDFLARE_API_TOKEN with Way B."
if [ "$PRINT_ONLY" = "0" ]; then
  run "confirm who is logged in" npx wrangler whoami
fi

# ---- Step 3: migration ---------------------------------------------------
step "3 — Apply the database schema (once, ~1 min)"
echo "  Creates the 13 tables in the remote D1 database 'rehab-easy'."
  echo "  (Not 15 — appointments/payments tables were removed. The"
  echo "   PRAGMA journal_mode = WAL line was already removed from the"
  echo "   migration — see scripts/migration-fix-note.md.)"
echo "  Never edit migrations/0001_init.sql after it has been applied;"
echo "  later schema changes go in a new migrations/0002_....sql file."
run "apply the schema to the remote database" \
  npx wrangler d1 execute rehab-easy --remote --file=migrations/0001_init.sql
run "verify the database and its tables" npx wrangler d1 info rehab-easy

# ---- Step 4: Brevo secret — ZACK, BLOCKER 2 ------------------------------
step "4 — Set the Brevo secret  [ZACK — BLOCKER 2]"
echo "  The Worker needs the Brevo API key to send OTP emails."
cmd npx wrangler secret put BREVO_API_KEY
echo "  When it asks, paste the \"Rehab Easy OTP\" key from the Brevo"
echo "  dashboard (Settings -> API Keys -> the key starting xkeysib-)."
echo "  The key is stored encrypted by Cloudflare and never appears in"
echo "  any file, log or chat message."
echo "  Without this secret, OTP emails do not send and the app falls back"
echo "  to the on-screen Test Only code — real-phone testing cannot pass."
pause_for_zack "run: npx wrangler secret put BREVO_API_KEY — and paste the key when asked."
if [ "$PRINT_ONLY" = "0" ]; then
  run "confirm the secret is stored (value is never shown)" npx wrangler secret list
fi

# ---- Step 5: deploy ------------------------------------------------------
step "5 — Deploy backend + frontend together (~1-2 min)"
echo "  This deploys the Worker (src/index.js) and the frontend (public/)."
if [ ! -f public/index.html ]; then
  echo "  !! WARNING: public/index.html is missing — wrangler deploy will"
  echo "     fail because wrangler.toml serves public/ as [assets]."
  echo "     Deploy ONLY after the frontend lands in public/."
  if [ "$PRINT_ONLY" = "0" ]; then
    read -r -p "  Continue anyway? [y/N] " ans
    [ "$ans" = "y" ] || [ "$ans" = "Y" ] || { echo "  Stopped. Deploy again once public/ is ready."; exit 1; }
  fi
fi
run "deploy the Worker and the static frontend" npx wrangler deploy
echo "  Wrangler prints a URL like: https://rehab-easy.<your-subdomain>.workers.dev"
echo "  That one URL serves BOTH the app and the API:"
echo "    <url>/         -> the frontend (login screen should load)"
echo "    <url>/api/*    -> the Worker API"
echo "  The daily auto-backup cron (03:19 PKT) starts on the first deploy."

# ---- Step 6: health check ------------------------------------------------
step "6 — Health check (~30 seconds)"
if [ "$PRINT_ONLY" = "1" ]; then
  cmd curl https://rehab-easy."<your-subdomain>".workers.dev/api/health
  echo "  Expect: {\"ok\":true,\"emailOtpEnabled\":true,...}"
else
  read -r -p "  Paste the deployed Worker URL (e.g. https://rehab-easy.xxx.workers.dev): " DEPLOYED_URL
  DEPLOYED_URL="${DEPLOYED_URL%/}"
  echo "  Health check: $DEPLOYED_URL/api/health"
  curl -sS --max-time 20 "$DEPLOYED_URL/api/health"; echo
  echo "  Expect: {\"ok\":true,\"emailOtpEnabled\":true,...}"
  echo "  emailOtpEnabled false = step 4 did not stick — repeat step 4."
  echo
  read -r -p "  Does the health check show ok true and emailOtpEnabled true? [y/N] " ok
  [ "$ok" = "y" ] || [ "$ok" = "Y" ] || { echo "  Stopped — fix the health check first (see DEPLOY.md troubleshooting)."; exit 1; }
fi

# ---- Step 7: smoke tests -------------------------------------------------
step "7 — Smoke tests against the deployed Worker"
echo "  Runs scripts/smoke-test.sh — admin/doctor/patient signup + login,"
echo "  unlockwithpin (PIN-only re-entry), record section + week, media"
echo "  with NO limits, Backup Now + last backup, restore, and checks that"
echo "  payments/appointments actions no longer exist."
echo "  If email OTP is on, the script asks you to type each 6-digit code"
echo "  from the test inbox (valid 2 minutes)."
if [ "$PRINT_ONLY" = "1" ]; then
  cmd API_BASE=https://rehab-easy."<your-subdomain>".workers.dev bash scripts/smoke-test.sh
else
  API_BASE="$DEPLOYED_URL" bash scripts/smoke-test.sh
fi

echo
echo "DONE. If every smoke test passed, the last proof is on a REAL PHONE"
echo "(DEPLOY.md step 7): Admin signup -> doctor signup + Admin approval ->"
echo "patient signup (name + phone must match) -> record + week -> photo ->"
echo "Backup Now -> Settings shows the last backup date/time. Only then"
echo "tell any doctor to use the Cloudflare version; the existing app stays"
echo "live as the fallback until then."
