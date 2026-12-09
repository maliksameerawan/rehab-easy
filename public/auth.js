/* Rehab Easy — auth screens (public/auth.js)
 * Owns ONLY the auth screens: welcome, login, signup, forgotPin,
 * lock (PIN-only re-entry), pending, adminSetup + a reusable OTP box.
 * Uses the shell global RE when present:
 *   RE.api(action, body)  RE.go(screen, params)  RE.t(key)
 *   RE.toast(msg)  RE.state  RE.renderNav(role)  RE.setTheme()
 * Falls back to plain fetch() against POST /api/<action> when RE.api
 * is not available, so this file also works standalone.
 * No secrets of any kind are stored or written here. PINs live only in
 * memory for the duration of a flow; tokens live in localStorage.
 * Backend contract: DESIGN.md §5 + src/index.js (action names, fields,
 * specific error strings). OTP responses carry { emailed, testCode? }.
 */
(function () {
  'use strict';

  var WA_NUMBER = '923394126983';          // +92 339 4126983 (owner/Admin)
  var WA_DISPLAY = '+92 339 4126983';
  var ADMIN_EMAIL = 'rehabeasyapp@gmail.com';
  var SESSION_MS = 60 * 60 * 1000;         // 1-hour client session
  var LS_TOKEN = 're_token';
  var LS_USER = 're_user';
  var LS_EXPIRES = 're_token_expires_at';
  var LS_PHONE = 're_phone';
  var LS_LANG = 're_lang';
  var LS_SPLASH = 're_splash_done';

  var LANGUAGES = [
    ['en', 'English'], ['ur', 'Urdu'], ['roman', 'Roman Urdu'],
    ['ar', 'Arabic'], ['hi', 'Hindi'], ['pa', 'Punjabi'],
    ['ps', 'Pashto'], ['sd', 'Sindhi'], ['bn', 'Bengali'],
    ['tr', 'Turkish'], ['fa', 'Persian'], ['es', 'Spanish'],
    ['fr', 'French'], ['de', 'German'], ['zh', 'Chinese'], ['ru', 'Russian']
  ];

  // Country list: dial code + ISO code (flag served as an image, never emoji)
  var COUNTRIES = [
    ['pk', '+92', 'Pakistan'], ['in', '+91', 'India'], ['bd', '+880', 'Bangladesh'],
    ['af', '+93', 'Afghanistan'], ['np', '+977', 'Nepal'], ['lk', '+94', 'Sri Lanka'],
    ['ae', '+971', 'UAE'], ['sa', '+966', 'Saudi Arabia'], ['qa', '+974', 'Qatar'],
    ['kw', '+965', 'Kuwait'], ['om', '+968', 'Oman'], ['bh', '+973', 'Bahrain'],
    ['us', '+1', 'United States'], ['ca', '+1', 'Canada'], ['gb', '+44', 'United Kingdom'],
    ['au', '+61', 'Australia'], ['my', '+60', 'Malaysia'], ['id', '+62', 'Indonesia'],
    ['tr', '+90', 'Turkey'], ['ir', '+98', 'Iran']
  ];

  var EN = {
    welcome: 'Welcome', appTag: 'For Doctors & Physiotherapists',
    login: 'Login', signup: 'Sign Up', chooseLanguage: 'Choose Language',
    queries: 'Queries', back: 'Back', backToLogin: 'Back to Login',
    phone: 'Phone Number', enterPhone: 'Enter your phone number',
    pin: 'PIN', enterPin: 'Enter your PIN',
    createPin: 'Create PIN', enterCreatePin: 'Enter a 4 to 8 digit PIN',
    confirmPin: 'Confirm PIN', enterConfirmPin: 'Enter your PIN again',
    forgotPin: 'Forgot Password?', name: 'Full Name', enterName: 'Enter your full name',
    email: 'Email', enterEmail: 'Enter your email',
    enterOtp: 'Enter OTP', otpSent: 'OTP sent to your email and phone number.',
    testOnly: 'Test Only', resend: 'Resend Code', editDetails: 'Edit details',
    verify: 'Verify', continueBtn: 'Continue', createAccount: 'Create Account',
    saveNewPin: 'Save New PIN', unlock: 'Unlock',
    loginOtpInstead: 'Login with OTP instead',
    patientSub: 'Ask your doctor to add you first.',
    notAdded: 'Please ask your doctor to add you first.',
    pendingTitle: 'Waiting for Approval',
    pendingText: 'Your account is waiting for Admin approval. You can log in after approval.',
    adminTitle: 'Admin Account', enterPinTitle: 'Enter your PIN',
    codeExpired: 'This code has expired. Please request a new code.',
    codeExpiresIn: 'Code expires in', networkError: 'Network error. Please check your connection and try again.',
    pinMismatch: 'PINs do not match. Please enter the same PIN twice.',
    pinInvalid: 'PIN must be 4 to 8 digits.',
    nameRequired: 'Please enter your full name.',
    phoneRequired: 'Please enter a valid phone number.',
    emailRequired: 'Please enter a valid email.',
    codeRequired: 'Please enter the 6-digit code.',
    detailsIncomplete: 'Please complete your details first.',
    accountReady: 'Your account is ready. You can log in now.',
    pinChanged: 'Your PIN was changed. Please log in with the new PIN.',
    langSaved: 'Language saved.', whatsappAdmin: 'WhatsApp Admin', emailAdmin: 'Email Admin'
  };

  function RE() { return window.RE || {}; }
  function t(k) {
    try {
      var r = RE();
      if (typeof r.t === 'function') { var v = r.t(k); if (typeof v === 'string' && v && v !== k) return v; }
    } catch (e) { /* use English fallback */ }
    return EN[k] || k;
  }
  function $(id) { return document.getElementById(id); }
  function appEl() { return document.getElementById('app'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg) {
    try { if (typeof RE().toast === 'function') { RE().toast(msg); return; } } catch (e) {}
    window.alert(msg);
  }
  function go(screen, params) {
    try { if (typeof RE().go === 'function') { RE().go(screen, params); return; } } catch (e) {}
    // Standalone fallback: render the screen directly if registered.
    if (RE().screens && typeof RE().screens[screen] === 'function') RE().screens[screen](params || {});
  }
  function setState(patch) {
    try { var r = RE(); if (r.state && typeof r.state === 'object') Object.assign(r.state, patch); } catch (e) {}
  }
  function renderNav(role) {
    try { if (typeof RE().renderNav === 'function') RE().renderNav(role); } catch (e) {}
  }

  // ---- API -------------------------------------------------------------
  function api(action, body) {
    var r = RE();
    var p;
    if (typeof r.api === 'function') {
      try { p = Promise.resolve(r.api(action, body || {})); }
      catch (e) { p = Promise.reject(e); }
    } else {
      p = fetch('/api/' + action, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      }).then(function (res) { return res.json(); });
    }
    return p.then(function (d) {
      if (d && typeof d === 'object') return d;
      return { ok: false, error: t('networkError') };
    }).catch(function (err) {
      // RE.api THROWS on { ok:false }: the Error carries the server's
      // specific message verbatim (err.message) plus the full body in
      // err.data ({ error, errorCode?, locked? }). Preserve all of it —
      // swallowing it as a generic "network error" would hide the
      // tries-left / lock / not-added messages the screens must show.
      if (err && err.data && typeof err.data === 'object') {
        return {
          ok: false,
          error: err.data.error || err.message || t('networkError'),
          errorCode: err.data.errorCode,
          locked: err.data.locked,
          status: err.status
        };
      }
      if (err && err.message) return { ok: false, error: err.message, status: err.status };
      return { ok: false, error: t('networkError') };
    });
  }

  // ---- session (localStorage; token only, never a PIN) ------------------
  function saveSession(token, user) {
    try {
      localStorage.setItem(LS_TOKEN, token);
      localStorage.setItem(LS_USER, JSON.stringify(user || null));
      localStorage.setItem(LS_EXPIRES, String(Date.now() + SESSION_MS));
      if (user && user.phone) localStorage.setItem(LS_PHONE, user.phone);
    } catch (e) {}
    // Role as well as token+user: RE.go/RE.renderNav/RE.resolveScreen
    // read RE.state.role to pick the Home/Profile tabs. Without it the
    // role stays null after a fresh login, the nav falls back to doctor
    // tabs, and tapping Home resolves the unregistered plain "home"
    // screen -> router falls back to welcome (looks like a logout).
    setState({ token: token, user: user || null, role: (user && user.role) ? user.role : null });
    // Sync to the SHELL session store too (rehab-easy-session): the
    // shell boots from that key, so without this a reload after login
    // would drop the session (and the PIN-only lock screen with it)
    // even though re_token exists. RE.saveSession no-ops when no token
    // is set, and setState above already set it.
    try { if (typeof RE().saveSession === 'function') RE().saveSession(); } catch (e) {}
  }
  function storedToken() { try { return localStorage.getItem(LS_TOKEN) || ''; } catch (e) { return ''; } }
  function storedPhone() { try { return localStorage.getItem(LS_PHONE) || ''; } catch (e) { return ''; } }
  function storedUser() {
    try { return JSON.parse(localStorage.getItem(LS_USER) || 'null'); } catch (e) { return null; }
  }
  function refreshSessionExpiry() {
    try { localStorage.setItem(LS_EXPIRES, String(Date.now() + SESSION_MS)); } catch (e) {}
  }
  function goHome(user) {
    var role = (user && user.role) || (storedUser() && storedUser().role) || '';
    renderNav(role);
    var screens = (RE().screens) || {};
    var cands = role === 'doctor' ? ['home', 'doctorHome']
      : role === 'patient' ? ['home', 'patientHome']
      : role === 'admin' ? ['home', 'adminHome'] : ['home'];
    for (var i = 0; i < cands.length; i++) if (screens[cands[i]]) { go(cands[i]); return; }
    go('home');
  }

  // ---- phone normalisation (mirrors server normalizePhone) ------------
  function normPhone(raw, dial) {
    var p = String(raw || '').trim().replace(/[\s\-()]/g, '');
    if (!p) return '';
    if (p.charAt(0) === '+') return p;
    if (p.indexOf('00') === 0) return '+' + p.slice(2);
    dial = dial || '+92';
    if (p.charAt(0) === '0') return dial + p.slice(1);
    if (/^\d+$/.test(p)) return dial + p;
    return '+' + p;
  }
  function phoneDigits(p) { return String(p || '').replace(/\D/g, ''); }

  // ---- field errors -----------------------------------------------------
  function setErr(id, msg) { var e = $(id); if (e) e.textContent = msg || ''; }
  function clearErrs() {
    Array.prototype.forEach.call(document.querySelectorAll('.re-err'), function (e) { e.textContent = ''; });
  }
  // Route a server error to the field it belongs to. PIN errors -> PIN field,
  // unregistered phone -> phone field, account-status errors -> phone field.
  function routeError(err, map) {
    var msg = String((err && err.error) || err || '');
    if (!msg) return;
    if (/PIN incorrect|Too many wrong PINs|PIN must/i.test(msg) && map.pin) { setErr(map.pin, msg); return; }
    if (/code|OTP/i.test(msg) && map.code) { setErr(map.code, msg); return; }
    if (map.phone) setErr(map.phone, msg);
    else if (map.form) setErr(map.form, msg);
  }

  // ---- styles (injected once; no entrance animations anywhere) ---------
  var STYLE_ID = 're-auth-style';
  function ensureStyle() {
    if ($(STYLE_ID)) return;
    var css =
      '.re-auth{max-width:480px;margin:0 auto;padding:24px 20px 32px;color:#0f172a;font-family:inherit}' +
      '.re-auth *{box-sizing:border-box}' +
      '.re-card{background:#fff;border:1px solid #e2e8f0;border-radius:28px;padding:24px;box-shadow:0 10px 30px rgba(15,23,42,.08)}' +
      '.re-logo{width:84px;height:84px;margin:8px auto 12px;border-radius:24px;background:linear-gradient(135deg,#1e40af,#2563eb 45%,#7c3aed);display:flex;align-items:center;justify-content:center;box-shadow:0 10px 24px rgba(37,99,235,.35)}' +
      '.re-logo svg{width:56px;height:56px}' +
      '.re-appname{text-align:center;font-size:28px;font-weight:800;letter-spacing:.2px;color:#0f172a;margin:0}' +
      '.re-apptag{text-align:center;color:#64748b;font-size:14px;margin:6px 0 0}' +
      '.re-h{font-size:24px;font-weight:800;margin:28px 0 4px;color:#0f172a}' +
      '.re-sub{color:#64748b;font-size:14px;margin:0 0 20px}' +
      '.re-btn{display:block;width:100%;min-height:48px;border:0;border-radius:14px;font-size:16px;font-weight:700;cursor:pointer;text-align:center;padding:12px 16px;text-decoration:none}' +
      '.re-btn-primary{background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;box-shadow:0 8px 20px rgba(124,58,237,.30)}' +
      '.re-btn-primary:disabled{opacity:.6;cursor:default}' +
      '.re-btn-ghost{background:#fff;color:#1e40af;border:1px solid #c7d2fe}' +
      '.re-btn-link{background:none;border:0;color:#2563eb;font-size:14px;font-weight:600;cursor:pointer;padding:8px 4px}' +
      '.re-field{margin-bottom:16px}' +
      '.re-label{display:block;font-size:13px;font-weight:600;color:#334155;margin-bottom:6px}' +
      '.re-input{width:100%;min-height:48px;border:1px solid #cbd5e1;border-radius:12px;padding:12px 14px;font-size:16px;background:#fff;color:#0f172a;outline:none}' +
      '.re-input:focus{border-color:#2563eb;box-shadow:0 0 0 3px rgba(37,99,235,.15)}' +
      '.re-input::placeholder{color:#94a3b8}' +
      '.re-err{color:#dc2626;font-size:13px;min-height:18px;margin-top:5px}' +
      '.re-phone-row{display:flex;gap:8px;align-items:stretch}' +
      '.re-flag{flex:0 0 auto;width:52px;min-height:48px;border:1px solid #cbd5e1;border-radius:12px;background:#fff;display:flex;align-items:center;justify-content:center;overflow:hidden}' +
      '.re-flag img{width:30px;height:22px;object-fit:cover;border-radius:3px;display:block}' +
      '.re-cc{flex:0 0 96px;min-height:48px;border:1px solid #cbd5e1;border-radius:12px;background:#fff;color:#0f172a;font-size:15px;padding:0 6px;outline:none}' +
      '.re-otp-row{display:flex;gap:8px;justify-content:center;margin:14px 0 6px}' +
      '.re-otp-box{width:46px;height:54px;text-align:center;font-size:22px;font-weight:700;border:1px solid #cbd5e1;border-radius:12px;background:#fff;color:#0f172a;outline:none}' +
      '.re-otp-box:focus{border-color:#2563eb;box-shadow:0 0 0 3px rgba(37,99,235,.15)}' +
      '.re-testbox{background:#fef3c7;border:1px solid #f59e0b;color:#92400e;border-radius:12px;padding:12px 14px;margin:12px 0;font-size:14px}' +
      '.re-testbox b{font-size:18px;letter-spacing:3px}' +
      '.re-testtag{display:inline-block;background:#f59e0b;color:#fff;font-size:11px;font-weight:800;border-radius:6px;padding:2px 8px;margin-bottom:6px;letter-spacing:.5px}' +
      '.re-otp-line{color:#64748b;font-size:14px;text-align:center;margin:8px 0}' +
      '.re-otp-meta{display:flex;justify-content:space-between;align-items:center;margin-top:10px;gap:8px;flex-wrap:wrap}' +
      '.re-count{color:#64748b;font-size:13px}' +
      '.re-choice{display:block;width:100%;text-align:left;background:#fff;border:1px solid #cbd5e1;border-radius:16px;padding:18px;margin-bottom:12px;cursor:pointer}' +
      '.re-choice b{font-size:17px;color:#0f172a;display:block}' +
      '.re-choice span{color:#64748b;font-size:13px;display:block;margin-top:4px}' +
      '.re-choice:hover,.re-choice:focus{border-color:#2563eb;box-shadow:0 0 0 3px rgba(37,99,235,.12);outline:none}' +
      '.re-footer{text-align:center;color:#94a3b8;font-size:13px;margin-top:28px}' +
      '.re-row-between{display:flex;justify-content:space-between;align-items:center;gap:8px}' +
      '.re-center{text-align:center}' +
      '.re-muted{color:#64748b;font-size:14px}' +
      '.re-lang-list{display:flex;flex-direction:column;gap:6px;max-height:60vh;overflow:auto}' +
      '.re-lang-item{display:flex;justify-content:space-between;align-items:center;width:100%;text-align:left;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;font-size:15px;cursor:pointer;color:#0f172a}' +
      '.re-lang-item.sel{border-color:#2563eb;background:#eff6ff;font-weight:700}' +
      '.re-overlay{position:fixed;inset:0;background:rgba(15,23,42,.55);display:flex;align-items:flex-end;justify-content:center;z-index:9999}' +
      '.re-sheet{background:#fff;border-radius:24px 24px 0 0;width:100%;max-width:480px;padding:20px;max-height:80vh;overflow:auto}' +
      '.re-sheet h3{margin:0 0 14px;font-size:18px;color:#0f172a}' +
      '.re-contact{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:#f8fafc;border:1px solid #e2e8f0;border-radius:14px;padding:14px;margin-bottom:10px;cursor:pointer;color:#0f172a;text-decoration:none;font-size:15px}' +
      '.re-splash{position:fixed;inset:0;background:#0b1530;display:flex;align-items:center;justify-content:center;z-index:10000;transition:opacity .45s ease}' +
      '.re-splash.hide{opacity:0;pointer-events:none}' +
      '.re-splash .re-logo{animation:re-spin 1.6s ease-in-out}' +
      '@keyframes re-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}' +
      'html[data-theme="dark"] .re-auth,body.re-dark .re-auth{color:#f1f5f9}' +
      'html[data-theme="dark"] .re-card,body.re-dark .re-card,html[data-theme="dark"] .re-input,body.re-dark .re-input,html[data-theme="dark"] .re-cc,body.re-dark .re-cc,html[data-theme="dark"] .re-otp-box,body.re-dark .re-otp-box,html[data-theme="dark"] .re-choice,body.re-dark .re-choice,html[data-theme="dark"] .re-lang-item,body.re-dark .re-lang-item{background:#1e293b;border-color:#334155;color:#f1f5f9}' +
      'html[data-theme="dark"] .re-appname,body.re-dark .re-appname,html[data-theme="dark"] .re-h,body.re-dark .re-h,html[data-theme="dark"] .re-choice b,body.re-dark .re-choice b{color:#f1f5f9}' +
      'html[data-theme="dark"] .re-btn-ghost,body.re-dark .re-btn-ghost{background:#1e293b;color:#93c5fd;border-color:#3730a3}' +
      'html[data-theme="dark"] .re-sheet,body.re-dark .re-sheet{background:#1e293b}' +
      'html[data-theme="dark"] .re-sheet h3,body.re-dark .re-sheet h3{color:#f1f5f9}' +
      'html[data-theme="dark"] .re-contact,body.re-dark .re-contact{background:#0f172a;border-color:#334155;color:#f1f5f9}' +
      'html[data-theme="dark"] .re-flag,body.re-dark .re-flag{background:#1e293b;border-color:#334155}';
    var s = document.createElement('style');
    s.id = STYLE_ID; s.textContent = css;
    document.head.appendChild(s);
  }

  function logoSVG() {
    // Rounded gradient badge: recovery figure (raised arms) + double arc.
    return '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="18" r="6" fill="#fff"/>' +
      '<path d="M20 34 Q32 22 44 34" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/>' +
      '<path d="M14 42 Q32 28 50 42" stroke="#bae6fd" stroke-width="3" fill="none" stroke-linecap="round" opacity=".8"/>' +
      '<path d="M32 26 L32 40 M32 32 L22 24 M32 32 L42 24" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/>' +
      '<path d="M26 52 L32 40 L38 52" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/></svg>';
  }

  // ---- shared popups ----------------------------------------------------
  function closeOverlay() { var o = document.querySelector('.re-overlay'); if (o) o.remove(); }
  function showSheet(title, innerHTML) {
    closeOverlay();
    var o = document.createElement('div');
    o.className = 're-overlay';
    o.innerHTML = '<div class="re-sheet" role="dialog"><h3>' + esc(title) + '</h3>' + innerHTML +
      '<button type="button" class="re-btn re-btn-ghost" data-close="1">' + esc(t('back')) + '</button></div>';
    o.addEventListener('click', function (e) {
      if (e.target === o || e.target.closest('[data-close]')) closeOverlay();
    });
    document.body.appendChild(o);
    return o;
  }
  function showLanguagePopup(onPick) {
    var cur = '';
    try { cur = localStorage.getItem(LS_LANG) || 'en'; } catch (e) { cur = 'en'; }
    var items = LANGUAGES.map(function (l) {
      return '<button type="button" class="re-lang-item' + (l[0] === cur ? ' sel' : '') + '" data-lang="' + l[0] + '">' +
        '<span>' + esc(l[1]) + '</span>' + (l[0] === cur ? '<span>✓</span>' : '') + '</button>';
    }).join('');
    var o = showSheet(t('chooseLanguage'), '<div class="re-lang-list">' + items + '</div>');
    o.addEventListener('click', function (e) {
      var b = e.target.closest('[data-lang]'); if (!b) return;
      var code = b.getAttribute('data-lang');
      try { localStorage.setItem(LS_LANG, code); } catch (err) {}
      setState({ language: code });
      // Apply live: RE.setLang persists (shell key), sets lang/dir and
      // re-renders the current screen. Safe here — the popup is only
      // opened from the welcome screen, so no in-progress form state
      // exists to lose. Without this the pick applied only on next boot.
      try { if (typeof RE().setLang === "function") RE().setLang(code); } catch (e) {}
      closeOverlay();
      toast(t('langSaved'));
      if (typeof onPick === 'function') onPick(code);
    });
  }
  function showQueriesPopup() {
    var inner =
      '<a class="re-contact" href="https://wa.me/' + WA_NUMBER + '" target="_blank" rel="noopener">' +
        '<span>WhatsApp</span><span style="margin-left:auto;font-weight:700">' + esc(WA_DISPLAY) + '</span></a>' +
      '<a class="re-contact" href="mailto:' + ADMIN_EMAIL + '">' +
        '<span>Email</span><span style="margin-left:auto;font-weight:700">' + esc(ADMIN_EMAIL) + '</span></a>';
    showSheet(t('queries'), inner);
  }
  function adminContactRow() {
    return '<div style="display:flex;gap:10px;margin-top:16px">' +
      '<a class="re-btn re-btn-ghost" style="flex:1" href="https://wa.me/' + WA_NUMBER + '" target="_blank" rel="noopener">' + esc(t('whatsappAdmin')) + '</a>' +
      '<a class="re-btn re-btn-ghost" style="flex:1" href="mailto:' + ADMIN_EMAIL + '">' + esc(t('emailAdmin')) + '</a></div>';
  }

  // ---- phone field (flag image + country select + number input) ---------
  function phoneFieldHTML(idPrefix, value) {
    var opts = COUNTRIES.map(function (c) {
      return '<option value="' + c[0] + '" data-dial="' + c[1] + '"' + (c[0] === 'pk' ? ' selected' : '') + '>' +
        esc(c[1]) + ' ' + esc(c[2]) + '</option>';
    }).join('');
    return '<div class="re-field"><label class="re-label" for="' + idPrefix + '-phone">' + esc(t('phone')) + '</label>' +
      '<div class="re-phone-row">' +
        '<span class="re-flag"><img id="' + idPrefix + '-flag" src="https://flagcdn.com/w40/pk.png" alt="Pakistan flag"></span>' +
        '<select id="' + idPrefix + '-cc" class="re-cc" aria-label="Country code">' + opts + '</select>' +
        '<input id="' + idPrefix + '-phone" class="re-input" type="tel" inputmode="tel" autocomplete="tel" placeholder="' + esc(t('enterPhone')) + '" value="' + esc(value || '') + '">' +
      '</div><div class="re-err" id="err-' + idPrefix + '-phone"></div></div>';
  }
  function wirePhoneField(idPrefix) {
    var sel = $(idPrefix + '-cc'), flag = $(idPrefix + '-flag');
    if (sel && flag) sel.addEventListener('change', function () {
      var cc = sel.value;
      flag.src = 'https://flagcdn.com/w40/' + cc + '.png';
      flag.alt = (sel.options[sel.selectedIndex] || {}).text || '';
    });
  }
  function readPhone(idPrefix) {
    var sel = $(idPrefix + '-cc');
    var dial = '+92';
    if (sel) { var opt = sel.options[sel.selectedIndex]; if (opt) dial = opt.getAttribute('data-dial') || dial; }
    var raw = $(idPrefix + '-phone') ? $(idPrefix + '-phone').value : '';
    return normPhone(raw, dial);
  }
  function emailFieldHTML(idPrefix, labelKey, phKey) {
    return '<div class="re-field"><label class="re-label" for="' + idPrefix + '-email">' + esc(t(labelKey || 'email')) + '</label>' +
      '<input id="' + idPrefix + '-email" class="re-input" type="email" inputmode="email" autocomplete="email" placeholder="' + esc(t(phKey || 'enterEmail')) + '">' +
      '<div class="re-err" id="err-' + idPrefix + '-email"></div></div>';
  }
  function wireLowercaseEmail(id) {
    var el = $(id); if (!el) return;
    el.addEventListener('input', function () {
      var v = el.value;
      if (v !== v.toLowerCase()) { var pos = el.selectionStart; el.value = v.toLowerCase(); try { el.setSelectionRange(pos, pos); } catch (e) {} }
    });
  }
  function pinFieldHTML(id, labelKey, phKey, errId) {
    return '<div class="re-field"><label class="re-label" for="' + id + '">' + esc(t(labelKey)) + '</label>' +
      '<input id="' + id + '" class="re-input" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8" placeholder="' + esc(t(phKey)) + '">' +
      '<div class="re-err" id="' + errId + '"></div></div>';
  }
  function validPin(pin) { return /^\d{4,8}$/.test(String(pin || '')); }

  // ---- reusable OTP box -------------------------------------------------
  // cfg: { onComplete(code), onResend() -> Promise<{emailed,testCode}>,
  //        onEdit(), autoVerify (bool), sent: {emailed, testCode} }
  // Exposed as RE.mountOtp so Settings / patient screens can reuse it
  // (change-PIN and delete-patient OTP steps).
  var OTP_TTL_S = 120;
  function mountOtp(container, cfg) {
    cfg = cfg || {};
    var box = typeof container === 'string' ? $(container) : container;
    if (!box) return null;
    var state = { sent: cfg.sent || null, timer: null, left: OTP_TTL_S };
    function stopTimer() { if (state.timer) { clearInterval(state.timer); state.timer = null; } }
    function renderSent() {
      var s = state.sent;
      var line = $('re-otp-line'), test = $('re-otp-test');
      if (!s) { if (line) line.textContent = ''; if (test) test.style.display = 'none'; return; }
      if (s.emailed) {
        if (line) line.textContent = t('otpSent');
        if (test) test.style.display = 'none';
      } else {
        if (line) line.textContent = '';
        if (test) {
          test.style.display = 'block';
          var codeEl = test.querySelector('b');
          if (codeEl) codeEl.textContent = s.testCode || '';
        }
      }
    }
    function startTimer() {
      stopTimer();
      state.left = OTP_TTL_S;
      var c = $('re-otp-count');
      function tick() {
        if (c) {
          if (state.left > 0) c.textContent = t('codeExpiresIn') + ' ' + Math.floor(state.left / 60) + ':' + String(state.left % 60).padStart(2, '0');
          else c.textContent = t('codeExpired');
        }
        if (state.left <= 0) { stopTimer(); return; }
        state.left -= 1;
      }
      tick();
      state.timer = setInterval(tick, 1000);
    }
    box.innerHTML =
      '<h3 class="re-h" style="margin-top:8px">' + esc(t('enterOtp')) + '</h3>' +
      '<p class="re-otp-line" id="re-otp-line"></p>' +
      '<div class="re-testbox" id="re-otp-test" style="display:none">' +
        '<span class="re-testtag">' + esc(t('testOnly')) + '</span><br>' +
        '<span>Your code is </span><b></b></div>' +
      '<div class="re-otp-row" id="re-otp-row">' +
        [0, 1, 2, 3, 4, 5].map(function (i) {
          return '<input class="re-otp-box" type="text" inputmode="numeric" maxlength="1" autocomplete="' + (i === 0 ? 'one-time-code' : 'off') + '" data-i="' + i + '" aria-label="Digit ' + (i + 1) + '">';
        }).join('') + '</div>' +
      '<div class="re-err" id="err-re-otp"></div>' +
      '<div class="re-otp-meta"><span class="re-count" id="re-otp-count"></span>' +
        '<span><button type="button" class="re-btn-link" id="re-otp-resend">' + esc(t('resend')) + '</button>' +
        (cfg.onEdit ? '<button type="button" class="re-btn-link" id="re-otp-edit">' + esc(t('editDetails')) + '</button>' : '') +
        '</span></div>' +
      (cfg.autoVerify ? '' : '<button type="button" class="re-btn re-btn-primary" id="re-otp-verify" style="margin-top:10px">' + esc(t('verify')) + '</button>');
    var inputs = Array.prototype.slice.call(box.querySelectorAll('.re-otp-box'));
    function getCode() { return inputs.map(function (i) { return i.value; }).join(''); }
    function setCode(code) {
      var d = String(code || '').replace(/\D/g, '').slice(0, 6);
      inputs.forEach(function (inp, i) { inp.value = d[i] || ''; });
      var idx = Math.min(d.length, 5);
      if (d.length === 6) maybeComplete(); else inputs[idx].focus();
    }
    function maybeComplete() {
      var code = getCode();
      if (code.length === 6 && typeof cfg.onComplete === 'function') cfg.onComplete(code);
    }
    inputs.forEach(function (inp, i) {
      inp.addEventListener('input', function () {
        inp.value = inp.value.replace(/\D/g, '').slice(0, 1);
        if (inp.value && i < 5) inputs[i + 1].focus();
        if (getCode().length === 6) maybeComplete();
      });
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace' && !inp.value && i > 0) { inputs[i - 1].focus(); inputs[i - 1].value = ''; }
        if (e.key === 'ArrowLeft' && i > 0) inputs[i - 1].focus();
        if (e.key === 'ArrowRight' && i < 5) inputs[i + 1].focus();
      });
      inp.addEventListener('paste', function (e) {
        e.preventDefault();
        var text = (e.clipboardData || window.clipboardData || {}).getData('text') || '';
        setCode(text);
      });
    });
    var resendBtn = $('re-otp-resend');
    if (resendBtn && typeof cfg.onResend === 'function') {
      resendBtn.addEventListener('click', function () {
        resendBtn.disabled = true;
        Promise.resolve(cfg.onResend()).then(function (r) {
          resendBtn.disabled = false;
          if (r && r.ok) { apiObj.setSent({ emailed: !!r.emailed, testCode: r.testCode || '' }); }
          else if (r && r.error) setErr('err-re-otp', r.error);
        });
      });
    }
    var editBtn = $('re-otp-edit');
    if (editBtn && typeof cfg.onEdit === 'function') editBtn.addEventListener('click', cfg.onEdit);
    var verifyBtn = $('re-otp-verify');
    if (verifyBtn) verifyBtn.addEventListener('click', function () {
      var code = getCode();
      if (code.length !== 6) { setErr('err-re-otp', t('codeRequired')); return; }
      if (typeof cfg.onComplete === 'function') cfg.onComplete(code);
    });
    var apiObj = {
      getCode: getCode,
      setCode: setCode,
      focus: function () { if (inputs[0]) inputs[0].focus(); },
      clear: function () { inputs.forEach(function (i) { i.value = ''; }); setErr('err-re-otp', ''); },
      setSent: function (sent) {
        state.sent = sent || null;
        renderSent(); startTimer();
        apiObj.clear();
        apiObj.focus(); // auto-focus: code sent -> focus moves to the OTP box
      },
      destroy: stopTimer
    };
    if (state.sent) { renderSent(); startTimer(); apiObj.focus(); }
    return apiObj;
  }

  // ---- WELCOME ----------------------------------------------------------
  function screenWelcome() {
    ensureStyle();
    var app = appEl(); if (!app) return;
    // First-open splash only: ~1.6s logo rotation, then fade away.
    var firstOpen = false;
    try { firstOpen = !sessionStorage.getItem(LS_SPLASH); } catch (e) { firstOpen = true; }
    app.innerHTML =
      '<div class="re-auth"><div class="re-center">' +
        '<div class="re-logo">' + logoSVG() + '</div>' +
        '<h1 class="re-appname">Rehab Easy</h1>' +
        '<p class="re-apptag">' + esc(t('appTag')) + '</p></div>' +
      '<h2 class="re-h re-center">' + esc(t('welcome')) + '</h2>' +
      '<div style="margin-top:24px;display:flex;flex-direction:column;gap:12px">' +
        '<button type="button" class="re-btn re-btn-primary" id="re-go-login">' + esc(t('login')) + '</button>' +
        '<button type="button" class="re-btn re-btn-ghost" id="re-go-signup">' + esc(t('signup')) + '</button>' +
        '<button type="button" class="re-btn re-btn-ghost" id="re-choose-lang">' + esc(t('chooseLanguage')) + '</button>' +
        '<button type="button" class="re-btn re-btn-ghost" id="re-queries">' + esc(t('queries')) + '</button>' +
      '</div>' +
      '<p class="re-footer">Rehab Easy © 2026</p></div>';
    $('re-go-login').addEventListener('click', function () { go('login'); });
    $('re-go-signup').addEventListener('click', function () { go('signup'); });
    $('re-choose-lang').addEventListener('click', function () { showLanguagePopup(); });
    $('re-queries').addEventListener('click', showQueriesPopup);
    if (firstOpen) {
      var sp = document.createElement('div');
      sp.className = 're-splash';
      sp.innerHTML = '<div class="re-logo">' + logoSVG() + '</div>';
      document.body.appendChild(sp);
      try { sessionStorage.setItem(LS_SPLASH, '1'); } catch (e) {}
      setTimeout(function () { sp.classList.add('hide'); }, 1600);
      setTimeout(function () { if (sp.parentNode) sp.parentNode.removeChild(sp); }, 2100);
    }
    // No admin yet -> first-run Admin setup (no Admin button on this page;
    // the shell routes here only when getbootstrap says no admin exists).
    api('getbootstrap', {}).then(function (r) {
      if (r && r.ok && r.adminExists === false) go('adminSetup');
    }).catch(function () {});
  }

  // ---- LOGIN ------------------------------------------------------------
  function screenLogin(params) {
    ensureStyle();
    var app = appEl(); if (!app) return;
    params = params || {};
    var prePhone = params.phone || storedPhone();
    var pin = ''; // kept in memory only, for the OTP resend
    var otpApi = null;
    app.innerHTML =
      '<div class="re-auth"><div class="re-center"><div class="re-logo">' + logoSVG() + '</div>' +
        '<h1 class="re-appname">Rehab Easy</h1>' +
        '<p class="re-apptag">' + esc(t('appTag')) + '</p></div>' +
      '<h2 class="re-h">' + esc(t('login')) + '</h2>' +
      '<div id="re-login-step1">' +
        phoneFieldHTML('login', prePhone) +
        pinFieldHTML('login-pin', 'pin', 'enterPin', 'err-login-pin') +
        '<button type="button" class="re-btn re-btn-primary" id="re-login-next">' + esc(t('continueBtn')) + '</button>' +
        '<div class="re-row-between" style="margin-top:6px">' +
          '<button type="button" class="re-btn-link" id="re-forgot">' + esc(t('forgotPin')) + '</button>' +
          '<button type="button" class="re-btn-link" id="re-to-signup">' + esc(t('signup')) + '</button>' +
        '</div>' +
      '</div>' +
      '<div id="re-login-step2" style="display:none"></div>' +
      '<button type="button" class="re-btn-link" id="re-back-welcome">← ' + esc(t('back')) + '</button>' +
      '</div>';
    wirePhoneField('login');
    $('re-back-welcome').addEventListener('click', function () { go('welcome'); });
    $('re-forgot').addEventListener('click', function () { go('forgotPin', { phone: readPhone('login') }); });
    $('re-to-signup').addEventListener('click', function () { go('signup'); });
    var pinInput = $('login-pin');
    pinInput.addEventListener('input', function () { pinInput.value = pinInput.value.replace(/\D/g, '').slice(0, 8); });

    function doLoginStart() {
      clearErrs();
      var phone = readPhone('login');
      pin = pinInput.value;
      if (phoneDigits(phone).length < 7) { setErr('err-login-phone', t('phoneRequired')); return; }
      if (!validPin(pin)) { setErr('err-login-pin', t('pinInvalid')); return; }
      var btn = $('re-login-next'); btn.disabled = true; btn.textContent = '…';
      api('loginstart', { phone: phone, pin: pin }).then(function (r) {
        btn.disabled = false; btn.textContent = t('continueBtn');
        if (!r.ok) { routeError(r, { phone: 'err-login-phone', pin: 'err-login-pin' }); return; }
        // PIN correct -> OTP step (server errors from here belong to the code).
        $('re-login-step1').style.display = 'none';
        var step2 = $('re-login-step2');
        step2.style.display = 'block';
        otpApi = mountOtp(step2, {
          autoVerify: true,
          sent: { emailed: !!r.emailed, testCode: r.testCode || '' },
          onResend: function () { return api('loginstart', { phone: phone, pin: pin }); },
          onEdit: function () {
            if (otpApi) otpApi.destroy();
            step2.style.display = 'none';
            $('re-login-step1').style.display = 'block';
            pinInput.focus();
          },
          onComplete: function (code) {
            setErr('err-re-otp', '');
            api('loginverify', { phone: phone, code: code }).then(function (v) {
              if (!v.ok) {
                routeError(v, { code: 'err-re-otp', phone: 'err-login-phone', pin: 'err-login-pin' });
                if (otpApi) otpApi.clear();
                return;
              }
              saveSession(v.token, v.user);
              toast('Salam, ' + (v.user && v.user.name ? v.user.name : '') + '.');
              goHome(v.user);
            });
          }
        });
        if (otpApi) otpApi.setSent({ emailed: !!r.emailed, testCode: r.testCode || '' });
      });
    }
    $('re-login-next').addEventListener('click', doLoginStart);
    pinInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') doLoginStart(); });
    if (prePhone) pinInput.focus(); else { var ph = $('login-phone'); if (ph) ph.focus(); }
  }

  // ---- SIGNUP -----------------------------------------------------------
  function screenSignup() {
    ensureStyle();
    var app = appEl(); if (!app) return;
    app.innerHTML =
      '<div class="re-auth"><div class="re-center"><div class="re-logo">' + logoSVG() + '</div>' +
        '<h1 class="re-appname">Rehab Easy</h1>' +
        '<p class="re-apptag">' + esc(t('appTag')) + '</p></div>' +
      '<h2 class="re-h">' + esc(t('signup')) + '</h2>' +
      '<button type="button" class="re-choice" id="re-role-doctor"><b>Physiotherapist / Doctor</b></button>' +
      '<button type="button" class="re-choice" id="re-role-patient"><b>Patient</b><span>' + esc(t('patientSub')) + '</span></button>' +
      '<button type="button" class="re-btn-link" id="re-back-welcome">← ' + esc(t('back')) + '</button></div>';
    $('re-back-welcome').addEventListener('click', function () { go('welcome'); });
    $('re-role-doctor').addEventListener('click', function () { signupForm('doctor'); });
    $('re-role-patient').addEventListener('click', function () { signupForm('patient'); });
  }

  // One page per role: details -> OTP (auto-sent when details complete) ->
  // Create PIN + Confirm PIN -> Create Account. No "Request OTP" button.
  function signupForm(role) {
    var app = appEl(); if (!app) return;
    var isPatient = role === 'patient';
    var otpApi = null, sentKey = '', sending = false, otpShown = false;
    app.innerHTML =
      '<div class="re-auth"><div class="re-center"><div class="re-logo">' + logoSVG() + '</div>' +
        '<h1 class="re-appname">Rehab Easy</h1></div>' +
      '<h2 class="re-h">' + (isPatient ? 'Patient' : 'Physiotherapist / Doctor') + '</h2>' +
      '<div class="re-field"><label class="re-label" for="su-name">' + esc(t('name')) + '</label>' +
        '<input id="su-name" class="re-input" type="text" autocomplete="name" maxlength="80" placeholder="' + esc(t('enterName')) + '">' +
        '<div class="re-err" id="err-su-name"></div></div>' +
      phoneFieldHTML('su', '') +
      (isPatient ? '' : emailFieldHTML('su', 'email', 'enterEmail')) +
      '<div id="re-su-otp" style="display:none"></div>' +
      '<div id="re-su-notadded" style="display:none">' +
        '<div class="re-err" style="margin-bottom:8px">' + esc(t('notAdded')) + '</div>' +
        '<button type="button" class="re-btn re-btn-ghost" id="re-su-edit">' + esc(t('editDetails')) + '</button></div>' +
      pinFieldHTML('su-pin', 'createPin', 'enterCreatePin', 'err-su-pin') +
      pinFieldHTML('su-pin2', 'confirmPin', 'enterConfirmPin', 'err-su-pin2') +
      '<button type="button" class="re-btn re-btn-primary" id="re-su-create">' + esc(t('createAccount')) + '</button>' +
      '<button type="button" class="re-btn-link" id="re-back-signup">← ' + esc(t('back')) + '</button></div>';
    wirePhoneField('su');
    if (!isPatient) wireLowercaseEmail('su-email');
    $('re-back-signup').addEventListener('click', function () { go('signup'); });
    var nameEl = $('su-name'), pinEl = $('su-pin'), pin2El = $('su-pin2');
    [pinEl, pin2El].forEach(function (el) {
      el.addEventListener('input', function () { el.value = el.value.replace(/\D/g, '').slice(0, 8); });
    });
    var editBtn = $('re-su-edit');
    if (editBtn) editBtn.addEventListener('click', function () {
      $('re-su-notadded').style.display = 'none';
      sentKey = ''; nameEl.focus();
    });

    function details() {
      var name = nameEl.value.trim();
      var phone = readPhone('su');
      var email = isPatient ? '' : (($('su-email') || {}).value || '').trim().toLowerCase();
      return { name: name, phone: phone, email: email };
    }
    function detailsValid(d) {
      if (d.name.length < 2) return false;
      if (phoneDigits(d.phone).length < 7) return false;
      if (!isPatient && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return false;
      return true;
    }
    function maybeSendOtp() {
      var d = details();
      if (!detailsValid(d)) return;
      var key = d.name.toLowerCase() + '|' + d.phone + '|' + d.email;
      if (sending || key === sentKey) return;
      sending = true;
      api('requestsignupcode', { role: role, name: d.name, phone: d.phone, email: d.email }).then(function (r) {
        sending = false;
        if (!r.ok) {
          if (r.errorCode === 'patient_not_added') {
            $('re-su-notadded').style.display = 'block';
            if (otpApi) { otpApi.destroy(); otpApi = null; }
            $('re-su-otp').style.display = 'none'; otpShown = false;
            sentKey = ''; // allow retry after the doctor adds them
          } else {
            routeError(r, { phone: 'err-su-phone', form: 'err-su-name' });
          }
          return;
        }
        $('re-su-notadded').style.display = 'none';
        sentKey = key;
        var otpBox = $('re-su-otp');
        otpBox.style.display = 'block';
        if (!otpShown) {
          otpShown = true;
          otpApi = mountOtp(otpBox, {
            autoVerify: false, // code is verified together with the PIN at Create Account
            sent: { emailed: !!r.emailed, testCode: r.testCode || '' },
            onResend: function () { sentKey = ''; maybeSendOtp(); return Promise.resolve({ ok: false }); },
            onEdit: function () {
              if (otpApi) { otpApi.destroy(); otpApi = null; }
              otpBox.style.display = 'none'; otpShown = false; sentKey = '';
              nameEl.focus();
            },
            onComplete: function () { pinEl.focus(); }
          });
        }
        // Auto-focus: code sent -> focus moves from the email/details field to the OTP box.
        if (otpApi) otpApi.setSent({ emailed: !!r.emailed, testCode: r.testCode || '' });
      });
    }
    var deb = null;
    function scheduleSend() { clearTimeout(deb); deb = setTimeout(maybeSendOtp, 700); }
    nameEl.addEventListener('input', scheduleSend);
    $('su-phone').addEventListener('input', scheduleSend);
    $('su-cc').addEventListener('change', scheduleSend);
    if (!isPatient) $('su-email').addEventListener('input', scheduleSend);
    nameEl.addEventListener('change', maybeSendOtp);
    if (!isPatient) $('su-email').addEventListener('change', maybeSendOtp);

    $('re-su-create').addEventListener('click', function () {
      clearErrs();
      var d = details();
      if (d.name.length < 2) { setErr('err-su-name', t('nameRequired')); return; }
      if (phoneDigits(d.phone).length < 7) { setErr('err-su-phone', t('phoneRequired')); return; }
      if (!isPatient && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) { setErr('err-su-email', t('emailRequired')); return; }
      if (!otpApi || !otpShown) { setErr('err-su-name', t('detailsIncomplete')); maybeSendOtp(); return; }
      var code = otpApi.getCode();
      if (code.length !== 6) { setErr('err-re-otp', t('codeRequired')); otpApi.focus(); return; }
      var pin = pinEl.value, pin2 = pin2El.value;
      if (!validPin(pin)) { setErr('err-su-pin', t('pinInvalid')); return; }
      if (pin !== pin2) { setErr('err-su-pin2', t('pinMismatch')); return; }
      var btn = $('re-su-create'); btn.disabled = true; btn.textContent = '…';
      api('completesignup', { phone: d.phone, pin: pin, code: code }).then(function (r) {
        btn.disabled = false; btn.textContent = t('createAccount');
        if (!r.ok) {
          if (r.errorCode === 'patient_not_added') { $('re-su-notadded').style.display = 'block'; return; }
          routeError(r, { code: 'err-re-otp', phone: 'err-su-phone', pin: 'err-su-pin' });
          return;
        }
        if (r.status === 'pending') { go('pending'); return; }
        toast(t('accountReady'));
        go('login', { phone: d.phone });
      });
    });
    nameEl.focus();
  }

  // ---- FORGOT PIN -------------------------------------------------------
  // Phone -> OTP -> Create PIN + Confirm PIN -> Login.
  // Pending/blocked users cannot reset (server enforces it); unregistered
  // phone shows the server error. Old PIN keeps working until the new
  // PIN is saved (server ends all sessions only on reset).
  function screenForgotPin(params) {
    ensureStyle();
    var app = appEl(); if (!app) return;
    params = params || {};
    var otpApi = null, otpSent = false;
    app.innerHTML =
      '<div class="re-auth"><div class="re-center"><div class="re-logo">' + logoSVG() + '</div>' +
        '<h1 class="re-appname">Rehab Easy</h1></div>' +
      '<h2 class="re-h">' + esc(t('forgotPin')) + '</h2>' +
      '<div id="re-fp-step1">' +
        phoneFieldHTML('fp', params.phone || storedPhone()) +
        '<button type="button" class="re-btn re-btn-primary" id="re-fp-send">' + esc(t('continueBtn')) + '</button></div>' +
      '<div id="re-fp-step2" style="display:none">' +
        '<div id="re-fp-otp"></div>' +
        pinFieldHTML('fp-pin', 'createPin', 'enterCreatePin', 'err-fp-pin') +
        pinFieldHTML('fp-pin2', 'confirmPin', 'enterConfirmPin', 'err-fp-pin2') +
        '<button type="button" class="re-btn re-btn-primary" id="re-fp-save">' + esc(t('saveNewPin')) + '</button></div>' +
      '<button type="button" class="re-btn-link" id="re-back-login">← ' + esc(t('backToLogin')) + '</button></div>';
    wirePhoneField('fp');
    $('re-back-login').addEventListener('click', function () { go('login'); });
    var pinEl = $('fp-pin'), pin2El = $('fp-pin2');
    [pinEl, pin2El].forEach(function (el) {
      el.addEventListener('input', function () { el.value = el.value.replace(/\D/g, '').slice(0, 8); });
    });
    function requestCode() {
      clearErrs();
      var phone = readPhone('fp');
      if (phoneDigits(phone).length < 7) { setErr('err-fp-phone', t('phoneRequired')); return; }
      var btn = $('re-fp-send'); btn.disabled = true; btn.textContent = '…';
      api('requestpasswordresetcode', { phone: phone }).then(function (r) {
        btn.disabled = false; btn.textContent = t('continueBtn');
        if (!r.ok) { routeError(r, { phone: 'err-fp-phone' }); return; }
        $('re-fp-step1').style.display = 'none';
        $('re-fp-step2').style.display = 'block';
        if (!otpSent) {
          otpSent = true;
          otpApi = mountOtp($('re-fp-otp'), {
            autoVerify: false,
            sent: { emailed: !!r.emailed, testCode: r.testCode || '' },
            onResend: function () { return api('requestpasswordresetcode', { phone: readPhone('fp') }); },
            onEdit: function () {
              if (otpApi) { otpApi.destroy(); otpApi = null; otpSent = false; }
              $('re-fp-step2').style.display = 'none';
              $('re-fp-step1').style.display = 'block';
            },
            onComplete: function () { pinEl.focus(); }
          });
        }
        if (otpApi) otpApi.setSent({ emailed: !!r.emailed, testCode: r.testCode || '' });
      });
    }
    $('re-fp-send').addEventListener('click', requestCode);
    $('re-fp-save').addEventListener('click', function () {
      clearErrs();
      var phone = readPhone('fp');
      var code = otpApi ? otpApi.getCode() : '';
      if (code.length !== 6) { setErr('err-re-otp', t('codeRequired')); if (otpApi) otpApi.focus(); return; }
      var pin = pinEl.value, pin2 = pin2El.value;
      if (!validPin(pin)) { setErr('err-fp-pin', t('pinInvalid')); return; }
      if (pin !== pin2) { setErr('err-fp-pin2', t('pinMismatch')); return; }
      var btn = $('re-fp-save'); btn.disabled = true; btn.textContent = '…';
      api('resetpinwithcode', { phone: phone, pin: pin, code: code }).then(function (r) {
        btn.disabled = false; btn.textContent = t('saveNewPin');
        if (!r.ok) { routeError(r, { code: 'err-re-otp', phone: 'err-fp-phone', pin: 'err-fp-pin' }); return; }
        toast(t('pinChanged'));
        go('login', { phone: phone });
      });
    });
  }

  // ---- LOCK (PIN-only re-entry after 1-hour session expiry) -------------
  // params: { phone }. Only a PIN field — no phone field, no OTP.
  // RESOLVED CONTRACT (src/index.js `unlockwithpin`, read 2026-12-07):
  // the backend reads ONLY { pin, oldToken } from the body. It does NOT
  // read `phone`, does NOT read body `token`, and does NOT read the
  // Authorization header for this action — so this screen sends exactly
  // { pin, oldToken } and nothing else. (DESIGN.md §5 lists
  // { phone, pin, oldToken }; `phone` is documented but ignored by the
  // implementation. The earlier "{pin} + token/Authorization" claim is
  // wrong: with no oldToken the backend returns 401 every time.)
  // oldToken = the stored (expired) token: the server session is 1-hour
  // sliding, and unlock works while it expired < 24h ago. A wrong PIN
  // counts toward the 3-strike 15-minute lock (server-side) and the
  // server returns the specific tries-left message. Success returns a
  // FRESH 1-hour token — it MUST be saved (the old token is deleted
  // server-side); keeping the old token would 401 every later call.
  function screenLock(params) {
    ensureStyle();
    var app = appEl(); if (!app) return;
    params = params || {};
    var phone = params.phone || storedPhone();
    // Old-token sources, in order: explicit param, the shell's live
    // session token (RE.state.token — the shell keeps the expired token
    // on purpose), then auth.js's own stored token.
    var st = RE().state || {};
    var oldToken = params.oldToken || params.token || st.token || storedToken();
    app.innerHTML =
      '<div class="re-auth"><div class="re-center"><div class="re-logo">' + logoSVG() + '</div>' +
        '<h1 class="re-appname">Rehab Easy</h1></div>' +
      '<h2 class="re-h re-center">' + esc(t('enterPinTitle')) + '</h2>' +
      '<p class="re-sub re-center">Your session expired after 1 hour. Enter your PIN to continue.</p>' +
      pinFieldHTML('lock-pin', 'pin', 'enterPin', 'err-lock-pin') +
      '<button type="button" class="re-btn re-btn-primary" id="re-lock-unlock">' + esc(t('unlock')) + '</button>' +
      '<div class="re-center" style="margin-top:6px">' +
        '<button type="button" class="re-btn-link" id="re-lock-otp">' + esc(t('loginOtpInstead')) + '</button></div>' +
      adminContactRow() +
      '</div>';
    var pinEl = $('lock-pin');
    pinEl.addEventListener('input', function () { pinEl.value = pinEl.value.replace(/\D/g, '').slice(0, 8); });
    function doUnlock() {
      clearErrs();
      var pin = pinEl.value;
      if (!validPin(pin)) { setErr('err-lock-pin', t('pinInvalid')); return; }
      var btn = $('re-lock-unlock'); btn.disabled = true; btn.textContent = '…';
      // Exact backend shape: { pin, oldToken } only. (RE.api also injects
      // body.token + an Authorization header; the backend ignores both
      // for this action, so they are harmless here.)
      api('unlockwithpin', { pin: pin, oldToken: oldToken }).then(function (r) {
        btn.disabled = false; btn.textContent = t('unlock');
        if (!r.ok) {
          if (/session has ended/i.test(r.error || '')) { go('login', { phone: phone }); return; }
          routeError(r, { pin: 'err-lock-pin' });
          pinEl.value = ''; pinEl.focus();
          return;
        }
        // Fresh 1-hour session from the server — save the NEW token.
        saveSession(r.token, r.user);
        goHome(r.user);
      });
    }
    $('re-lock-unlock').addEventListener('click', doUnlock);
    pinEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') doUnlock(); });
    $('re-lock-otp').addEventListener('click', function () { go('login', { phone: phone }); });
    pinEl.focus();
  }

  // ---- PENDING ----------------------------------------------------------
  function screenPending() {
    ensureStyle();
    var app = appEl(); if (!app) return;
    app.innerHTML =
      '<div class="re-auth"><div class="re-center"><div class="re-logo">' + logoSVG() + '</div>' +
        '<h1 class="re-appname">Rehab Easy</h1></div>' +
      '<h2 class="re-h re-center">' + esc(t('pendingTitle')) + '</h2>' +
      '<p class="re-sub re-center">' + esc(t('pendingText')) + '</p>' +
      '<button type="button" class="re-btn re-btn-primary" id="re-pending-login">' + esc(t('login')) + '</button>' +
      adminContactRow() +
      '<p class="re-footer">Rehab Easy © 2026</p></div>';
    $('re-pending-login').addEventListener('click', function () { go('login'); });
  }

  // ---- ADMIN SETUP (first admin only) -----------------------------------
  // Shown ONLY when no admin exists (getbootstrap.adminExists === false).
  // The first admin is active immediately (server-side). No explanatory line.
  function screenAdminSetup() {
    ensureStyle();
    var app = appEl(); if (!app) return;
    api('getbootstrap', {}).then(function (r) {
      if (r && r.ok && r.adminExists) { go('login'); }
    }).catch(function () {});
    // Reuse the doctor signup form layout with role "admin".
    var otpApi = null, sentKey = '', sending = false, otpShown = false;
    app.innerHTML =
      '<div class="re-auth"><div class="re-center"><div class="re-logo">' + logoSVG() + '</div>' +
        '<h1 class="re-appname">Rehab Easy</h1></div>' +
      '<h2 class="re-h">' + esc(t('adminTitle')) + '</h2>' +
      '<div class="re-field"><label class="re-label" for="ad-name">' + esc(t('name')) + '</label>' +
        '<input id="ad-name" class="re-input" type="text" autocomplete="name" maxlength="80" placeholder="' + esc(t('enterName')) + '">' +
        '<div class="re-err" id="err-ad-name"></div></div>' +
      phoneFieldHTML('ad', '') +
      emailFieldHTML('ad', 'email', 'enterEmail') +
      '<div id="re-ad-otp" style="display:none"></div>' +
      pinFieldHTML('ad-pin', 'createPin', 'enterCreatePin', 'err-ad-pin') +
      pinFieldHTML('ad-pin2', 'confirmPin', 'enterConfirmPin', 'err-ad-pin2') +
      '<button type="button" class="re-btn re-btn-primary" id="re-ad-create">' + esc(t('createAccount')) + '</button></div>';
    wirePhoneField('ad');
    wireLowercaseEmail('ad-email');
    var nameEl = $('ad-name'), pinEl = $('ad-pin'), pin2El = $('ad-pin2');
    [pinEl, pin2El].forEach(function (el) {
      el.addEventListener('input', function () { el.value = el.value.replace(/\D/g, '').slice(0, 8); });
    });
    function details() {
      return {
        name: nameEl.value.trim(),
        phone: readPhone('ad'),
        email: (($('ad-email') || {}).value || '').trim().toLowerCase()
      };
    }
    function maybeSendOtp() {
      var d = details();
      if (d.name.length < 2 || phoneDigits(d.phone).length < 7 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return;
      var key = d.name.toLowerCase() + '|' + d.phone + '|' + d.email;
      if (sending || key === sentKey) return;
      sending = true;
      api('requestsignupcode', { role: 'admin', name: d.name, phone: d.phone, email: d.email }).then(function (r) {
        sending = false;
        if (!r.ok) { routeError(r, { phone: 'err-ad-phone', form: 'err-ad-name' }); return; }
        sentKey = key;
        var otpBox = $('re-ad-otp');
        otpBox.style.display = 'block';
        if (!otpShown) {
          otpShown = true;
          otpApi = mountOtp(otpBox, {
            autoVerify: false,
            sent: { emailed: !!r.emailed, testCode: r.testCode || '' },
            onResend: function () { sentKey = ''; maybeSendOtp(); return Promise.resolve({ ok: false }); },
            onEdit: function () {
              if (otpApi) { otpApi.destroy(); otpApi = null; }
              otpBox.style.display = 'none'; otpShown = false; sentKey = '';
              nameEl.focus();
            },
            onComplete: function () { pinEl.focus(); }
          });
        }
        if (otpApi) otpApi.setSent({ emailed: !!r.emailed, testCode: r.testCode || '' });
      });
    }
    var deb = null;
    function scheduleSend() { clearTimeout(deb); deb = setTimeout(maybeSendOtp, 700); }
    ['ad-name', 'ad-phone', 'ad-email'].forEach(function (id) {
      var el = $(id); if (el) el.addEventListener('input', scheduleSend);
    });
    $('ad-cc').addEventListener('change', scheduleSend);
    $('re-ad-create').addEventListener('click', function () {
      clearErrs();
      var d = details();
      if (d.name.length < 2) { setErr('err-ad-name', t('nameRequired')); return; }
      if (phoneDigits(d.phone).length < 7) { setErr('err-ad-phone', t('phoneRequired')); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) { setErr('err-ad-email', t('emailRequired')); return; }
      if (!otpApi || !otpShown) { setErr('err-ad-name', t('detailsIncomplete')); maybeSendOtp(); return; }
      var code = otpApi.getCode();
      if (code.length !== 6) { setErr('err-re-otp', t('codeRequired')); otpApi.focus(); return; }
      var pin = pinEl.value, pin2 = pin2El.value;
      if (!validPin(pin)) { setErr('err-ad-pin', t('pinInvalid')); return; }
      if (pin !== pin2) { setErr('err-ad-pin2', t('pinMismatch')); return; }
      var btn = $('re-ad-create'); btn.disabled = true; btn.textContent = '…';
      api('completesignup', { phone: d.phone, pin: pin, code: code }).then(function (r) {
        btn.disabled = false; btn.textContent = t('createAccount');
        if (!r.ok) { routeError(r, { code: 'err-re-otp', phone: 'err-ad-phone', pin: 'err-ad-pin' }); return; }
        toast(t('accountReady'));
        go('login', { phone: d.phone });
      });
    });
    nameEl.focus();
  }

  // ---- registration -----------------------------------------------------
  function register() {
    var r = RE();
    r.screens = r.screens || {};
    r.screens.welcome = screenWelcome;
    r.screens.login = screenLogin;
    r.screens.signup = screenSignup;
    r.screens.forgotPin = screenForgotPin;
    r.screens.lock = screenLock;
    r.screens.pending = screenPending;
    r.screens.adminSetup = screenAdminSetup;
    // Reusable OTP box for other screens (change-PIN, delete-patient).
    r.mountOtp = mountOtp;
    window.RE = r;
  }
  register();
})();
