#!/usr/bin/env bash
# Rehab Easy — frontend integration check (T3). READ-ONLY: tests only, edits nothing
# in public/ or any pack file. Re-runnable: ./frontend-integration-check.sh
# Usage: bash scripts/qa/frontend-integration-check.sh [port]
# Exit 0 = all non-pending checks pass; 1 = any FAIL. No secrets are read/written.
set -u
PUB="$(cd "$(dirname "$0")/../../public" && pwd)"
PORT="${1:-18124}"
PASS=0; FAIL=0; PEND=0
ok()   { PASS=$((PASS+1)); echo "PASS: $1"; }
bad()  { FAIL=$((FAIL+1)); echo "FAIL: $1"; }
pend() { PEND=$((PEND+1)); echo "PENDING: $1"; }
chk() { # chk "label" <command...>
  local label="$1"; shift
  if "$@" >/dev/null 2>&1; then ok "$label"; else bad "$label"; fi
}

echo "== 1. files exist =="
for f in index.html styles.css app.js auth.js doctor.js admin.js patient.js settings.js i18n.js; do
  [ -f "$PUB/$f" ] && ok "exists $f" || bad "exists $f"
done

echo "== 2. node --check =="
for f in "$PUB"/*.js; do
  node --check "$f" >/dev/null 2>&1 && ok "node --check $(basename "$f")" || bad "node --check $(basename "$f")"
done

echo "== 3. index.html script order (i18n, app, auth, doctor, admin, patient, settings) =="
ORDER=$(grep -o 'src="[^"]*\.js"' "$PUB/index.html" | tr '\n' ' ')
[ "$ORDER" = 'src="i18n.js" src="app.js" src="auth.js" src="doctor.js" src="admin.js" src="patient.js" src="settings.js" ' ] \
  && ok "script order: $ORDER" || bad "script order: $ORDER"

echo "== 4. serve + curl =="
python3 -m http.server "$PORT" --directory "$PUB" >/tmp/t3-qa-server.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
sleep 1
for p in / /index.html /styles.css /i18n.js /app.js /auth.js /doctor.js /admin.js /patient.js /settings.js; do
  CODE=$(curl -s -m 5 -o /dev/null -w "%{http_code}" "http://127.0.0.1:$PORT$p")
  [ "$CODE" = "200" ] && ok "GET $p -> 200" || bad "GET $p -> $CODE"
done
kill $SRV 2>/dev/null; trap - EXIT

echo "== 5. screen registry (node stub load, all files in order) =="
STUB=$(mktemp /tmp/t3-registry-XXXXXX.js)
cat > "$STUB" <<'EOF'
const fs=require('fs'),vm=require('vm');
const dir=process.argv[2]+'/';
function el(){return{style:{},classList:{add(){},remove(){},toggle(){},contains(){return false}},setAttribute(){},getAttribute(){return null},addEventListener(){},appendChild(){},removeChild(){},querySelector(){return null},querySelectorAll(){return[]},closest(){return null},focus(){},click(){},innerHTML:'',textContent:'',value:'',disabled:false,hidden:false,parentNode:null,dataset:{},className:''};}
const store={};
const sb={console,setTimeout,clearTimeout,setInterval,clearInterval,Promise,JSON,Math,Date,RegExp,Error,Object,Array,String,Number,Boolean,FileReader:function(){},Image:function(){},FormData:function(){},fetch:async()=>({json:async()=>({ok:false})}),localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=String(v)},removeItem:k=>{delete store[k]}},sessionStorage:{getItem:()=>null,setItem(){},removeItem(){}},navigator:{language:'en'}};
sb.window=sb; sb.self=sb; sb.globalThis=sb;
sb.document={getElementById:()=>null,createElement:()=>el(),querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){},documentElement:el(),body:el(),head:el(),title:''};
sb.location={href:'http://localhost/',pathname:'/'}; sb.history={pushState(){},replaceState(){}};
sb.window.addEventListener=()=>{}; // RE.boot() registers a focus listener
vm.createContext(sb);
for(const f of ['i18n.js','app.js','auth.js','doctor.js','admin.js','patient.js','settings.js'])
  vm.runInContext(fs.readFileSync(dir+f,'utf8'),sb,{filename:f});
const RE=sb.window.RE;
const need=['welcome','login','signup','forgotPin','lock','pending','adminSetup','doctorHome','patients','addPatient','patientDetail','sectionEdit','weekDetail','weekForm','doctorProfile','adminHome','adminPanel','doctorProfileAdmin','loginActivity','myRecord','patientProfile','settings'];
const keys=Object.keys(RE.screens||{});
const missing=need.filter(s=>!keys.includes(s));
console.log('SCREENS='+keys.sort().join(','));
console.log('LANGS='+Object.keys(RE.I18N||{}).join(','));
console.log('RTL='+JSON.stringify(RE.RTL_LANGS||[]));
if(missing.length){console.log('MISSING='+missing.join(','));process.exit(1);}
process.exit(0); // RE.boot() may leave timers running; registry is already printed
EOF
REG=$(node "$STUB" "$PUB" 2>/dev/null); echo "$REG"
echo "$REG" | grep -q '^MISSING=' && bad "screen registry (see MISSING above)" || ok "screen registry: all 22 required screens"
echo "$REG" | grep -q '^LANGS=en,ur,roman,ar,hi,pa,ps,sd,bn,tr,fa,es,fr,de,zh,ru$' \
  && ok "i18n: all 16 language codes" || bad "i18n: 16 language codes"
echo "$REG" | grep -q 'RTL=\["ur","ar","fa"\]' && ok "RTL langs ur/ar/fa" || bad "RTL langs"
rm -f "$STUB"

echo "== 6. forbidden strings (must be ABSENT from UI code; comment-only hits noted) =="
# Strip /* */ block comments and // line comments into a temp copy first, so
# comments that state the ban (e.g. app.js header "never Hello") cannot
# false-positive. String literals / rendered UI text survive stripping.
STRIP=$(mktemp -d /tmp/t3-strip-XXXXXX)
python3 - "$PUB" "$STRIP" <<'PYEOF'
import re, sys, os
src, dst = sys.argv[1], sys.argv[2]
for f in os.listdir(src):
    p = os.path.join(src, f)
    if not os.path.isfile(p): continue
    s = open(p, encoding='utf-8', errors='ignore').read()
    s = re.sub(r'/\*.*?\*/', ' ', s, flags=re.S)   # block comments
    s = re.sub(r'(?m)^\s*//.*$', ' ', s)            # full-line // comments
    open(os.path.join(dst, f), 'w', encoding='utf-8').write(s)
PYEOF
# Literal forbidden limit texts must be zero anywhere (note: "1.5 MB" in a
# comment contains "5 MB" as a substring — exclude that known form).
for pat in "5 photos" "3 videos" "5 MB" "15 MB" "Picture Only" "Photo Only" "Daily frequency"; do
  HITS=$(grep -r -- "$pat" "$PUB" | grep -v "1.5 MB" || true)
  if [ -n "$HITS" ]; then bad "forbidden text present: $pat"; else ok "absent: $pat"; fi
done
# "Hello" / "appointment" / "payment" / theme names: only allowed inside
# comments stating the ban — check the comment-stripped copy.
for pat in "Hello" "appointment" "payment" "Ocean" "Forest" "Plum" "Sunset"; do
  if grep -rqi -- "$pat" "$STRIP"; then bad "non-comment occurrence: $pat"; else ok "only-in-comments (or absent): $pat"; fi
done
# Size-limit enforcement anywhere (not just the literal "5 MB" text).
if grep -rn "photoTooLarge\|too large to save\|dataUrl.length >" "$PUB" | grep -q .; then
  bad "size-limit enforcement present (patient.js photoTooLarge / dataUrl cap)"
else ok "no size-limit enforcement"; fi
# "Upload" as visible button text (aria-labels / code identifiers excluded).
if grep -rni -- ">Upload<\|Upload photo\|Upload button" "$PUB" | grep -q .; then
  bad "visible Upload button text present"; else ok "no visible Upload button text"; fi
# Roman Urdu code must be identical everywhere ('roman' in i18n.js).
if grep -rq "ur-rom" "$PUB"; then bad "Roman Urdu code mismatch: 'ur-rom' found (i18n uses 'roman')"; else ok "Roman Urdu code consistent ('roman')"; fi
# Admin Profile screen must exist: bottom nav shows Profile for admin role.
if grep -q "screens.adminProfile\|screens\['adminProfile'\]" "$PUB"/*.js; then ok "adminProfile screen registered"; else bad "adminProfile screen MISSING (admin nav has a Profile tab)"; fi

echo "== 7. required strings present =="
for pat in "Salam" "unlockwithpin" "Last backup" "Backup Now"; do
  grep -rqi -- "$pat" "$PUB" && ok "present: $pat" || bad "missing: $pat"
done
grep -q "apiObj.focus(); // auto-focus" "$PUB/auth.js" && ok "OTP auto-focus on code send (auth.js setSent)" || bad "OTP auto-focus on code send"
grep -q "re-pin-otp" "$PUB/settings.js" && grep -q "if (otp) otp.focus();" "$PUB/settings.js" \
  && ok "OTP auto-focus in settings change-PIN" || bad "OTP auto-focus in settings change-PIN"
grep -q "RE.screens.lock" "$PUB/app.js" && grep -q "screens.lock = screenLock" "$PUB/auth.js" \
  && ok "lock screen present (app.js + auth.js)" || bad "lock screen present"
# Settings backup section: Backup Now + Last backup only — check the
# comment-stripped copy so the "no Restore/Delete" comment cannot trip it.
if grep -qi "restore\|delete" "$STRIP/settings.js" | grep -q "re-backup" 2>/dev/null; then bad "settings backup section mentions Restore/Delete"; fi
if grep -q "re-backup-now" "$STRIP/settings.js" && grep -q "re-last-backup" "$STRIP/settings.js" \
   && ! grep -qi "re-backup-restore\|re-backup-delete\|restorebackup\|deletebackup" "$STRIP/settings.js"; then
  ok "settings backup: Backup Now + Last backup only"
else
  bad "settings backup section mentions Restore/Delete"
fi
rm -rf "$STRIP"

echo "== 8. manual / not verifiable here =="
pend "live browser render + tap-through (no live browser in this subagent)"
pend "unlockwithpin call shape for settings change-PIN step 1 ({pin} only) vs DESIGN §5 {phone,pin,oldToken} — needs backend-team confirmation"

echo
echo "RESULT: PASS=$PASS FAIL=$FAIL PENDING=$PEND"
[ "$FAIL" -eq 0 ]
