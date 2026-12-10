#!/usr/bin/env bash
# Rehab Easy — frontend QA checker (Team 5, agent 5D)
#
# Re-runnable grep-based checker for public/ frontend rules.
#   Usage: bash scripts/qa/frontend-check.sh   (or ./scripts/qa/frontend-check.sh)
#   Exit 0 = all checks PASS. Exit 1 = any check FAIL.
#
# Missing file = FAIL with reason "not yet built" (the script never crashes
# on a missing file; it records the failure and moves on).
#
# Rules checked (from the 2026-12-07 evening change requests):
#   * greeting word is "Salam" (S-A-L-A-M), NEVER "Hello" as a greeting
#   * NO payment / appointment UI or API calls anywhere
#   * NO upload-limit text anywhere ("5 photos", "3 videos", "5 MB", "15 MB")
#   * NO "Picture Only" / "Photo Only" text; NO Upload button
#     (photo = round avatar + camera icon only, tap to upload)
#   * backup UI shows ONLY "Backup Now" + "Last backup" — NO Restore
#     button, NO Delete button, NO "Daily frequency" text
#   * 16 languages in i18n.js (en ur roman ar hi pa ps sd bn tr fa es fr de zh ru),
#     RTL for Urdu + Arabic
#   * ONLY Dark / Light themes (no Ocean / Forest / Plum / Sunset / Slate)
#   * Select Gender error sits below the field, left-aligned (.field-error)
#   * OTP auto-focus after email/code send (auth.js .focus() on OTP input)
#   * 1-hour session + PIN-only lock screen (unlockwithpin + lock screen)
#   * every screen registers as RE.screens.<name>
#
# NOTE on comment lines: rule statements in code comments (e.g. a header
# saying "NO payments, NO appointments anywhere", or the doc comment
# "Greeting word is always Salam — never Hello") are NOT UI and must not
# trip the forbidden-string checks. Forbidden-string greps therefore run
# on comment-stripped code (strip_comments removes /* */ blocks,
# including multi-line ones, and // comments, preserving line numbers).
#
# No API key, password, PIN, OTP or token appears in this script.

set -u
cd "$(dirname "$0")/../.." || exit 2
PUB="public"

PASS=0
FAIL=0

ok()   { PASS=$((PASS+1)); printf '[PASS] %s — %s\n' "$1" "$2"; }
bad()  { FAIL=$((FAIL+1)); printf '[FAIL] %s — %s\n' "$1" "$2"; }

# file_exists <path> <label>  — missing file is FAIL "not yet built", not a crash
file_exists() {
  if [ -f "$1" ]; then ok "$2 exists" "$1 present"; return 0;
  else bad "$2 exists" "$1 not yet built"; return 1; fi
}

# strip_comments — stdin -> stdout with /* ... */ block comments (including
# multi-line ones) and // line comments removed. Line numbers are preserved
# (comment-only lines become empty lines) so grep -n stays accurate.
# Caveat: // or /* inside a string literal would also be cut; the frontend
# has no such literals on lines carrying a checked word, and every hit is
# re-verified by hand before the report is written.
strip_comments() {
  awk '
    BEGIN { in_c = 0 }
    {
      line = $0; out = ""
      while (length(line) > 0) {
        if (in_c) {
          i = index(line, "*/")
          if (i == 0) { line = "" }
          else { line = substr(line, i + 2); in_c = 0 }
        } else {
          a = index(line, "//"); b = index(line, "/*")
          if (a == 0 && b == 0) { out = out line; line = "" }
          else if (b != 0 && (a == 0 || b < a)) { out = out substr(line, 1, b - 1); line = substr(line, b + 2); in_c = 1 }
          else { out = out substr(line, 1, a - 1); line = "" }
        }
      }
      print out
    }'
}

# code_lines <file...> — non-comment lines only, as "file:lineno:line"
code_lines() {
  for f in "$@"; do
    [ -f "$f" ] || continue
    strip_comments < "$f" | grep -n '' | sed "s|^|$f:|"
  done
}

echo "== Rehab Easy frontend checks =="
echo "public dir: $(pwd)/$PUB"
echo

# ---------- 1. Files exist ----------
for f in index.html styles.css i18n.js app.js auth.js doctor.js admin.js patient.js settings.js; do
  file_exists "$PUB/$f" "file $f"
done
echo

# ---------- 2. index.html loads scripts in order ----------
if [ -f "$PUB/index.html" ]; then
  order=$(grep -oE 'src="[^"]+\.js"' "$PUB/index.html" | tr '\n' ' ')
  case "$order" in
    *i18n.js*app.js*auth.js*doctor.js*admin.js*patient.js*settings.js*)
      ok "index.html script order" "$order" ;;
    *) bad "index.html script order" "got: $order" ;;
  esac
else
  bad "index.html script order" "index.html not yet built"
fi
echo

# ---------- 3. Screens register as RE.screens.<name> ----------
check_screens() { # $1=file $2=space-separated expected screen names
  local file="$1"; shift
  [ -f "$PUB/$file" ] || { for s in "$@"; do bad "screen $s in $file" "$file not yet built"; done; return; }
  for s in "$@"; do
    if grep -q "\.screens\.$s[[:space:]]*=" "$PUB/$file"; then
      ok "screen $s in $file" "RE.screens.$s registered"
    else
      bad "screen $s in $file" "no RE.screens.$s assignment in $file"
    fi
  done
}
# admin screens are fixed by spec; other modules must register >=1 screen
check_screens admin.js adminHome adminPanel doctorProfileAdmin loginActivity
for m in app auth doctor patient settings; do
  if [ -f "$PUB/$m.js" ]; then
    if grep -qE '\.screens\.[A-Za-z0-9_]+[[:space:]]*=' "$PUB/$m.js"; then
      names=$(grep -oE '\.screens\.[A-Za-z0-9_]+[[:space:]]*=' "$PUB/$m.js" | sed 's/[[:space:]]*=$//' | sort -u | tr '\n' ' ')
      ok "screens registered in $m.js" "$names"
    else
      bad "screens registered in $m.js" "no RE.screens.* assignment found"
    fi
  else
    bad "screens registered in $m.js" "$m.js not yet built"
  fi
done
echo

# ---------- 4. Greeting: "Salam", never "Hello" ----------
if [ -f "$PUB/i18n.js" ]; then
  salam_n=$(grep -c 'greeting: *"Salam' "$PUB/i18n.js" || true)
  if [ "$salam_n" -eq 16 ]; then ok "greeting Salam in all 16 languages" "$salam_n greeting keys use Salam"
  else bad "greeting Salam in all 16 languages" "only $salam_n greeting keys use Salam (expected 16)"; fi
  if code_lines "$PUB"/*.js "$PUB"/*.html "$PUB"/*.css 2>/dev/null | grep -qiE '\bhello\b'; then
    bad "no Hello greeting" "$(code_lines "$PUB"/*.js "$PUB"/*.html "$PUB"/*.css | grep -iE '\bhello\b' | head -3 | tr '\n' ';')"
  else
    ok "no Hello greeting" "no 'Hello' in non-comment code"
  fi
else
  bad "greeting Salam in all 16 languages" "i18n.js not yet built"
  bad "no Hello greeting" "i18n.js not yet built"
fi
echo

# ---------- 5. Forbidden strings absent (non-comment code, whole public/) ----------
forbidden() { # $1=label $2=grep -E pattern $3=files...
  local label="$1"; shift; local pat="$1"; shift
  local hits=""
  hits=$(code_lines "$@" 2>/dev/null | grep -iE "$pat" | head -5 | tr '\n' ';' || true)
  if [ -n "$hits" ]; then bad "$label" "$hits"; else ok "$label" "absent from non-comment code"; fi
}
if ls "$PUB"/* >/dev/null 2>&1; then
  forbidden 'no "5 photos" limit text'   '5 photos'      "$PUB"/*
  forbidden 'no "3 videos" limit text'   '3 videos'      "$PUB"/*
  forbidden 'no "5 MB" limit text'       '5 ?MB'         "$PUB"/*
  forbidden 'no "15 MB" limit text'      '15 ?MB'        "$PUB"/*
  forbidden 'no "Picture Only" text'     'Picture Only'  "$PUB"/*
  forbidden 'no "Photo Only" text'       'Photo Only'    "$PUB"/*
  forbidden 'no "Daily frequency" text'  'Daily frequency' "$PUB"/*
  forbidden 'no appointment UI/API'      'appointment'   "$PUB"/*
  forbidden 'no payment UI/API'          'payment'       "$PUB"/*
  # Upload button: a visible button labelled Upload. (Avatar tap-to-upload
  # uses a camera icon, not a button labelled Upload.)
  if code_lines "$PUB"/* 2>/dev/null | grep -qiE '>Upload<|"Upload"|'"'"'Upload'"'"''; then
    bad 'no Upload button' "$(code_lines "$PUB"/* | grep -iE '>Upload<|"Upload"|'"'"'Upload'"'"'' | head -3 | tr '\n' ';')"
  else
    ok 'no Upload button' 'no button labelled Upload'
  fi
  # Restore / Delete buttons in backup UI (settings.js). "restored" as an
  # activity-log event label (admin.js) is NOT a Restore button, so the
  # check uses a word boundary and targets settings.js only.
  if [ -f "$PUB/settings.js" ]; then
    if code_lines "$PUB/settings.js" | grep -qiE '\brestore\b'; then
      bad 'no Restore in backup UI (settings.js)' "$(code_lines "$PUB/settings.js" | grep -iE '\brestore\b' | head -3 | tr '\n' ';')"
    else ok 'no Restore in backup UI (settings.js)' 'no "restore" word in settings.js'; fi
    if code_lines "$PUB/settings.js" | grep -qiE 'restoreBackup|deleteBackup|"Restore Backup"|"Delete Backup"|Restore.*[Bb]ackup.*button|Delete.*[Bb]ackup.*button'; then
      bad 'no Restore/Delete backup buttons' "$(code_lines "$PUB/settings.js" | grep -iE 'restoreBackup|deleteBackup|"Restore Backup"|"Delete Backup"' | head -3 | tr '\n' ';')"
    else ok 'no Restore/Delete backup buttons' 'no restoreBackup/deleteBackup or "Restore/Delete Backup" label'; fi
  else
    bad 'no Restore in backup UI (settings.js)' 'settings.js not yet built'
    bad 'no Restore/Delete backup buttons' 'settings.js not yet built'
  fi
else
  bad 'forbidden strings' 'public/ is empty — nothing built yet'
fi
echo

# ---------- 6. Required strings present ----------
if [ -f "$PUB/i18n.js" ]; then
  for key in backupNow lastBackup; do
    if grep -q "$key" "$PUB/i18n.js"; then ok "i18n key $key" "present in i18n.js"; else bad "i18n key $key" "missing from i18n.js"; fi
  done
  # 16 language codes in RE.LANGUAGES and in RE.I18N
  missing=""
  for c in en ur roman ar hi pa ps sd bn tr fa es fr de zh ru; do
    grep -q "code: *\"$c\"" "$PUB/i18n.js" || missing="$missing $c(LANGUAGES)"
    grep -qE "^[[:space:]]*$c:[[:space:]]*\\{" "$PUB/i18n.js" || missing="$missing $c(I18N)"
  done
  if [ -z "$missing" ]; then ok "16 languages in i18n.js" "en ur roman ar hi pa ps sd bn tr fa es fr de zh ru — all in RE.LANGUAGES and RE.I18N"
  else bad "16 languages in i18n.js" "missing:$missing"; fi
  lang_n=$(grep -cE 'code: *"[a-z]+"' "$PUB/i18n.js" || true)
  if [ "$lang_n" -eq 16 ]; then ok "RE.LANGUAGES count = 16" "$lang_n entries"
  else bad "RE.LANGUAGES count = 16" "found $lang_n entries"; fi
  # RTL for Urdu + Arabic
  if grep -q 'RTL_LANGS.*\bur\b.*\bar\b\|RTL_LANGS.*\bar\b.*\bur\b' "$PUB/i18n.js"; then
    ok "RTL for Urdu + Arabic" "$(grep -o 'RTL_LANGS *= *\[[^]]*\]' "$PUB/i18n.js")"
  else bad "RTL for Urdu + Arabic" "RE.RTL_LANGS does not list both ur and ar"; fi
else
  bad "i18n keys backupNow/lastBackup" "i18n.js not yet built"
  bad "16 languages in i18n.js" "i18n.js not yet built"
  bad "RE.LANGUAGES count = 16" "i18n.js not yet built"
  bad "RTL for Urdu + Arabic" "i18n.js not yet built"
fi
# "Salam" greeting rendered in admin home
if [ -f "$PUB/admin.js" ]; then
  grep -q 'Salam' "$PUB/admin.js" && ok '"Salam" greeting in admin.js' "adminHome renders Salam" || bad '"Salam" greeting in admin.js' "no Salam in admin.js"
else bad '"Salam" greeting in admin.js' "admin.js not yet built"; fi
echo

# ---------- 7. Themes: Dark / Light only ----------
if [ -f "$PUB/styles.css" ]; then
  if grep -q '\[data-theme="dark"\]' "$PUB/styles.css" && grep -q '\[data-theme="light"\]' "$PUB/styles.css"; then
    ok "dark + light themes in styles.css" "both [data-theme=dark] and [data-theme=light] present"
  else bad "dark + light themes in styles.css" "one of dark/light theme blocks missing"; fi
  if code_lines "$PUB/styles.css" | grep -qiE '\b(ocean|forest|plum|sunset|slate)\b'; then
    bad "no extra themes (Ocean/Forest/Plum/Sunset/Slate)" "$(code_lines "$PUB/styles.css" | grep -inE '\b(ocean|forest|plum|sunset|slate)\b' | head -3 | tr '\n' ';')"
  else ok "no extra themes (Ocean/Forest/Plum/Sunset/Slate)" "none of those theme names in styles.css"; fi
  # Gender error: .field-error must exist and sit below the field, left-aligned
  if grep -q '\.field-error' "$PUB/styles.css"; then
    block=$(sed -n '/\.field-error[[:space:]]*{/,/}/p' "$PUB/styles.css")
    if printf '%s' "$block" | grep -qiE 'text-align:[[:space:]]*right|float:[[:space:]]*right|right:[[:space:]]*0'; then
      bad "gender error below field, left-aligned" ".field-error block is right-aligned: $block"
    else
      ok "gender error below field, left-aligned" ".field-error present; no right alignment in its block (default left, follows the field)"
    fi
  else bad "gender error below field, left-aligned" "no .field-error rule in styles.css"; fi
else
  bad "dark + light themes in styles.css" "styles.css not yet built"
  bad "no extra themes (Ocean/Forest/Plum/Sunset/Slate)" "styles.css not yet built"
  bad "gender error below field, left-aligned" "styles.css not yet built"
fi
echo

# ---------- 8. OTP auto-focus after send (auth.js) ----------
if [ -f "$PUB/auth.js" ]; then
  if grep -q '\.focus()' "$PUB/auth.js"; then
    ok "OTP auto-focus in auth.js" "$(grep -n '\.focus()' "$PUB/auth.js" | head -3 | tr '\n' ';')"
  else bad "OTP auto-focus in auth.js" "no .focus() call in auth.js"; fi
  # Specific: mountOtp's setSent() (called after every code send) must move
  # focus to the first OTP box.
  if grep -A6 'setSent: function' "$PUB/auth.js" | grep -q 'apiObj.focus()'; then
    ok "OTP focus after code sent (setSent -> focus)" "auth.js setSent() calls apiObj.focus(); invoked by login/signup/forgot/adminSetup send flows"
  else
    bad "OTP focus after code sent (setSent -> focus)" "setSent() in auth.js does not call focus()"
  fi
else
  bad "OTP auto-focus in auth.js" "auth.js not yet built"
  bad "OTP focus after code sent (setSent -> focus)" "auth.js not yet built"
fi
echo

# ---------- 9. 1-hour session + PIN-only lock screen ----------
for f in auth.js app.js; do :; done
lock_found=""
for f in "$PUB"/auth.js "$PUB"/app.js; do
  [ -f "$f" ] || continue
  if grep -qi 'unlockwithpin' "$f"; then lock_found="$lock_found $f:unlockwithpin"; fi
done
if [ -n "$lock_found" ]; then ok "unlockwithpin used" "$lock_found"
else bad "unlockwithpin used" "no unlockwithpin in auth.js or app.js (one or both not yet built?)"; fi
# lock screen code present (screen named lock / showLock / pin-row usage)
lock_screen=""
for f in "$PUB"/auth.js "$PUB"/app.js; do
  [ -f "$f" ] || continue
  if grep -qiE 'screens\.lock|showLock|lockScreen|pin-row' "$f"; then lock_screen="$lock_screen $(basename "$f")"; fi
done
if [ -n "$lock_screen" ]; then ok "lock screen code present" "in:$lock_screen"
else bad "lock screen code present" "no lock screen / showLock / pin-row in auth.js or app.js"; fi
# 1-hour session constant (3600000 ms, 60*60*1000, or 3600 s)
sess=""
for f in "$PUB"/auth.js "$PUB"/app.js; do
  [ -f "$f" ] || continue
  if grep -qE '3600000|60[[:space:]]*\*[[:space:]]*60[[:space:]]*\*[[:space:]]*1000|3600[[:space:]]*\*[[:space:]]*1000|SESSION.*HOUR|1[[:space:]]*hour' "$f"; then sess="$sess $(basename "$f")"; fi
done
if [ -n "$sess" ]; then ok "1-hour session" "1-hour constant in:$sess"
else bad "1-hour session" "no 1-hour (3600000 / 60*60*1000) constant in auth.js or app.js"; fi
echo

# ---------- 10. No obvious secret literals in public/ ----------
if code_lines "$PUB"/* 2>/dev/null | grep -qiE 'api[_-]?key[[:space:]]*[:=][[:space:]]*["'"'"'][A-Za-z0-9]{8,}|sk-[A-Za-z0-9]{8,}|Bearer[[:space:]]+[A-Za-z0-9._-]{16,}'; then
  bad "no secret literals in public/" "$(code_lines "$PUB"/* | grep -iE 'api[_-]?key|sk-|Bearer' | head -3 | tr '\n' ';')"
else
  ok "no secret literals in public/" "no apiKey / sk- / Bearer literal found"
fi
echo

echo "== Result: $PASS PASS, $FAIL FAIL =="
[ "$FAIL" -eq 0 ]
