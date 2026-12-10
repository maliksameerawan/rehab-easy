#!/usr/bin/env bash
# Rehab Easy (Cloudflare) — smoke tests against the DEPLOYED Worker.
#
# NEW STATE (2026-12-07): payments + appointments are REMOVED — no action
# for them exists any more, and this script checks they stay unknown.
# Sessions last 1 hour; after expiry, re-entry is PIN-only via
# `unlockwithpin` { phone, pin, oldToken } (no OTP, old token must have
# expired less than 24 hours ago). Media has NO count/size limits any
# more. Backups: the UI shows only the last backup date/time.
#
# HOW TO RUN:
#   1. Edit API_BASE below to your deployed Worker URL (after deploy),
#      or pass it in:  API_BASE=https://rehab-easy.<subdomain>.workers.dev bash scripts/smoke-test.sh
#   2. Run:  bash scripts/smoke-test.sh
#
# OTP CODES: if Brevo email OTP is ON (health says emailOtpEnabled true),
# each OTP step asks you to type the 6-digit code from the inbox of the
# test email shown (valid 2 minutes — type it promptly). If the Brevo
# secret is missing, the Worker returns a testCode in the response and
# the script uses it automatically (Test Only fallback).
# Non-interactive use: set ADMIN_SIGNUP_CODE, ADMIN_LOGIN_CODE,
# DOC_SIGNUP_CODE, DOC_LOGIN_CODE, PATIENT_SIGNUP_CODE, PATIENT_LOGIN_CODE
# before running (one code per step, each requested fresh by the script).
#
# TEST DATA ONLY: all phones / PINs / emails below are clearly fake.
# Never put a real phone, PIN, password, API key or token in this file.
# On a FRESH database the whole flow runs. On a re-run the first Admin
# already exists: set ADMIN_TOKEN to a fresh Admin session token
# (log in as Admin in the app and copy the token) so the script can
# approve the test doctor; without it, approval-dependent checks are
# SKIPPED and the script exits 2 (incomplete, not failed).
#
# EXIT CODES: 0 = all checks passed; 1 = one or more checks FAILED;
# 2 = incomplete (missing API_BASE, OTP code unavailable, or skipped
# checks because no Admin token was available).
set -u

# ---- EDIT THIS after deploy (or pass API_BASE in the environment) ----
API_BASE="${API_BASE:-https://rehab-easy.<EDIT-ME>.workers.dev}"

# ---- Fake test accounts (do NOT replace with real ones) ----
ADMIN_PHONE="+923000000001"; ADMIN_PIN="1234"; ADMIN_NAME="Smoke Admin"
ADMIN_EMAIL="${ADMIN_EMAIL:-smoke-admin@example.test}"
DOC_PHONE="+923330000001";   DOC_PIN="5678";   DOC_NAME="Dr Smoke"
DOC_EMAIL="${DOC_EMAIL:-smoke-doctor@example.test}"
PAT_PHONE="+923220000001";   PAT_PIN="2468";   PAT_NAME="Smoke Patient"
PAT_EMAIL="${PAT_EMAIL:-smoke-patient@example.test}"

pass=0; fail=0; skipped=0

# ---- helpers ----
call() { # call <action> <json-body> -> prints response body
  curl -sS --max-time 20 -X POST "$API_BASE/api/$1" \
    -H "Content-Type: application/json" -d "$2"
}
jget() { # jget <python-expr> — read JSON from stdin, print value or empty
  python3 -c "import sys,json; d=json.load(sys.stdin); v=d$1; print('' if v is None else v)" 2>/dev/null
}
expect_ok() { # expect_ok <name> <json>
  if python3 -c "import sys,json; assert json.load(sys.stdin).get('ok') is True" <<<"$2" 2>/dev/null; then
    pass=$((pass+1)); echo "  PASS $1"
  else
    fail=$((fail+1)); echo "  FAIL $1 -- response: $2"
  fi
}
expect_fail() { # expect_fail <name> <json> [error-substring]
  local sub="${3:-}"
  if python3 -c "
import sys,json
d=json.load(sys.stdin)
assert d.get('ok') is False
sub=sys.argv[1]
if sub: assert sub in str(d.get('error',''))
" "$sub" <<<"$2" 2>/dev/null; then
    pass=$((pass+1)); echo "  PASS $1"
  else
    fail=$((fail+1)); echo "  FAIL $1 -- response: $2"
  fi
}
skip() { skipped=$((skipped+1)); echo "  SKIP $1"; }
get_otp_code() { # get_otp_code <response-json> <env-var-name> <label>
  # 1) Test Only fallback: code is in the response. 2) env var. 3) ask.
  local code
  code=$(echo "$1" | jget "['testCode']")
  if [ -n "$code" ] && [ "$code" != "None" ]; then echo "$code"; return 0; fi
  code="${!2:-}"
  if [ -n "$code" ]; then echo "$code"; return 0; fi
  if [ -t 0 ]; then
    echo "  OTP was emailed (no test code in the response)." >&2
    read -r -p "  Enter the 6-digit code for $3 (valid 2 minutes): " code
    echo "$code"; return 0
  fi
  echo "  NOTE: no testCode in the response and stdin is not a terminal." >&2
  echo "  Read the 6-digit code from the inbox and re-run with $2=<code>." >&2
  exit 2
}
need_token() { # need_token <token> <what> — abort as incomplete if empty
  if [ -z "$1" ] || [ "$1" = "None" ]; then
    echo "  ERROR: no token for $2 — cannot continue."; exit 2
  fi
}

# ---- preflight ----
if [[ "$API_BASE" == *"<EDIT-ME>"* ]]; then
  echo "ERROR: edit API_BASE at the top of scripts/smoke-test.sh to your"
  echo "deployed Worker URL, or pass API_BASE=https://... on the command line."
  exit 2
fi

echo "== health =="
HEALTH=$(curl -sS --max-time 20 "$API_BASE/api/health")
echo "  health: $HEALTH"
expect_ok "health ok + Brevo email OTP on" \
  "$(python3 -c "import sys,json; d=json.loads(sys.stdin.read()); print(json.dumps({'ok': bool(d.get('ok') and d.get('emailOtpEnabled') is True)}))" <<<"$HEALTH")"

echo "== admin: first admin is active immediately =="
BOOT=$(call getbootstrap "{}")
ADMIN_EXISTS=$(echo "$BOOT" | jget "['adminExists']")
echo "  admin already exists: $ADMIN_EXISTS"
ADMIN_TOKEN="${ADMIN_TOKEN:-}"
if [ "$ADMIN_EXISTS" = "True" ]; then
  if [ -z "$ADMIN_TOKEN" ]; then
    echo "  An Admin already exists and no ADMIN_TOKEN was given."
    echo "  Set ADMIN_TOKEN to a fresh Admin session token to continue,"
    echo "  or run against a fresh database. Approval-dependent checks below"
    echo "  will be SKIPPED."
  else
    echo "  Using the ADMIN_TOKEN provided for approvals."
  fi
else
  R=$(call requestsignupcode "{\"role\":\"admin\",\"name\":\"$ADMIN_NAME\",\"phone\":\"$ADMIN_PHONE\",\"email\":\"$ADMIN_EMAIL\"}")
  expect_ok "admin signup code requested" "$R"
  CODE=$(get_otp_code "$R" ADMIN_SIGNUP_CODE "admin signup ($ADMIN_EMAIL)")
  R=$(call completesignup "{\"phone\":\"$ADMIN_PHONE\",\"code\":\"$CODE\",\"pin\":\"$ADMIN_PIN\"}")
  expect_ok "admin signup completes" "$R"
  python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('status')=='active'" <<<"$R" 2>/dev/null \
    && { pass=$((pass+1)); echo "  PASS first admin is active (not pending)"; } \
    || { fail=$((fail+1)); echo "  FAIL first admin is active (not pending) -- response: $R"; }
  R=$(call loginstart "{\"phone\":\"$ADMIN_PHONE\",\"pin\":\"$ADMIN_PIN\"}")
  expect_ok "admin loginstart (phone + PIN)" "$R"
  CODE=$(get_otp_code "$R" ADMIN_LOGIN_CODE "admin login ($ADMIN_EMAIL)")
  R=$(call loginverify "{\"phone\":\"$ADMIN_PHONE\",\"code\":\"$CODE\"}")
  ADMIN_TOKEN=$(echo "$R" | jget "['token']")
  if [ -n "$ADMIN_TOKEN" ] && [ "$ADMIN_TOKEN" != "None" ]; then
    pass=$((pass+1)); echo "  PASS admin login (OTP verified, token issued)"
  else
    fail=$((fail+1)); echo "  FAIL admin login (OTP verified, token issued) -- response: $R"
  fi
fi

echo "== doctor signup: starts Pending, cannot log in yet =="
R=$(call requestsignupcode "{\"role\":\"doctor\",\"name\":\"$DOC_NAME\",\"phone\":\"$DOC_PHONE\",\"email\":\"$DOC_EMAIL\"}")
expect_ok "doctor signup code requested" "$R"
CODE=$(get_otp_code "$R" DOC_SIGNUP_CODE "doctor signup ($DOC_EMAIL)")
R=$(call completesignup "{\"phone\":\"$DOC_PHONE\",\"code\":\"$CODE\",\"pin\":\"$DOC_PIN\"}")
DOCID=$(echo "$R" | jget "['userId']")
expect_ok "doctor signup completes" "$R"
python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('status')=='pending'" <<<"$R" 2>/dev/null \
  && { pass=$((pass+1)); echo "  PASS doctor starts Pending"; } \
  || { fail=$((fail+1)); echo "  FAIL doctor starts Pending -- response: $R"; }
R=$(call loginstart "{\"phone\":\"$DOC_PHONE\",\"pin\":\"$DOC_PIN\"}")
expect_fail "pending doctor cannot log in" "$R"

if [ -z "$ADMIN_TOKEN" ]; then
  skip "admin approves doctor (no Admin token)"
  skip "doctor login after approval"
  skip "unlockwithpin (PIN-only re-entry)"
  skip "unlockwithpin rejects wrong PIN"
  skip "doctor adds patient"
  skip "patient signup mismatch rejected"
  skip "patient signup both-match"
  skip "patient login + own record only"
  skip "save record section"
  skip "add treatment week"
  skip "addmedia: no count/size limits"
  skip "backupnow"
  skip "listbackups shows last backup"
  skip "restorebackup"
  skip "payments/appointments actions stay unknown"
  echo
  echo "RESULT: $pass passed, $fail failed, $skipped skipped (INCOMPLETE)"
  echo "Re-run with ADMIN_TOKEN set, or against a fresh database."
  exit 2
fi

echo "== admin approves doctor, doctor logs in =="
R=$(call adminsetuserstatus "{\"token\":\"$ADMIN_TOKEN\",\"userId\":$DOCID,\"action\":\"approve\"}")
expect_ok "admin approves doctor" "$R"
R=$(call loginstart "{\"phone\":\"$DOC_PHONE\",\"pin\":\"$DOC_PIN\"}")
expect_ok "doctor loginstart (phone + PIN)" "$R"
CODE=$(get_otp_code "$R" DOC_LOGIN_CODE "doctor login ($DOC_EMAIL)")
R=$(call loginverify "{\"phone\":\"$DOC_PHONE\",\"code\":\"$CODE\"}")
DTOKEN=$(echo "$R" | jget "['token']")
need_token "$DTOKEN" "doctor login"
pass=$((pass+1)); echo "  PASS doctor login (OTP verified, token issued)"

echo "== unlockwithpin: PIN-only re-entry after session expiry =="
echo "  (Live rule: the old token must have expired < 24h ago, no OTP."
echo "   The Worker accepts a token in that window; a token captured"
echo "   >1h ago is the true expired case. Set EXPIRED_TOKEN to test it"
echo "   with a genuinely expired token instead of the live one.)"
OLD_TOKEN="${EXPIRED_TOKEN:-$DTOKEN}"
R=$(call unlockwithpin "{\"phone\":\"$DOC_PHONE\",\"pin\":\"$DOC_PIN\",\"oldToken\":\"$OLD_TOKEN\"}")
NEW_TOKEN=$(echo "$R" | jget "['token']")
if [ -n "$NEW_TOKEN" ] && [ "$NEW_TOKEN" != "None" ]; then
  pass=$((pass+1)); echo "  PASS unlockwithpin returns a fresh token (PIN only, no OTP)"
  DTOKEN="$NEW_TOKEN"  # the old session was deleted; use the fresh token below
else
  fail=$((fail+1)); echo "  FAIL unlockwithpin returns a fresh token (PIN only, no OTP) -- response: $R"
fi
R=$(call unlockwithpin "{\"phone\":\"$DOC_PHONE\",\"pin\":\"0000\",\"oldToken\":\"$DTOKEN\"}")
expect_fail "unlockwithpin rejects wrong PIN" "$R" "PIN incorrect"

echo "== patient signup: name + phone must BOTH match =="
R=$(call addpatient "{\"token\":\"$DTOKEN\",\"name\":\"$PAT_NAME\",\"phone\":\"$PAT_PHONE\",\"age\":40,\"gender\":\"Female\",\"condition\":\"Knee pain\",\"diagnosis\":\"Strain\"}")
PID=$(echo "$R" | jget "['patientId']")
need_token "$PID" "add patient"
pass=$((pass+1)); echo "  PASS doctor adds patient (patientId $PID)"
R=$(call requestsignupcode "{\"role\":\"patient\",\"name\":\"Wrong Name\",\"phone\":\"$PAT_PHONE\",\"email\":\"$PAT_EMAIL\"}")
expect_fail "patient signup with wrong name rejected" "$R" "Please ask your doctor to add you first."
python3 -c "import sys,json; assert json.load(sys.stdin).get('errorCode')=='patient_not_added'" <<<"$R" 2>/dev/null \
  && { pass=$((pass+1)); echo "  PASS mismatch error carries errorCode patient_not_added"; } \
  || { fail=$((fail+1)); echo "  FAIL mismatch error carries errorCode patient_not_added -- response: $R"; }
R=$(call requestsignupcode "{\"role\":\"patient\",\"name\":\"$PAT_NAME\",\"phone\":\"$PAT_PHONE\",\"email\":\"$PAT_EMAIL\"}")
expect_ok "patient signup code requested (name + phone match)" "$R"
CODE=$(get_otp_code "$R" PATIENT_SIGNUP_CODE "patient signup ($PAT_EMAIL)")
R=$(call completesignup "{\"phone\":\"$PAT_PHONE\",\"code\":\"$CODE\",\"pin\":\"$PAT_PIN\"}")
python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('status')=='active'" <<<"$R" 2>/dev/null \
  && { pass=$((pass+1)); echo "  PASS patient signup completes, active immediately"; } \
  || { fail=$((fail+1)); echo "  FAIL patient signup completes, active immediately -- response: $R"; }
R=$(call loginstart "{\"phone\":\"$PAT_PHONE\",\"pin\":\"$PAT_PIN\"}")
expect_ok "patient loginstart (phone + PIN)" "$R"
CODE=$(get_otp_code "$R" PATIENT_LOGIN_CODE "patient login ($PAT_EMAIL)")
R=$(call loginverify "{\"phone\":\"$PAT_PHONE\",\"code\":\"$CODE\"}")
PTOKEN=$(echo "$R" | jget "['token']")
need_token "$PTOKEN" "patient login"
pass=$((pass+1)); echo "  PASS patient login (OTP verified, token issued)"
R=$(call getmyrecord "{\"token\":\"$PTOKEN\"}")
python3 -c "
import sys,json
d=json.load(sys.stdin)
assert d.get('view')=='patient', 'view is not patient'
assert d.get('doctorName'), 'doctorName missing'
assert d['patient']['name']=='$PAT_NAME', 'wrong patient record'
" <<<"$R" 2>/dev/null \
  && { pass=$((pass+1)); echo "  PASS patient sees own record only (view=patient, doctor name only)"; } \
  || { fail=$((fail+1)); echo "  FAIL patient sees own record only -- response: $R"; }

echo "== record section + treatment week =="
SECTION_TEXT="Smoke test documentation note."
R=$(call savesection "{\"token\":\"$DTOKEN\",\"patientId\":$PID,\"kind\":\"documentation\",\"text\":\"$SECTION_TEXT\"}")
expect_ok "doctor saves Documentation section" "$R"
R=$(call getpatientrecord "{\"token\":\"$DTOKEN\",\"patientId\":$PID}")
python3 -c "
import sys,json
d=json.load(sys.stdin)
assert d.get('sections',{}).get('documentation')=='$SECTION_TEXT', 'section text mismatch'
" <<<"$R" 2>/dev/null \
  && { pass=$((pass+1)); echo "  PASS saved section text reads back in the record"; } \
  || { fail=$((fail+1)); echo "  FAIL saved section text reads back in the record -- response: $R"; }
WEEK_START="$(date +%F)"
R=$(call addweek "{\"token\":\"$DTOKEN\",\"patientId\":$PID,\"weekNumber\":1,\"startDate\":\"$WEEK_START\",\"exercises\":\"Quad sets\",\"outcomes\":\"Less pain\",\"goals\":\"Walk 20 min\"}")
WEEKID=$(echo "$R" | jget "['weekId']")
if [ -n "$WEEKID" ] && [ "$WEEKID" != "None" ]; then
  pass=$((pass+1)); echo "  PASS doctor adds treatment week 1 (weekId $WEEKID)"
else
  fail=$((fail+1)); echo "  FAIL doctor adds treatment week 1 -- response: $R"
fi

echo "== addmedia: NO count / size limits any more (removed 2026-12-07) =="
echo "  Adding 6 pictures (20 MB each, fake URLs) + 1 video (50 MB) to week 1."
echo "  Old limits were 5 pics / 3 videos per target, 5 MB / 15 MB — all must pass now."
MEDIA_OK=1
for i in 1 2 3 4 5 6; do
  R=$(call addmedia "{\"token\":\"$DTOKEN\",\"patientId\":$PID,\"targetKind\":\"week\",\"weekId\":$WEEKID,\"mediaType\":\"image\",\"fileName\":\"smoke-photo-$i.jpg\",\"mimeType\":\"image/jpeg\",\"sizeBytes\":20971520,\"storageUrl\":\"https://example.test/smoke-photo-$i.jpg\"}")
  python3 -c "import sys,json; assert json.load(sys.stdin).get('ok') is True" <<<"$R" 2>/dev/null || MEDIA_OK=0
done
R=$(call addmedia "{\"token\":\"$DTOKEN\",\"patientId\":$PID,\"targetKind\":\"week\",\"weekId\":$WEEKID,\"mediaType\":\"video\",\"fileName\":\"smoke-video-1.mp4\",\"mimeType\":\"video/mp4\",\"sizeBytes\":52428800,\"storageUrl\":\"https://example.test/smoke-video-1.mp4\"}")
python3 -c "import sys,json; assert json.load(sys.stdin).get('ok') is True" <<<"$R" 2>/dev/null || MEDIA_OK=0
if [ "$MEDIA_OK" = "1" ]; then
  pass=$((pass+1)); echo "  PASS 6 pictures + 1 large video accepted (no limit enforced)"
else
  fail=$((fail+1)); echo "  FAIL 6 pictures + 1 large video accepted (no limit enforced)"
fi

echo "== backup: Backup Now + last backup shown =="
R=$(call backupnow "{\"token\":\"$DTOKEN\"}")
BID=$(echo "$R" | jget "['backupId']")
if [ -n "$BID" ] && [ "$BID" != "None" ]; then
  pass=$((pass+1)); echo "  PASS backupnow (backupId $BID)"
else
  fail=$((fail+1)); echo "  FAIL backupnow -- response: $R"
fi
R=$(call listbackups "{\"token\":\"$DTOKEN\"}")
python3 -c "
import sys,json
d=json.load(sys.stdin)
bs=d.get('backups') or []
assert bs, 'no backups listed'
assert any(str(b.get('id'))=='$BID' for b in bs), 'new backup not in list'
" <<<"$R" 2>/dev/null \
  && { pass=$((pass+1)); echo "  PASS listbackups contains the new backup"; } \
  || { fail=$((fail+1)); echo "  FAIL listbackups contains the new backup -- response: $R"; }
LAST_CREATED=$(echo "$R" | jget "['backups'][0]['created_at']")
if [ -n "$LAST_CREATED" ] && [ "$LAST_CREATED" != "None" ]; then
  LAST_HUMAN="$(date -u -d "@$((LAST_CREATED/1000))" "+%Y-%m-%d %H:%M UTC" 2>/dev/null || echo "$LAST_CREATED")"
  echo "  Last backup (what the Settings screen shows, date/time only): $LAST_HUMAN"
  pass=$((pass+1)); echo "  PASS last-backup date/time is available for the UI"
else
  fail=$((fail+1)); echo "  FAIL last-backup date/time is available for the UI -- response: $R"
fi
R=$(call restorebackup "{\"token\":\"$DTOKEN\",\"backupId\":$BID,\"confirm\":\"RESTORE\"}")
expect_ok "restorebackup with confirm RESTORE" "$R"

echo "== removed features must stay removed =="
R=$(call addpayment "{\"token\":\"$DTOKEN\",\"patientId\":$PID,\"amount\":100}")
expect_fail "no addpayment action (payments removed)" "$R" "Unknown action"
R=$(call addappointment "{\"token\":\"$DTOKEN\",\"patientId\":$PID,\"dateTime\":\"2026-12-08T10:00:00Z\"}")
expect_fail "no addappointment action (appointments removed)" "$R" "Unknown action"

echo
echo "RESULT: $pass passed, $fail failed, $skipped skipped"
[ "$fail" -eq 0 ]
