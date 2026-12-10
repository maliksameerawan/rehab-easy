/* ============================================================
   Rehab Easy — app shell (app.js)
   Owns: RE namespace, API client, router, session (1-hour
   inactivity lock), theme/language, bottom nav, toast/dialog,
   welcome/lock screens are owned by auth.js; app.js registers
   minimal fallbacks only if auth.js failed to load (see
   RE.ensureAuthFallbackScreens).
   Feature modules (auth.js, doctor.js, admin.js, patient.js,
   settings.js) register their screens on RE.screens — see the
   SCREEN CONTRACT at the bottom of this file.
   No secrets of any kind are stored or written by this file.
   ============================================================ */
(function () {
  "use strict";

  var RE = window.RE || {};
  window.RE = RE;

  /* ---------------- constants ---------------- */
  RE.SESSION_KEY = "rehab-easy-session";
  RE.THEME_KEY = "rehab-easy-theme";
  RE.LANG_KEY = "rehab-easy-lang";
  /** Client-side session: valid 1 hour from LAST ACTIVITY (not login). */
  RE.SESSION_TIMEOUT_MS = 60 * 60 * 1000;
  /** Screens on which the bottom nav is hidden. */
  RE.AUTH_SCREENS = ["welcome", "login", "signup", "lock", "forgotPin"];
  /** Home screen per role — first registered candidate wins in
   *  RE.goHome(): doctor "home", admin "adminHome", patient "myRecord". */
  RE.HOME_BY_ROLE = { doctor: "home", admin: "adminHome", patient: "myRecord" };

  /* ---------------- state ---------------- */
  RE.state = {
    token: null,      // server session token (1-hour sliding, server-side;
                    // PIN-only re-entry while it expired < 24h ago)
    user: null,       // publicUser object from the API: { id, role, name, phone, email, status, ... }
    role: null,       // "admin" | "doctor" | "patient"
    lang: "en",
    theme: "dark",
    screen: null,
    params: null,
    locked: false,    // true while the PIN-only lock screen is showing
  };

  /* Screen registry. Feature modules add to this, e.g.
     RE.screens.login = function (params) { ... } */
  RE.screens = RE.screens || {};

  /* ---------------- tiny helpers ---------------- */
  RE.el = function (html) {
    var tpl = document.createElement("template");
    tpl.innerHTML = String(html).trim();
    return tpl.content.firstElementChild;
  };

  RE.escape = function (s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  };

  /** i18n lookup via RE.I18N (i18n.js). English fallback, then the
   *  `fallback` arg (if given), then the key itself. */
  RE.t = function (key, vars, fallback) {
    var dict = (window.RE && RE.I18N) || {};
    var lang = RE.state.lang || "en";
    var found = (dict[lang] && dict[lang][key] != null) || (dict.en && dict.en[key] != null);
    var s = found
      ? ((dict[lang] && dict[lang][key] != null) ? dict[lang][key] : dict.en[key])
      : (fallback != null ? fallback : key);
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        s = String(s).split("{" + k + "}").join(String(vars[k]));
      });
    }
    return s;
  };

  /** Greeting word is always "Salam" — never "Hello". */
  RE.greet = function (name) {
    var first = String(name || "").trim().split(/\s+/)[0];
    return first ? "Salam, " + first : "Salam";
  };

  /* ---------------- API client ---------------- */
  /**
   * RE.api(action, body) -> Promise<parsed JSON>
   * POST /api/<action> as JSON. Sends the stored token both in
   * body.token and as an Authorization: Bearer header.
   * On { ok:false } it THROWS an Error whose message is the server's
   * specific error verbatim (err.error / err.data hold the full body,
   * err.status the HTTP status). Screens must show err.message as-is —
   * never replace it with a generic message.
   * Transport failure (no response at all) throws an Error saying the
   * server could not be reached; that is the only non-server message.
   * A successful call refreshes the 1-hour lastActivity clock.
   */
  RE.api = async function (action, body) {
    var payload = Object.assign({}, body || {});
    if (RE.state.token) payload.token = RE.state.token;
    var res;
    try {
      res = await fetch("/api/" + action, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(RE.state.token ? { Authorization: "Bearer " + RE.state.token } : {}),
        },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      var netErr = new Error("Could not reach the server. Please check your connection and try again.");
      netErr.status = 0;
      throw netErr;
    }
    var data = {};
    try { data = await res.json(); } catch (e) { data = {}; }
    if (!res.ok || data.ok === false) {
      var err = new Error(data.error || "Something went wrong. Please try again, or contact the Admin.");
      err.status = res.status;
      err.error = data.error || err.message;
      err.data = data; // full server body: { ok:false, error, locked?, errorCode?, ... }
      throw err;
    }
    RE.touchActivity();
    return data;
  };

  /* ---------------- session ---------------- */
  RE.loadStoredSession = function () {
    try {
      var raw = localStorage.getItem(RE.SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  };

  RE.saveSession = function () {
    if (!RE.state.token) return;
    try {
      localStorage.setItem(RE.SESSION_KEY, JSON.stringify({
        token: RE.state.token,
        user: RE.state.user,
        loginAt: RE.state.loginAt || Date.now(),
        lastActivity: RE.state.lastActivity || Date.now(),
      }));
    } catch (e) { /* storage full/blocked: session just won't survive reload */ }
  };

  /** Start (or replace) a session after loginverify returns { token, user }. */
  RE.setSession = function (token, user) {
    RE.state.token = token || null;
    RE.state.user = user || null;
    RE.state.role = user ? user.role : null;
    RE.state.locked = false;
    RE.state.loginAt = Date.now();
    RE.state.lastActivity = Date.now();
    RE.saveSession();
    if (user) RE.applyAccountPrefs(user);
  };

  /** Clear the local session entirely (logout / switch account / dead token). */
  RE.clearSession = function () {
    RE.state.token = null;
    RE.state.user = null;
    RE.state.role = null;
    RE.state.locked = false;
    RE.state.loginAt = null;
    RE.state.lastActivity = null;
    try { localStorage.removeItem(RE.SESSION_KEY); } catch (e) {}
  };

  /** Refresh the 1-hour inactivity clock; called on every successful API call. */
  RE.touchActivity = function () {
    if (!RE.state.token) return;
    RE.state.lastActivity = Date.now();
    RE.saveSession();
  };

  RE.sessionAgeMs = function () {
    if (!RE.state.lastActivity) return Infinity;
    return Date.now() - RE.state.lastActivity;
  };

  RE.isSessionExpired = function () {
    return !RE.state.token || RE.sessionAgeMs() > RE.SESSION_TIMEOUT_MS;
  };

  /**
   * Full logout: ends the server session too, then shows welcome.
   * NOTE: this is NOT what the 1-hour expiry does — expiry keeps the
   * server token so the lock screen can unlock with PIN only.
   */
  RE.logout = async function () {
    try { await RE.api("logout", {}); } catch (e) { /* already dead: still clear locally */ }
    RE.clearSession();
    RE.go("welcome");
  };

  /* ---------------- theme + language ---------------- */
  RE.setTheme = function (theme, sync) {
    theme = theme === "light" ? "light" : "dark";
    RE.state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem(RE.THEME_KEY, theme);
      var phone = RE.state.user && RE.state.user.phone;
      if (phone) localStorage.setItem(RE.THEME_KEY + ":" + phone, theme);
    } catch (e) {}
    // Sync to the server when signed in (fire-and-forget; a failure
    // must never block the theme switch). Pass sync=false when just
    // applying a stored value (boot / login), not changing it.
    if (RE.state.token && sync !== false) {
      try { RE.api("updatesettings", { mode: theme }).catch(function () {}); } catch (e) {}
    }
    return theme;
  };

  RE.setLang = function (lang, sync) {
    if (!RE.I18N || !RE.I18N[lang]) lang = "en";
    RE.state.lang = lang;
    document.documentElement.setAttribute("lang", lang === "roman" ? "ur" : lang);
    var rtl = (RE.RTL_LANGS || ["ur", "ar", "fa"]).indexOf(lang) !== -1;
    document.documentElement.setAttribute("dir", rtl ? "rtl" : "ltr");
    try { localStorage.setItem(RE.LANG_KEY, RE.state.lang); } catch (e) {}
    if (RE.state.token && sync !== false) {
      try { RE.api("updatesettings", { language: lang }).catch(function () {}); } catch (e) {}
    }
    if (RE.state.screen) RE.go(RE.state.screen, RE.state.params || {});
    return RE.state.lang;
  };

  /** Apply stored prefs: per-account theme wins, then global, then dark. */
  RE.applyAccountPrefs = function (user) {
    var phone = user && user.phone;
    var theme = null, lang = null;
    try {
      if (phone) theme = localStorage.getItem(RE.THEME_KEY + ":" + phone);
      theme = theme || localStorage.getItem(RE.THEME_KEY);
      lang = localStorage.getItem(RE.LANG_KEY);
    } catch (e) {}
    // Server-side prefs (user.mode / user.language) are the fallback
    // when nothing is stored locally yet.
    if (!theme && user && user.mode) theme = user.mode;
    if (!lang && user && user.language) lang = user.language;
    RE.setTheme(theme || "dark", false);
    RE.state.lang = lang || "en";
    document.documentElement.setAttribute("lang", RE.state.lang === "roman" ? "ur" : RE.state.lang);
    var rtl = (RE.RTL_LANGS || ["ur", "ar", "fa"]).indexOf(RE.state.lang) !== -1;
    document.documentElement.setAttribute("dir", rtl ? "rtl" : "ltr");
  };

  /* ---------------- toast + dialog ---------------- */
  RE.toast = function (msg, ms) {
    var root = document.getElementById("toast-root");
    if (!root) return;
    var el = RE.el('<div class="toast"></div>');
    el.textContent = String(msg);
    root.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, ms || 3500);
  };

  /**
   * RE.showDialog({ title, body, actions }) -> Promise<action value | null>
   * body: HTML string (already escaped by the caller where needed).
   * actions: [{ label, value, kind: "primary" | "ghost" | "danger" }].
   * Resolves with the clicked action's value, or null on backdrop/Esc.
   */
  RE.showDialog = function (opts) {
    opts = opts || {};
    var root = document.getElementById("dialog-root");
    return new Promise(function (resolve) {
      var done = false;
      function finish(value) {
        if (done) return;
        done = true;
        root.innerHTML = "";
        document.removeEventListener("keydown", onKey, true);
        resolve(value);
      }
      function onKey(e) { if (e.key === "Escape") finish(null); }
      var backdrop = RE.el('<div class="dialog-backdrop"></div>');
      var dialog = RE.el('<div class="dialog" role="dialog" aria-modal="true"></div>');
      if (opts.title) {
        var h = RE.el("<h2></h2>");
        h.textContent = opts.title;
        dialog.appendChild(h);
      }
      if (opts.body) {
        var b = RE.el('<div class="dialog-body"></div>');
        b.innerHTML = opts.body;
        dialog.appendChild(b);
      }
      var actionsEl = RE.el('<div class="dialog-actions"></div>');
      (opts.actions || [{ label: RE.t("ok", null, "OK"), value: true, kind: "primary" }]).forEach(function (a) {
        var btn = RE.el('<button type="button" class="btn btn-' + (a.kind || "primary") + '"></button>');
        btn.textContent = a.label;
        btn.addEventListener("click", function () { finish(a.value); });
        actionsEl.appendChild(btn);
      });
      dialog.appendChild(actionsEl);
      backdrop.appendChild(dialog);
      backdrop.addEventListener("click", function (e) { if (e.target === backdrop) finish(null); });
      root.innerHTML = "";
      root.appendChild(backdrop);
      document.addEventListener("keydown", onKey, true);
      var firstBtn = dialog.querySelector("button");
      if (firstBtn) firstBtn.focus();
    });
  };

  /* ---------------- bottom nav ---------------- */
  RE.renderNav = function (role) {
    role = role || RE.currentRole();
    var nav = document.getElementById("nav");
    var frame = document.getElementById("app-frame");
    var app = document.getElementById("app");
    var screen = RE.state.screen;
    var isAuth = RE.AUTH_SCREENS.indexOf(screen) !== -1 || !RE.state.token || RE.state.locked;
    if (isAuth || !nav) {
      if (nav) nav.hidden = true;
      if (frame) frame.classList.remove("wide");
      if (app) app.classList.add("no-nav");
      return;
    }
    var tabs;
    if (role === "patient") {
      tabs = [
        { screen: "myRecord", icon: "\u2764", label: RE.t("myRecord", null, "My Record") },
        { screen: "profile", icon: "\u263A", label: RE.t("profile", null, "Profile") },
        { screen: "settings", icon: "\u2699", label: RE.t("settings", null, "Settings") },
      ];
    } else {
      // Doctor + Admin: 4 tabs. (Admin's home screen is "adminHome".)
      tabs = [
        { screen: role === "admin" ? "adminHome" : "home", icon: "\u2302", label: RE.t("home", null, "Home") },
        { screen: "patients", icon: "\u263A", label: RE.t("patients", null, "Patients") },
        { screen: "profile", icon: "\u263B", label: RE.t("profile", null, "Profile") },
        { screen: "settings", icon: "\u2699", label: RE.t("settings", null, "Settings") },
      ];
    }
    nav.innerHTML = "";
    // Active tab: match the resolved screen name too (e.g. the Home
    // tab is "home" but the rendered screen is "doctorHome").
    var activeGroups = {
      home: ["home", "doctorHome", "adminHome"],
      profile: ["profile", "doctorProfile", "patientProfile"],
      myRecord: ["myRecord", "myrecord", "patientRecord"],
    };
    tabs.forEach(function (tab) {
      var btn = RE.el('<button type="button" class="nav-tab"></button>');
      btn.setAttribute("data-screen", tab.screen);
      var group = activeGroups[tab.screen] || [tab.screen];
      var isActive = group.indexOf(screen) !== -1;
      if (isActive) btn.classList.add("active");
      btn.setAttribute("aria-current", isActive ? "page" : "false");
      var icon = RE.el('<span class="nav-icon" aria-hidden="true"></span>');
      icon.textContent = tab.icon;
      var label = RE.el('<span class="nav-label"></span>');
      label.textContent = tab.label;
      btn.appendChild(icon);
      btn.appendChild(label);
      btn.addEventListener("click", function () { RE.go(tab.screen); });
      nav.appendChild(btn);
    });
    nav.hidden = false;
    if (frame) frame.classList.add("wide");
    if (app) app.classList.remove("no-nav");
  };

  /* Screen-name aliases: reconciles the names different modules use
     (e.g. settings.js navigates to "admin", admin.js registers
     "adminPanel"; auth.js registers "forgotPin"; patient.js registers
     "myRecord"). Applied only when the requested name is NOT
     registered but the alias is. "home"/"profile" are resolved
     role-aware inside RE.go (doctorHome / doctorProfile, etc.). */
  RE.SCREEN_ALIASES = { admin: "adminPanel", myrecord: "myRecord", record: "patientRecord", forgot: "forgotPin" };

  /** Effective role: RE.state.role, falling back to the logged-in
   *  user's role. auth.js saveSession() sets token+user but historically
   *  not role, so right after a fresh login RE.state.role can be null
   *  while the user is known — the nav and the home/profile resolver
   *  must still pick the right tabs, otherwise "home" resolves to the
   *  unregistered plain "home" screen and the router falls back to
   *  welcome (looks exactly like being logged out). */
  RE.currentRole = function () {
    return RE.state.role || (RE.state.user && RE.state.user.role) || null;
  };

  /* Role-aware resolution for the generic names "home" and "profile":
     doctor.js registers doctorHome/doctorProfile, admin.js adminHome,
     patient.js myRecord/patientProfile — there is no plain "home" or
     "profile" screen. Returns the first registered candidate. */
  RE.resolveScreen = function (screen) {
    if (screen === "home") {
      var homes = { doctor: ["doctorHome", "home"], admin: ["adminHome", "home"], patient: ["myRecord", "myrecord", "patientRecord", "home"] };
      var hlist = homes[RE.currentRole()] || ["home"];
      for (var i = 0; i < hlist.length; i++) {
        if (typeof RE.screens[hlist[i]] === "function") return hlist[i];
      }
      return "home";
    }
    if (screen === "profile") {
      var profs = { doctor: ["doctorProfile", "profile"], patient: ["patientProfile", "profile"], admin: ["adminProfile", "profile"] };
      var plist = profs[RE.currentRole()] || ["profile"];
      for (var j = 0; j < plist.length; j++) {
        if (typeof RE.screens[plist[j]] === "function") return plist[j];
      }
      return "profile";
    }
    return screen;
  };

  /* ---------------- router ---------------- */
  /**
   * RE.go(screen, params): render RE.screens[screen](params) into #app.
   * Unknown screen -> welcome. Each screen function renders into #app
   * and binds its own events; it may be async.
   */
  RE.go = function (screen, params) {
    screen = RE.resolveScreen(screen);
    var fn = RE.screens[screen];
    if (typeof fn !== "function" && RE.SCREEN_ALIASES[screen]) {
      screen = RE.SCREEN_ALIASES[screen];
      fn = RE.screens[screen];
    }
    if (typeof fn !== "function") {
      screen = "welcome";
      fn = RE.screens.welcome;
    }
    RE.state.screen = screen;
    RE.state.params = params || null;
    var app = document.getElementById("app");
    if (app) {
      app.innerHTML = "";
      window.scrollTo(0, 0);
    }
    try {
      var out = fn(params || {});
      if (out && typeof out.catch === "function") {
        out.catch(function (e) {
          if (app) {
            var card = RE.el('<div class="card"></div>');
            var p = RE.el("<p></p>");
            p.textContent = (e && e.message) || "Something went wrong. Please try again.";
            card.appendChild(p);
            app.appendChild(card);
          }
        });
      }
    } catch (e) {
      if (app) {
        var card2 = RE.el('<div class="card"></div>');
        var p2 = RE.el("<p></p>");
        p2.textContent = (e && e.message) || "Something went wrong. Please try again.";
        card2.appendChild(p2);
        app.appendChild(card2);
      }
    }
    RE.renderNav(RE.state.role);
  };

  /** Home screen for the current role (after login / unlock / resume).
   *  Tries each registered candidate in order — modules name their
   *  home screens differently (doctor: "home", admin: "adminHome",
   *  patient: "myRecord"). */
  RE.goHome = function () {
    var candidates = { doctor: ["doctorHome", "home"], admin: ["adminHome", "home"], patient: ["myRecord", "myrecord", "patientRecord", "home"] };
    var list = candidates[RE.currentRole()] || ["home"];
    for (var i = 0; i < list.length; i++) {
      if (typeof RE.screens[list[i]] === "function") { RE.go(list[i]); return; }
    }
    RE.go(list[0]); // not registered yet: router falls back to welcome
  };

  /* ---------------- session expiry → lock screen ---------------- */
  /**
   * If the stored session is older than 1h of inactivity, show the
   * PIN-only lock screen. The server token is KEPT in storage on
   * purpose: `unlockwithpin` needs it as `oldToken` (it authenticates the
   * request), and the server session itself is 1-hour sliding
   * (unlock works while it expired < 24h ago). We never call
   * `logout` here — that would delete the server session and make
   * PIN-only unlock impossible.
   */
  RE.checkSessionExpiry = function () {
    if (!RE.state.token || RE.state.locked) return false;
    if (RE.isSessionExpired()) {
      RE.state.locked = true;
      RE.go("lock", { phone: RE.state.user ? RE.state.user.phone : "" });
      return true;
    }
    return false;
  };

  /* ------------- fallback auth screens (welcome + lock) ------------- */
  /**
   * auth.js OWNS the `welcome` and `lock` screens (it loads after this
   * file and registers the full versions). This function only registers
   * MINIMAL fallbacks, and ONLY when auth.js failed to load — so exactly
   * one definition of each screen ever exists (T3 #30). Called at the
   * start of RE.boot(), i.e. after every script has had a chance to
   * register. The fallback lock uses the REAL backend contract
   * (src/index.js `unlockwithpin` reads ONLY { pin, oldToken } — it
   * ignores body.token, the Authorization header and `phone`), and
   * adopts the fresh token via RE.setSession (same pattern as
   * settings.js Change-PIN step 1).
   */
  RE.ensureAuthFallbackScreens = function () {
    if (typeof RE.screens.welcome !== "function") {
      RE.screens.welcome = function () {
        var app = document.getElementById("app");
        if (!app) return;
        app.innerHTML =
          '<div class="screen-auth center">' +
          '<h1 class="brand-name" style="margin:12px 0 4px">Rehab Easy</h1>' +
          '<p class="muted">For Doctors &amp; Physiotherapists</p>' +
          '<h2 style="margin-top:20px">Salam</h2>' +
          '<div style="margin-top:20px;display:flex;flex-direction:column;gap:10px">' +
          '<button type="button" class="btn btn-primary" id="fb-go-login">Log In</button>' +
          '<button type="button" class="btn btn-ghost" id="fb-go-signup">Sign Up</button>' +
          '</div>' +
          '<p class="muted" style="margin-top:24px">Rehab Easy &copy; 2026</p>' +
          '</div>';
        var l = document.getElementById("fb-go-login");
        if (l) l.addEventListener("click", function () { RE.go("login"); });
        var s = document.getElementById("fb-go-signup");
        if (s) s.addEventListener("click", function () { RE.go("signup"); });
      };
    }
    if (typeof RE.screens.lock !== "function") {
      RE.screens.lock = function (params) {
        params = params || {};
        var phone = params.phone || (RE.state.user && RE.state.user.phone) || "";
        var name = (RE.state.user && RE.state.user.name) || "";
        var app = document.getElementById("app");
        if (!app) return;
        app.innerHTML =
          '<div class="screen-auth center">' +
          '<h1 class="brand-name" style="margin:12px 0 4px">Rehab Easy</h1>' +
          '<h2 style="margin-top:20px">' + RE.escape(RE.greet(name)) + '</h2>' +
          '<p class="muted">Enter your PIN to continue.</p>' +
          '<label for="fb-lock-pin" style="text-align:left">PIN</label>' +
          '<input id="fb-lock-pin" type="password" inputmode="numeric" pattern="[0-9]*" ' +
          'maxlength="8" autocomplete="current-password" placeholder="Enter your PIN">' +
          '<p class="field-error" id="fb-lock-error" role="alert"></p>' +
          '<button type="button" class="btn btn-primary" id="fb-lock-submit">Unlock</button>' +
          '<button type="button" class="link-btn" id="fb-lock-switch">Use a different account</button>' +
          (typeof RE.screens.forgotPin === "function"
            ? '<br><button type="button" class="link-btn" id="fb-lock-forgot">Forgot PIN?</button>'
            : "") +
          '</div>';
        var pinInput = document.getElementById("fb-lock-pin");
        var errEl = document.getElementById("fb-lock-error");
        var submit = document.getElementById("fb-lock-submit");
        if (pinInput) pinInput.focus();
        function doUnlock() {
          var pin = pinInput ? pinInput.value : "";
          if (!pin || pin.length < 4) {
            if (errEl) errEl.textContent = "Please enter your PIN.";
            return;
          }
          if (submit) { submit.disabled = true; submit.textContent = "Unlocking\u2026"; }
          // Exact backend shape: { pin, oldToken }. RE.api also injects
          // body.token + an Authorization header; the backend ignores
          // both for this action, so they are harmless here.
          RE.api("unlockwithpin", { pin: pin, oldToken: RE.state.token || "" }).then(function (res) {
            if (submit) { submit.disabled = false; submit.textContent = "Unlock"; }
            if (res && res.token) RE.setSession(res.token, RE.state.user);
            RE.state.locked = false;
            RE.touchActivity();
            RE.saveSession();
            RE.goHome();
          }).catch(function (err) {
            if (submit) { submit.disabled = false; submit.textContent = "Unlock"; }
            // Server session itself is gone (e.g. PIN was reset
            // elsewhere): no PIN can unlock it — back to full login.
            if (err && err.status === 401) {
              RE.clearSession();
              RE.toast(err.message);
              RE.go("welcome");
              return;
            }
            // Specific server error, verbatim (tries-left / 15-min lock).
            if (errEl) errEl.textContent = (err && err.message) || "Something went wrong. Please try again.";
            if (pinInput) { pinInput.value = ""; pinInput.focus(); }
          });
        }
        if (submit) submit.addEventListener("click", doUnlock);
        if (pinInput) pinInput.addEventListener("keydown", function (e) { if (e.key === "Enter") doUnlock(); });
        var sw = document.getElementById("fb-lock-switch");
        if (sw) sw.addEventListener("click", function () { RE.clearSession(); RE.go("welcome"); });
        var fb = document.getElementById("fb-lock-forgot");
        if (fb) fb.addEventListener("click", function () { RE.go("forgotPin", { phone: phone }); });
      };
    }
  };

  /* ---------------- boot ---------------- */
  RE.boot = async function () {
    // Fallback auth screens first: only registers welcome/lock if
    // auth.js failed to load (auth.js owns the full versions).
    RE.ensureAuthFallbackScreens();
    // Theme/language first so the first paint is already themed.
    var storedTheme = null, storedLang = null;
    try {
      storedTheme = localStorage.getItem(RE.THEME_KEY);
      storedLang = localStorage.getItem(RE.LANG_KEY);
    } catch (e) {}
    RE.state.theme = storedTheme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", RE.state.theme);
    RE.state.lang = storedLang || "en";
    document.documentElement.setAttribute("lang", RE.state.lang);

    var stored = RE.loadStoredSession();
    if (!stored || !stored.token) {
      RE.go("welcome");
    } else {
      RE.state.token = stored.token;
      RE.state.user = stored.user || null;
      RE.state.role = stored.user ? stored.user.role : null;
      RE.state.loginAt = stored.loginAt || null;
      RE.state.lastActivity = stored.lastActivity || stored.loginAt || 0;
      if (RE.state.user) RE.applyAccountPrefs(RE.state.user);
      if (RE.isSessionExpired()) {
        // >1h since last activity: PIN-only lock, no phone re-entry, no OTP.
        RE.state.locked = true;
        RE.go("lock", { phone: RE.state.user ? RE.state.user.phone : "" });
      } else {
        // <1h: resume. Validate the token; a dead server session (401)
        // goes to welcome, a network failure resumes offline-tolerant.
        try {
          var me = await RE.api("me", {});
          if (me && me.user) {
            RE.state.user = me.user;
            RE.state.role = me.user.role;
            RE.saveSession();
          }
          RE.goHome();
        } catch (e) {
          if (e && e.status === 401) {
            RE.clearSession();
            RE.go("welcome");
          } else {
            RE.goHome();
          }
        }
      }
    }

    // Re-check expiry when the user comes back, and once a minute.
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) RE.checkSessionExpiry();
    });
    window.addEventListener("focus", function () { RE.checkSessionExpiry(); });
    setInterval(function () { RE.checkSessionExpiry(); }, 60 * 1000);
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { RE.boot(); });
  } else {
    RE.boot();
  }
})();

/* ============================================================
   SCREEN CONTRACT — for auth.js / doctor.js / admin.js /
   patient.js / settings.js (other agents)
   ------------------------------------------------------------
   Register:  RE.screens.<name> = function (params) { ... }
   Each screen renders into #app (clear it first only if needed —
   RE.go already empties #app) and binds its own events.
   Do NOT re-create #app / #nav / dialog / toast roots.

   Expected screen names (as actually registered by the modules):
     welcome   (auth.js; shell fallback only if auth.js absent) — entry
     login     (auth.js)           — phone + PIN, then OTP step
     signup    (auth.js)           — role choice, details, OTP, PIN
     forgotPin (auth.js)           — forgot PIN; alias "forgot" -> forgotPin
     lock      (auth.js; shell fallback only if auth.js absent) — PIN-only
               unlock with { pin, oldToken } + fresh-token adoption
     pending / adminSetup (auth.js)
     doctorHome (doctor.js)        — doctor dashboard; "home" resolves here
     adminHome (admin.js)          — admin dashboard; "home" resolves here
     adminPanel (admin.js)         — admin panel; alias "admin" -> adminPanel
     loginActivity / doctorProfileAdmin (admin.js)
     patients / addPatient / patientDetail / sectionEdit / weekDetail /
       weekForm (doctor.js)
     doctorProfile (doctor.js)     — "profile" resolves here for doctors
     myRecord  (patient.js)        — patient's own record (nav tab);
                                     aliases: "myrecord" -> myRecord,
                                     "record" -> patientRecord
     patientProfile (patient.js)   — "profile" resolves here for patients
     settings  (settings.js)       — theme, language, backup, change PIN

   RE.go aliases (RE.SCREEN_ALIASES, only when the requested name is
   not registered): admin -> adminPanel, myrecord -> myRecord,
   record -> patientRecord, forgot -> forgotPin.
   RE.resolveScreen(screen): "home" -> doctorHome / adminHome /
   myRecord by role; "profile" -> doctorProfile / patientProfile by role.

   Shared helpers (use these, don't reinvent them):
     RE.api(action, body)          — POST /api/<action>; throws Error
                                     with the server's exact message.
                                     NEVER show a generic message
                                     instead of err.message.
     RE.go(screen, params)         — router (unknown -> welcome;
                                     aliases: admin->adminPanel,
                                     myrecord->myRecord, record->patientRecord)
     RE.goHome()                   — role home: doctor "home",
                                     admin "adminHome", patient "myRecord"
                                     (first registered candidate wins)
     RE.setSession(token, user)    — after loginverify success
     RE.logout()                   — server logout + welcome
     RE.toast(msg) / RE.showDialog({title, body, actions}) -> Promise
     RE.t(key, vars, fallback)     — i18n via RE.I18N, English fallback,
                                     then fallback, then the key itself
     RE.greet(name)                — "Salam, <First>" (never "Hello")
     RE.setTheme('dark'|'light') / RE.setLang(code)
     RE.el(html) / RE.escape(s)
     RE.state.{token,user,role,lang,theme,screen,params,locked}
     RE.touchActivity()            — refresh the 1h clock (RE.api
                                     already does this on success)

   API notes (backend src/index.js, DESIGN.md §5):
     - Actions are POST /api/<name>, e.g. loginstart {phone,pin},
       loginverify {phone,code} -> {token,user}, requestSignupCode,
       completeSignup, requestPasswordResetCode, resetPinWithCode,
       unlockwithpin is `unlockwithpin` {pin, oldToken} (oldToken =
       stored expired token; backend ignores body.token /
       Authorization / phone),
       me, updateProfile, updateSettings {language,mode,backupFrequency},
       getDoctorHome, listPatients, addPatient, getPatientRecord
       {patientId}, getMyRecord, saveSection, addWeek, addMedia,
       backupNow, listBackups, restoreBackup {backupId,confirm:"RESTORE"}.
     - Payments/appointments actions are REMOVED — do not call them.
     - OTP responses carry { emailed, note, testCode? }: testCode is
       returned ONLY in local dev (server flag ALLOW_TEST_CODE=1). Show
       the amber Test Only box ONLY when testCode is present; never
       show it when emailed === true or when there is no testCode.
     - Error shape: { ok:false, error:"<specific English message>" }.
       Always surface error verbatim (incl. tries-left / lock text).
   ============================================================ */
