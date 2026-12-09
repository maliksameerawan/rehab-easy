/* Rehab Easy — Settings screen + Backup UI + language/theme prefs
 * (public/settings.js)
 *
 * Owns: RE.screens.settings.
 * Shell (public/app.js, loaded BEFORE this file — see index.html)
 * provides: RE.api (THROWS an Error with the server's exact message
 * on { ok:false } — never resolves an error object), RE.go,
 * RE.t (English fallback), RE.toast, RE.showDialog, RE.state,
 * RE.setTheme, RE.setLang, RE.logout, RE.escape.
 * The guarded RE.setLang / RE.setTheme fallbacks below only exist
 * for the case this file ever loads without the shell; the shell's
 * versions win whenever they are present (they are, in the real app).
 *
 * API actions used (exact names from src/index.js — verified):
 *   me                   -> { user } incl. last_backup_at, language, mode
 *   updatesettings       -> { language, mode, backupFrequency }
 *                            (UI sends language/mode ONLY — it never
 *                            changes backupFrequency; the server keeps
 *                            its daily schedule.)
 *   backupnow            -> { backupId, sha256, byteSize }
 *   listbackups          -> { backups: [{id, kind, created_at, ...}] }
 *                            (doctor only; fallback source for Last backup)
 *   unlockwithpin        -> verifies the CURRENT PIN (step 1 of Change PIN)
 *                            REAL backend shape (src/index.js:425): the body
 *                            MUST carry { pin, oldToken } — oldToken is the
 *                            current session token (RE.state.token). The
 *                            shell's RE.api only attaches body.token /
 *                            Bearer, which unlockwithpin does NOT read, so
 *                            the oldToken field is passed explicitly here.
 *                            It DELETES the old session and returns a fresh
 *                            { token } — adopted via RE.setSession, or the
 *                            next call (requestchangepincode) fails auth.
 *   requestchangepincode -> issues the change_pin OTP
 *                            { emailed, note, testCode? }
 *   changepin            -> { pin: <new PIN>, code: <OTP> }
 *                            Ends ALL sessions — user must log in again.
 *
 * BACKUP UI — EXACT RULE (do not "improve" it):
 *   The Cloud Backup section shows ONLY (a) a "Backup Now" button and
 *   (b) one "Last backup: <date/time>" line. NOTHING else: no frequency
 *   text, no extra "Backup" lines, no Restore button, no Delete button
 *   anywhere in this UI. Auto-backup still runs daily 03:19 PKT
 *   server-side (wrangler.toml cron "19 22 * * *"); restore still
 *   exists server-side (restorebackup, needs confirm "RESTORE") but
 *   has NO UI button here — deliberately, per spec.
 *
 * CHANGE PIN FLOW: current PIN -> OTP -> new PIN + confirm -> success.
 *   Wrong PIN / wrong OTP show the server's own error text verbatim
 *   (it already carries the tries left). 3 wrong tries = 15-minute
 *   lock (server-side). OTP is 6 digits, 2 minutes, single-use.
 *   When email cannot be sent the server returns testCode and the
 *   amber "Test Only" box is shown; when emailed:true there is no
 *   testCode and the box stays hidden.
 *
 * THEME: ONLY Dark / Light. One single toggle button. No Ocean,
 * Forest, Plum, Sunset, Slate or any other theme exists anywhere.
 *
 * LANGUAGE: popup menu opens directly below the Language row (top of
 * Settings). RTL for ur / ar / fa (document.dir — the shell's
 * setLang does not set dir, so this screen sets it itself).
 * Language/theme changes are also saved to the server via
 * updatesettings (fire-and-forget) so they survive a new device/login.
 *
 * ADMIN PANEL: last row, Admin role only, navigates to
 * RE.go('adminPanel'). Login Activity is owned by admin.js
 * (RE.screens.loginActivity) — it is NOT rendered here.
 *
 * No payment or appointment code exists in this file (both removed).
 * No API key, password, PIN, OTP or token is written anywhere here.
 */
(function () {
  "use strict";
  var RE = (window.RE = window.RE || {});
  RE.screens = RE.screens || {};
  RE.state = RE.state || {};

  var OWNER_WHATSAPP = "+92 339 4126983";
  var OWNER_WHATSAPP_LINK = "https://wa.me/923394126983";
  var OWNER_EMAIL = "rehabeasyapp@gmail.com";

  /* ------------------------------------------------ helpers */
  function t(key, vars) {
    return (typeof RE.t === "function" ? RE.t(key, vars) : key);
  }
  function esc(s) {
    if (typeof RE.escape === "function") return RE.escape(s);
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function toast(msg) {
    if (typeof RE.toast === "function") { RE.toast(msg); return; }
    var el = document.getElementById("re-settings-status");
    if (el) { el.textContent = msg; el.style.display = "block"; }
  }
  /* RE.api THROWS on error (shell contract) — callers must try/catch
   * and show err.message verbatim. This wrapper only normalises the
   * "no shell yet" case; it never hides a server error. */
  async function api(action, body) {
    if (typeof RE.api === "function") return RE.api(action, body || {});
    throw new Error(t("error"));
  }
  function fmtDateTime(ms) {
    if (!ms) return null;
    try {
      return new Date(ms).toLocaleString(undefined, {
        timeZone: "Asia/Karachi",
        year: "numeric", month: "short", day: "numeric",
        hour: "2-digit", minute: "2-digit"
      });
    } catch (e) { return new Date(ms).toLocaleString(); }
  }
  function currentLang() { return (RE.state && RE.state.lang) || "en"; }
  function currentTheme() { return (RE.state && RE.state.theme) || "dark"; }
  function langName(code) {
    var found = (RE.LANGUAGES || []).filter(function (l) { return l.code === code; })[0];
    return found ? found.name : code;
  }
  function applyDir(code) {
    document.documentElement.dir =
      (RE.RTL_LANGS || ["ur", "ar", "fa"]).indexOf(code) !== -1 ? "rtl" : "ltr";
  }
  /* Save one pref to the server without blocking the UI. Failures are
   * silent — the local pref already applied; the server is a backup. */
  function savePref(patch) {
    if (!RE.state.user) return;
    api("updatesettings", patch).catch(function () {});
  }

  /* Fallback RE.setLang / RE.setTheme — only used if the shell never
   * defined them. In the real app the shell's versions win. */
  if (typeof RE.setLang !== "function") {
    RE.setLang = function (code) {
      if (!RE.I18N || !RE.I18N[code]) code = "en";
      RE.state.lang = code;
      document.documentElement.setAttribute("lang", code === "roman" ? "ur" : code);
      applyDir(code);
      savePref({ language: code });
      if (RE.state.screen) RE.go(RE.state.screen, RE.state.params || {});
      return code;
    };
  }
  if (typeof RE.setTheme !== "function") {
    RE.setTheme = function (mode) {
      if (mode !== "dark" && mode !== "light") return currentTheme();
      RE.state.theme = mode;
      document.documentElement.setAttribute("data-theme", mode);
      savePref({ mode: mode });
      return mode;
    };
  }

  /* Email fields auto-lowercase while typing (delegated, whole app). */
  if (!window.__reEmailLowercaseBound) {
    window.__reEmailLowercaseBound = true;
    document.addEventListener("input", function (e) {
      var el = e.target;
      if (el && el.tagName === "INPUT" && el.type === "email") {
        var pos = el.selectionStart;
        var low = el.value.toLowerCase();
        if (low !== el.value) {
          el.value = low;
          try { el.setSelectionRange(pos, pos); } catch (err) {}
        }
      }
    });
  }

  /* --------------------------------------------------- settings screen */
  RE.screens.settings = function (params) {
    var app = document.getElementById("app");
    if (!app) return;
    RE.state.screen = "settings";
    var user = RE.state.user || {};
    var lang = currentLang();
    var theme = currentTheme();
    var isAdmin = user.role === "admin";
    applyDir(lang);

    /* Last backup: prefer the cached user record; refresh from the
     * server (me, then listbackups for doctors) after first paint. */
    var lastBackupMs = user.last_backup_at || null;
    var lastBackupText = lastBackupMs ? fmtDateTime(lastBackupMs) : t("noBackupYet");

    app.innerHTML =
      '<div class="re-settings">' +
      "<h1>" + esc(t("settings")) + "</h1>" +
      '<p id="re-settings-status" class="muted" style="display:none" role="status"></p>' +

      /* 1 — LANGUAGE (top of Settings; popup opens directly below it) */
      '<section class="card">' +
        '<button type="button" id="re-lang-btn" class="list-item" aria-haspopup="true" aria-expanded="false">' +
          "<span><strong>" + esc(t("language")) + "</strong></span>" +
          '<span style="margin-left:auto" id="re-lang-current">' + esc(langName(lang)) + " ▾</span>" +
        "</button>" +
        '<div id="re-lang-menu" class="list" hidden></div>' +
      "</section>" +

      /* 2 — THEME: single button, Dark / Light only */
      '<section class="card">' +
        "<h2>" + esc(t("theme")) + "</h2>" +
        '<p class="muted">' + esc(theme === "dark" ? t("themeDark") : t("themeLight")) + "</p>" +
        '<button type="button" id="re-theme-btn" class="btn btn-ghost">' +
          esc(theme === "dark" ? t("themeSwitchToLight") : t("themeSwitchToDark")) +
        "</button>" +
      "</section>" +

      /* 3 — CLOUD BACKUP: Backup Now button + Last backup line ONLY.
       * No frequency text, no Restore button, no Delete button. */
      '<section class="card" id="re-backup-card">' +
        "<h2>" + esc(t("backup")) + "</h2>" +
        '<button type="button" id="re-backup-now" class="btn btn-primary">' +
          esc(t("backupNow")) +
        "</button>" +
        '<p class="muted" id="re-last-backup" style="margin-top:12px;margin-bottom:0">' +
          esc(t("lastBackup")) + ": " + esc(lastBackupText) +
        "</p>" +
      "</section>" +

      /* 4 — CHANGE PIN (3 steps in one card) */
      '<section class="card" id="re-pin-card">' +
        "<h2>" + esc(t("changePin")) + "</h2>" +
        '<div id="re-pin-steps">' +
          /* Step 1 — current PIN */
          '<div class="re-pin-step" data-step="1">' +
            '<p class="muted">' + esc(t("stepOf", { a: 1, b: 3 })) + "</p>" +
            '<label for="re-pin-current">' + esc(t("currentPin")) + "</label>" +
            '<input id="re-pin-current" type="password" inputmode="numeric" ' +
              'autocomplete="current-password" maxlength="8" placeholder="••••" />' +
            '<p class="field-error" id="re-pin-err-1" role="alert"></p>' +
            '<button type="button" id="re-pin-next-1" class="btn btn-primary">' +
              esc(t("verifyAndContinue")) +
            "</button>" +
          "</div>" +
          /* Step 2 — OTP */
          '<div class="re-pin-step" data-step="2" hidden>' +
            '<p class="muted">' + esc(t("stepOf", { a: 2, b: 3 })) + "</p>" +
            "<h3>" + esc(t("enterOtp")) + "</h3>" +
            '<p class="muted">' + esc(t("otpSentTo")) + " " + esc(t("otpValid2Min")) + "</p>" +
            '<div id="re-pin-testbox" class="test-only" hidden>' +
              "<strong>" + esc(t("testOnly")) + "</strong>" +
              '<span class="code" id="re-pin-testcode"></span>' +
            "</div>" +
            '<label for="re-pin-otp">' + esc(t("enterOtp")) + "</label>" +
            '<input id="re-pin-otp" type="text" inputmode="numeric" ' +
              'autocomplete="one-time-code" maxlength="6" placeholder="123456" />' +
            '<p class="field-error" id="re-pin-err-2" role="alert"></p>' +
            '<button type="button" id="re-pin-resend" class="link-btn">' + esc(t("resendCode")) + "</button>" +
            '<button type="button" id="re-pin-next-2" class="btn btn-primary">' +
              esc(t("verifyAndContinue")) +
            "</button>" +
          "</div>" +
          /* Step 3 — new PIN + confirm */
          '<div class="re-pin-step" data-step="3" hidden>' +
            '<p class="muted">' + esc(t("stepOf", { a: 3, b: 3 })) + "</p>" +
            '<label for="re-pin-new">' + esc(t("newPin")) + "</label>" +
            '<input id="re-pin-new" type="password" inputmode="numeric" ' +
              'autocomplete="new-password" maxlength="8" placeholder="••••" />' +
            '<label for="re-pin-confirm">' + esc(t("confirmNewPin")) + "</label>" +
            '<input id="re-pin-confirm" type="password" inputmode="numeric" ' +
              'autocomplete="new-password" maxlength="8" placeholder="••••" />' +
            '<p class="field-error" id="re-pin-err-3" role="alert"></p>' +
            '<button type="button" id="re-pin-save" class="btn btn-primary">' +
              esc(t("save")) +
            "</button>" +
          "</div>" +
          /* Done */
          '<div class="re-pin-step" data-step="done" hidden>' +
            "<p><strong>✓ " + esc(t("pinChanged")) + "</strong></p>" +
            '<p class="muted">' + esc(t("pinChangedLoginAgain")) + "</p>" +
            '<button type="button" id="re-pin-login-again" class="btn btn-primary">' +
              esc(t("loginAgain")) +
            "</button>" +
          "</div>" +
        "</div>" +
      "</section>" +

      /* 5 — QUERIES (as-is) */
      '<section class="card">' +
        "<h2>" + esc(t("queries")) + "</h2>" +
        '<p class="muted">' + esc(t("queriesHelp")) + "</p>" +
        '<p><a href="' + OWNER_WHATSAPP_LINK + '" target="_blank" rel="noopener">' +
          esc(t("whatsapp")) + ": " + esc(OWNER_WHATSAPP) + "</a></p>" +
        '<p style="margin-bottom:0"><a href="mailto:' + OWNER_EMAIL + '">' +
          esc(t("email")) + ": " + esc(OWNER_EMAIL) + "</a></p>" +
      "</section>" +

      /* 6 — ADMIN PANEL: last, Admin-only (admin.js owns the tab) */
      (isAdmin
        ? '<section class="card">' +
          '<button type="button" id="re-admin-panel-btn" class="btn btn-ghost">' +
            esc(t("adminPanel")) + " ›" +
          "</button></section>"
        : "") +
      "</div>";

    /* ---- Language popup (directly below the Language row) ---- */
    var langBtn = document.getElementById("re-lang-btn");
    var langMenu = document.getElementById("re-lang-menu");
    function renderLangMenu() {
      langMenu.innerHTML = (RE.LANGUAGES || []).map(function (l) {
        return '<button type="button" class="list-item' + (l.code === lang ? " active" : "") +
          '" data-lang="' + esc(l.code) + '">' +
          esc(l.name) + (l.code === lang ? " ✓" : "") + "</button>";
      }).join("");
    }
    renderLangMenu();
    langBtn.addEventListener("click", function () {
      var open = langMenu.hidden;
      langMenu.hidden = !open;
      langBtn.setAttribute("aria-expanded", String(open));
    });
    langMenu.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-lang]");
      if (!btn) return;
      var code = btn.getAttribute("data-lang");
      langMenu.hidden = true;
      langBtn.setAttribute("aria-expanded", "false");
      RE.setLang(code);          // shell version: applies + re-renders
      applyDir(code);            // shell setLang does not set dir (RTL)
      savePref({ language: code });
      toast(t("settingsSaved"));
    });

    /* ---- Theme: single toggle button ---- */
    document.getElementById("re-theme-btn").addEventListener("click", function () {
      var next = currentTheme() === "dark" ? "light" : "dark";
      RE.setTheme(next);
      savePref({ mode: next });
      RE.screens.settings({});   // re-render so label + value switch
      toast(t("settingsSaved"));
    });

    /* ---- Backup: refresh Last backup from the server (silent) ---- */
    function setLastBackup(ms) {
      var el = document.getElementById("re-last-backup");
      if (el) el.textContent = t("lastBackup") + ": " + (ms ? fmtDateTime(ms) : t("noBackupYet"));
    }
    api("me", {}).then(function (r) {
      if (r && r.user && r.user.last_backup_at) {
        lastBackupMs = r.user.last_backup_at;
        RE.state.user = Object.assign({}, RE.state.user, r.user);
        setLastBackup(lastBackupMs);
      } else if (user.role === "doctor") {
        return api("listbackups", {}).then(function (lb) {
          if (lb && lb.backups && lb.backups.length) setLastBackup(lb.backups[0].created_at);
        });
      }
    }).catch(function () { /* Last backup line keeps its cached value */ });

    document.getElementById("re-backup-now").addEventListener("click", async function () {
      var btn = this;
      btn.disabled = true;
      btn.textContent = t("backingUp");
      try {
        var r = await api("backupnow", {});
        if (r && r.ok !== false) {
          var nowMs = Date.now();
          setLastBackup(nowMs);
          if (RE.state.user) RE.state.user.last_backup_at = nowMs;
          toast(t("backupDone"));
        }
      } catch (err) {
        /* Server error verbatim (shell RE.api throws it). */
        toast((err && err.message) || t("backupFailed"));
      } finally {
        btn.disabled = false;
        btn.textContent = t("backupNow");
      }
    });

    /* ---- Change PIN: 3 steps ---- */
    function showStep(n) {
      document.querySelectorAll("#re-pin-steps .re-pin-step").forEach(function (s) {
        s.hidden = String(s.getAttribute("data-step")) !== String(n);
      });
    }
    function showErr(id, msg) {
      var el = document.getElementById(id);
      if (el) el.textContent = msg || "";
    }
    function validPin(v) { return /^\d{4,8}$/.test(v); }

    /* Step 1 — verify CURRENT PIN via unlockwithpin. */
    document.getElementById("re-pin-next-1").addEventListener("click", async function () {
      var pin = document.getElementById("re-pin-current").value.trim();
      if (!validPin(pin)) { showErr("re-pin-err-1", t("pinMustBe")); return; }
      showErr("re-pin-err-1", null);
      var btn = this; btn.disabled = true;
      try {
        var unlockRes = await api("unlockwithpin", { pin: pin, oldToken: (RE.state && RE.state.token) || "" });
        /* unlockwithpin deletes the old session and returns a fresh token —
         * adopt it, or the next call (requestchangepincode) fails auth. */
        if (unlockRes && unlockRes.token && typeof RE.setSession === "function") {
          RE.setSession(unlockRes.token, RE.state.user);
        }
        await requestOtp();
      } catch (err) {
        /* Server text already carries tries left / 15-min lock. */
        showErr("re-pin-err-1", (err && err.message) || t("pinIncorrect"));
      } finally { btn.disabled = false; }
    });

    /* Step 2 — request the change_pin OTP. Test Only box ONLY when
     * the server returns testCode (emailed:false); hidden when emailed. */
    async function requestOtp() {
      try {
        var r = await api("requestchangepincode", {});
        var box = document.getElementById("re-pin-testbox");
        if (r && r.testCode) {
          document.getElementById("re-pin-testcode").textContent = r.testCode;
          box.hidden = false;
        } else if (box) { box.hidden = true; }
        showStep(2);
        var otp = document.getElementById("re-pin-otp");
        if (otp) otp.focus();
      } catch (err) {
        showErr("re-pin-err-1", (err && err.message) || t("error"));
      }
    }
    document.getElementById("re-pin-resend").addEventListener("click", function () {
      showErr("re-pin-err-2", null);
      requestOtp();
    });
    document.getElementById("re-pin-next-2").addEventListener("click", function () {
      var code = document.getElementById("re-pin-otp").value.trim();
      if (!/^\d{6}$/.test(code)) { showErr("re-pin-err-2", t("codeIncorrect")); return; }
      showErr("re-pin-err-2", null);
      showStep(3);
      var np = document.getElementById("re-pin-new");
      if (np) np.focus();
    });

    /* Step 3 — new PIN + confirm -> changepin. Wrong OTP is caught
     * here by the server (code is verified at change time). */
    document.getElementById("re-pin-save").addEventListener("click", async function () {
      var code = document.getElementById("re-pin-otp").value.trim();
      var np = document.getElementById("re-pin-new").value.trim();
      var cf = document.getElementById("re-pin-confirm").value.trim();
      if (!validPin(np)) { showErr("re-pin-err-3", t("pinMustBe")); return; }
      if (np !== cf) { showErr("re-pin-err-3", t("pinsDoNotMatch")); return; }
      showErr("re-pin-err-3", null);
      var btn = this; btn.disabled = true;
      try {
        await api("changepin", { pin: np, code: code });
        showStep("done");
      } catch (err) {
        /* Wrong/expired OTP -> server text (tries left / lock).
         * Step back to the OTP step so the user can retry. */
        showErr("re-pin-err-2", (err && err.message) || t("codeIncorrect"));
        showStep(2);
      } finally { btn.disabled = false; }
    });

    document.getElementById("re-pin-login-again").addEventListener("click", function () {
      /* changepin ends all sessions server-side — log in again. */
      if (typeof RE.logout === "function") RE.logout();
      else if (typeof RE.go === "function") RE.go("welcome");
    });

    /* ---- Admin Panel button (Admin only; row rendered above) ---- */
    var adminBtn = document.getElementById("re-admin-panel-btn");
    if (adminBtn) {
      adminBtn.addEventListener("click", function () {
        if (typeof RE.go === "function") RE.go("adminPanel");
      });
    }
  };
})();
