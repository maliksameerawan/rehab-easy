/* Rehab Easy — patient screens (public/patient.js)
 *
 * Screens: myRecord, patientProfile (+ patientRecord alias).
 * Patient sees ONLY their own record.
 * Doctor shown by NAME only. No media-limit text anywhere.
 * API actions used: getmyrecord, me, setmyphoto, deletemyphoto.
 * Server error strings are shown exactly as returned (never replaced
 * with a generic message when the server gave a specific one).
 * No API key, password, PIN, OTP or token is written anywhere here.
 */
(function () {
  "use strict";

  var WHATSAPP_NUMBER = "+92 339 4126983";
  var WHATSAPP_LINK = "https://wa.me/923394126983";
  var QUERIES_EMAIL = "rehabeasyapp@gmail.com";

  function RE() { return window.RE || null; }

  function t(key, fallback) {
    try {
      var r = RE();
      if (r && typeof r.t === "function") {
        var v = r.t(key);
        if (typeof v === "string" && v && v !== key) return v;
      }
    } catch (e) { /* fall through to fallback */ }
    return fallback;
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function el(id) { return document.getElementById(id); }

  function appRoot() {
    var root = el("app");
    if (!root) {
      root = document.createElement("div");
      root.id = "app";
      document.body.appendChild(root);
    }
    return root;
  }

  function toast(msg) {
    try {
      var r = RE();
      if (r && typeof r.toast === "function") { r.toast(msg); return; }
    } catch (e) { /* ignore */ }
    try { window.alert(msg); } catch (e2) { /* ignore */ }
  }

  /* Call RE.api and normalise the result. Returns the parsed object, or
   * { ok:false, error:<specific message> } — the server's own message
   * is always preserved. */
  async function api(action, body) {
    var r = RE();
    if (!r || typeof r.api !== "function") {
      return { ok: false, error: "Could not reach the server. Please try again." };
    }
    try {
      var res = await r.api(action, body || {});
      if (res && typeof res.json === "function") {
        try { res = await res.json(); } catch (e) { /* keep as-is */ }
      }
      if (res && typeof res === "object") {
        if (res.ok === false && !res.error) res.error = "The server could not complete this. Please try again.";
        return res;
      }
      return { ok: false, error: "The server returned an unexpected response. Please try again." };
    } catch (err) {
      var msg = err && err.message ? String(err.message) : "";
      if (msg && msg !== "Failed to fetch") return { ok: false, error: msg };
      return { ok: false, error: "Could not reach the server. Please check your connection and try again." };
    }
  }

  function showError(root, error, retryFn) {
    root.innerHTML =
      '<div class="pe-card pe-error" role="alert">' +
        '<p>' + esc(error || "Could not load this. Please try again.") + "</p>" +
        (retryFn ? '<button type="button" class="pe-btn" data-pe-retry="1">' + esc(t("common.retry", "Try again")) + "</button>" : "") +
      "</div>";
    if (retryFn) {
      var btn = root.querySelector("[data-pe-retry]");
      if (btn) btn.addEventListener("click", retryFn);
    }
  }

  function showLoading(root, text) {
    root.innerHTML = '<div class="pe-card"><p class="pe-muted">' + esc(text || t("common.loading", "Loading…")) + "</p></div>";
  }

  function initials(name) {
    var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "?";
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  }

  function fmtDate(iso) {
    if (!iso) return "";
    try {
      var d = new Date(String(iso).length === 10 ? iso + "T00:00:00" : iso);
      if (isNaN(d.getTime())) return String(iso);
      return d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
    } catch (e) { return String(iso); }
  }

  function textOrEmpty(value) {
    var v = String(value == null ? "" : value).trim();
    return v || t("patient.nothingWritten", "Nothing written yet.");
  }

  function isImage(m) {
    return m.media_type === "image" || (m.mime_type || "").indexOf("image/") === 0;
  }
  function isVideo(m) {
    return m.media_type === "video" || (m.mime_type || "").indexOf("video/") === 0;
  }

  /* Read-only media grid. No headings or limit lines are rendered here;
   * the caller only renders the "Media" heading when items exist. */
  // M5 (audit 2026-12-10): only https:/blob: media URLs are rendered.
  // Anything else (javascript:, data:text/html, http:) is dropped.
  function safeMediaUrl(u) {
    if (typeof u !== "string" || !u) return false;
    try { var pr = new URL(u).protocol; return pr === "https:" || pr === "blob:"; } catch (e) { return false; }
  }
  function mediaGrid(items) {
    items = (items || []).filter(function (m) { return m && m.storage_url && safeMediaUrl(m.storage_url); });
    if (!items.length) return "";
    var html = '<div class="pe-media-grid">';
    items.forEach(function (m) {
      var url = esc(m.storage_url);
      var name = esc(m.file_name || "");
      if (isVideo(m)) {
        html += '<figure class="pe-media-item">' +
          '<video src="' + url + '" controls preload="metadata" playsinline></video>' +
          '<span class="pe-play-badge" aria-hidden="true">&#9654;</span>' +
          (name ? '<figcaption>' + name + "</figcaption>" : "") +
          "</figure>";
      } else {
        html += '<figure class="pe-media-item">' +
          '<a href="' + url + '" target="_blank" rel="noopener">' +
          '<img src="' + url + '" alt="' + (name || "Photo") + '" loading="lazy"></a>' +
          (name ? '<figcaption>' + name + "</figcaption>" : "") +
          "</figure>";
      }
    });
    return html + "</div>";
  }

  function sectionBlock(number, title, text, mediaItems) {
    var media = mediaGrid(mediaItems);
    return '<section class="pe-card">' +
      "<h2>" + number + ". " + esc(title) + "</h2>" +
      '<p class="pe-text">' + esc(textOrEmpty(text)) + "</p>" +
      (media ? "<h3>" + esc(t("patient.media", "Media")) + "</h3>" + media : "") +
      "</section>";
  }

  function weekStatusLabel(status) {
    if (status === "current") return t("patient.currentWeek", "Current week");
    if (status === "upcoming") return t("patient.upcomingWeek", "Upcoming");
    return t("patient.notAddedYet", "Not added yet");
  }

  function weekCard(w) {
    var n = w.week_number != null ? w.week_number : "";
    var status = w.status || (w.start_date ? "upcoming" : "not_added");
    var html = '<section class="pe-card">' +
      "<h2>" + esc(t("patient.week", "Week") + (n !== "" ? " " + n : "")) + "</h2>" +
      '<p class="pe-status">' + esc(weekStatusLabel(status)) +
      (w.start_date ? " &middot; " + esc(fmtDate(w.start_date)) : "") + "</p>";
    [["exercises", t("patient.exercises", "Exercises")],
     ["outcomes", t("patient.outcomes", "Outcomes")],
     ["goals", t("patient.goals", "Goals")]].forEach(function (pair) {
      html += "<h3>" + esc(pair[1]) + "</h3>" +
        '<p class="pe-text">' + esc(textOrEmpty(w[pair[0]])) + "</p>";
    });
    var media = mediaGrid(w.media || []);
    if (media) html += "<h3>" + esc(t("patient.media", "Media")) + "</h3>" + media;
    return html + "</section>";
  }

  /* ---------------------------------------------------------- myRecord */
  async function myRecord() {
    var root = appRoot();
    showLoading(root, t("patient.loadingRecord", "Loading your record…"));
    var res = await api("getmyrecord", {});
    if (!res.ok) {
      showError(root, res.error, function () { myRecord(); });
      return;
    }
    // Defence in depth: the server already filters to current / upcoming /
    // not-added weeks only; drop anything else here too.
    var weeks = (res.weeks || []).filter(function (w) {
      return w.status === "current" || w.status === "upcoming" || w.status === "not_added";
    });
    var p = res.patient || {};
    var sections = res.sections || {};
    var sectionMedia = res.sectionMedia || {};
    var name = p.name || "";
    var firstName = String(name).trim().split(/\s+/)[0] || "";

    var html = '<div class="pe-screen">' +
      '<header class="pe-header"><h1>' + esc(t("patient.greeting", "Salam") + (firstName ? ", " + firstName : "")) + "</h1></header>" +

      '<section class="pe-card pe-identity">' +
        (p.photo_url
          ? '<img class="pe-avatar" src="' + esc(p.photo_url) + '" alt="">'
          : '<span class="pe-avatar pe-avatar-initials" aria-hidden="true">' + esc(initials(name)) + "</span>") +
        '<div><h2>' + esc(name || t("patient.yourRecord", "My Record")) + "</h2>" +
        '<dl class="pe-facts">' +
          (p.age != null && p.age !== "" ? "<div><dt>" + esc(t("patient.age", "Age")) + "</dt><dd>" + esc(p.age) + "</dd></div>" : "") +
          (p.gender ? "<div><dt>" + esc(t("patient.gender", "Gender")) + "</dt><dd>" + esc(p.gender) + "</dd></div>" : "") +
          (p.condition ? "<div><dt>" + esc(t("patient.condition", "Condition")) + "</dt><dd>" + esc(p.condition) + "</dd></div>" : "") +
          (p.diagnosis ? "<div><dt>" + esc(t("patient.diagnosis", "Diagnosis")) + "</dt><dd>" + esc(p.diagnosis) + "</dd></div>" : "") +
        "</dl></div>" +
      "</section>" +

      (res.doctorName
        ? '<p class="pe-doctor">' + esc(t("patient.yourDoctor", "Your doctor") + ": " + res.doctorName) + "</p>"
        : "") +

      sectionBlock(1, t("patient.documentation", "Documentation"), sections.documentation, sectionMedia.documentation) +
      sectionBlock(2, t("patient.history", "History"), sections.history, sectionMedia.history) +
      sectionBlock(3, t("patient.assessmentPlan", "Assessment Plan"), sections.assessment, sectionMedia.assessment) +

      '<h2 class="pe-section-title">' + esc(t("patient.treatmentWeeks", "Treatment Weeks")) + "</h2>";

    if (!weeks.length) {
      html += '<section class="pe-card"><p class="pe-text">' + esc(t("patient.nothingWritten", "Nothing written yet.")) + "</p></section>";
    } else {
      weeks.forEach(function (w) { html += weekCard(w); });
    }
    html += "</div>";

    root.innerHTML = html;
    injectStyles();
  }

  /* ------------------------------------------------------ patientProfile */
  var profileState = { user: null, record: null };

  function renderProfile(root) {
    var user = profileState.user || {};
    var p = (profileState.record && profileState.record.patient) || {};
    var photo = user.photo_url || p.photo_url || "";
    if (photo && !(function (u) { try { var pr = new URL(u).protocol; return pr === "https:" || pr === "blob:" || /^data:image\//i.test(u); } catch (e) { return false; } })(photo)) photo = "";
    var name = p.name || user.name || "";
    var firstName = String(name).trim().split(/\s+/)[0] || "";

    root.innerHTML =
      '<div class="pe-screen">' +
      '<header class="pe-header"><h1>' + esc(t("patient.greeting", "Salam") + (firstName ? ", " + firstName : "")) + "</h1></header>" +

      '<section class="pe-card pe-profile">' +
        '<div class="pe-photo-wrap">' +
          (photo
            ? '<img class="pe-avatar pe-avatar-lg" src="' + esc(photo) + '" alt="">'
            : '<span class="pe-avatar pe-avatar-lg pe-avatar-initials" aria-hidden="true">' + esc(initials(name)) + "</span>") +
          '<button type="button" class="pe-camera" id="pe-photo-btn" aria-label="' + esc(t("patient.changePhoto", "Change photo")) + '" title="' + esc(t("patient.changePhoto", "Change photo")) + '">&#128247;</button>' +
          '<input type="file" id="pe-photo-input" accept="image/*" hidden>' +
        "</div>" +
        "<h2>" + esc(name) + "</h2>" +
        '<dl class="pe-facts">' +
          (p.age != null && p.age !== "" ? "<div><dt>" + esc(t("patient.age", "Age")) + "</dt><dd>" + esc(p.age) + "</dd></div>" : "") +
          (p.gender ? "<div><dt>" + esc(t("patient.gender", "Gender")) + "</dt><dd>" + esc(p.gender) + "</dd></div>" : "") +
          (p.condition ? "<div><dt>" + esc(t("patient.condition", "Condition")) + "</dt><dd>" + esc(p.condition) + "</dd></div>" : "") +
          (p.diagnosis ? "<div><dt>" + esc(t("patient.diagnosis", "Diagnosis")) + "</dt><dd>" + esc(p.diagnosis) + "</dd></div>" : "") +
          (user.phone ? "<div><dt>" + esc(t("patient.phone", "Phone")) + "</dt><dd>" + esc(user.phone) + "</dd></div>" : "") +
          (user.email ? "<div><dt>" + esc(t("patient.email", "Email")) + "</dt><dd>" + esc(user.email) + "</dd></div>" : "") +
        "</dl>" +
        (photo
          ? '<p class="pe-photo-error" id="pe-photo-msg" role="status"></p>' +
            '<button type="button" class="pe-btn pe-btn-danger" id="pe-photo-remove">' + esc(t("patient.removePhoto", "Remove photo")) + "</button>"
          : '<p class="pe-photo-error" id="pe-photo-msg" role="status"></p>') +
      "</section>" +

      '<section class="pe-card">' +
        "<h2>" + esc(t("patient.queries", "Queries")) + "</h2>" +
        '<p class="pe-text">' +
          '<a href="' + WHATSAPP_LINK + '" target="_blank" rel="noopener">WhatsApp: ' + esc(WHATSAPP_NUMBER) + "</a><br>" +
          '<a href="mailto:' + QUERIES_EMAIL + '">' + esc(QUERIES_EMAIL) + "</a>" +
        "</p>" +
      "</section>" +
      "</div>";

    injectStyles();

    var input = el("pe-photo-input");
    var btn = el("pe-photo-btn");
    if (btn && input) btn.addEventListener("click", function () { input.click(); });
    if (input) input.addEventListener("change", function () {
      if (input.files && input.files[0]) uploadPhoto(root, input.files[0]);
      input.value = "";
    });
    var removeBtn = el("pe-photo-remove");
    if (removeBtn) removeBtn.addEventListener("click", function () { confirmRemovePhoto(root); });
  }

  async function patientProfile() {
    var root = appRoot();
    showLoading(root, t("patient.loadingProfile", "Loading your profile…"));
    var meRes = await api("me", {});
    if (!meRes.ok) { showError(root, meRes.error, function () { patientProfile(); }); return; }
    profileState.user = meRes.user || null;
    // Record details (name / age / condition / diagnosis) come from the
    // patient's own record; a failure here must not block the profile.
    var recRes = await api("getmyrecord", {});
    if (recRes.ok) profileState.record = recRes;
    renderProfile(root);
  }

  /* Compress to a small JPEG data URL and save it as the patient's own
   * account photo via setmyphoto. The server stores the URL string. */
  function uploadPhoto(root, file) {
    var msgEl = el("pe-photo-msg");
    function failMsg(m) { if (msgEl) msgEl.textContent = m; else toast(m); }
    if (!file || (file.type && file.type.indexOf("image/") !== 0)) {
      failMsg(t("patient.photoNotImage", "Please choose a picture file."));
      return;
    }
    var reader = new FileReader();
    reader.onerror = function () { failMsg("Could not read that picture. Please try a different picture."); };
    reader.onload = function () {
      var img = new Image();
      img.onerror = function () { failMsg("Could not read that picture. Please try a different picture."); };
      img.onload = async function () {
        try {
          var maxSide = 640;
          var scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          var w = Math.max(1, Math.round(img.width * scale));
          var h = Math.max(1, Math.round(img.height * scale));
          var canvas = document.createElement("canvas");
          canvas.width = w; canvas.height = h;
          var ctx = canvas.getContext("2d");
          if (!ctx) { failMsg("Could not read that picture. Please try a different picture."); return; }
          ctx.drawImage(img, 0, 0, w, h);
          var dataUrl = canvas.toDataURL("image/jpeg", 0.82);
          /* Technical cap only (D1 2 MB row limit), NOT a user upload limit:
           * refuse client-side with a specific message instead of a cryptic
           * server failure. Threshold ~1.5 MB, same as doctor.js. */
          if (!dataUrl || dataUrl.length > 1500000) {
            failMsg(t("patient.photoTooLarge", "This picture is too large to save. Please choose a smaller picture."));
            return;
          }
          if (msgEl) msgEl.textContent = t("common.saving", "Saving…");
          var res = await api("setmyphoto", { photoUrl: dataUrl });
          if (!res.ok) { failMsg(res.error); return; }
          var url = res.photoUrl || dataUrl;
          if (profileState.user) profileState.user.photo_url = url;
          try { var r = RE(); if (r && r.state && r.state.user) r.state.user.photo_url = url; } catch (e) { /* ignore */ }
          renderProfile(root);
          toast(t("patient.photoSaved", "Your photo was saved."));
        } catch (e) {
          failMsg(e && e.message ? String(e.message) : "Could not save that picture. Please try again.");
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  }

  function confirmRemovePhoto(root) {
    var overlay = document.createElement("div");
    overlay.className = "pe-modal-overlay";
    overlay.innerHTML =
      '<div class="pe-modal" role="alertdialog" aria-label="' + esc(t("patient.removePhoto", "Remove photo")) + '">' +
        "<h2>" + esc(t("patient.removePhoto", "Remove photo")) + "</h2>" +
        "<p>" + esc(t("patient.removePhotoConfirm", "Remove your profile photo?")) + "</p>" +
        '<div class="pe-modal-actions">' +
          '<button type="button" class="pe-btn" data-pe-cancel="1">' + esc(t("common.cancel", "Cancel")) + "</button>" +
          '<button type="button" class="pe-btn pe-btn-danger" data-pe-confirm="1">' + esc(t("patient.removePhoto", "Remove photo")) + "</button>" +
        "</div>" +
      "</div>";
    document.body.appendChild(overlay);
    function close() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); }
    overlay.querySelector("[data-pe-cancel]").addEventListener("click", close);
    overlay.addEventListener("click", function (e) { if (e.target === overlay) close(); });
    overlay.querySelector("[data-pe-confirm]").addEventListener("click", async function () {
      close();
      var res = await api("deletemyphoto", {});
      if (!res.ok) {
        var msgEl = el("pe-photo-msg");
        if (msgEl) msgEl.textContent = res.error; else toast(res.error);
        return;
      }
      if (profileState.user) profileState.user.photo_url = "";
      try { var r = RE(); if (r && r.state && r.state.user) r.state.user.photo_url = ""; } catch (e) { /* ignore */ }
      renderProfile(root);
      toast(t("patient.photoRemoved", "Your photo was removed."));
    });
  }

  /* ------------------------------------------------------------- styles */
  var stylesInjected = false;
  function injectStyles() {
    if (stylesInjected || !document.head) return;
    stylesInjected = true;
    var css =
      ".pe-screen{max-width:720px;margin:0 auto;padding:16px 12px 32px;box-sizing:border-box}" +
      ".pe-header h1{font-size:24px;margin:4px 0 16px}" +
      ".pe-card{border:1px solid rgba(128,128,128,.35);border-radius:16px;padding:16px;margin:0 0 14px;box-sizing:border-box}" +
      ".pe-card h2{font-size:18px;margin:0 0 8px}" +
      ".pe-card h3{font-size:15px;margin:14px 0 4px}" +
      ".pe-section-title{font-size:19px;margin:20px 0 10px}" +
      ".pe-text{white-space:pre-wrap;word-break:break-word;margin:4px 0;line-height:1.5}" +
      ".pe-muted{opacity:.75}" +
      ".pe-status{opacity:.8;margin:2px 0 6px}" +
      ".pe-doctor{opacity:.85;margin:0 0 14px}" +
      ".pe-identity,.pe-profile{display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap}" +
      ".pe-profile{flex-direction:column;align-items:center;text-align:center}" +
      ".pe-profile .pe-facts{width:100%;text-align:left}" +
      ".pe-avatar{width:72px;height:72px;border-radius:50%;object-fit:cover;flex:none;background:rgba(128,128,128,.25);display:inline-flex;align-items:center;justify-content:center;font-size:26px;font-weight:700}" +
      ".pe-avatar-lg{width:110px;height:110px;font-size:38px}" +
      ".pe-photo-wrap{position:relative;line-height:0}" +
      ".pe-camera{position:absolute;right:-2px;bottom:-2px;width:36px;height:36px;border-radius:50%;border:1px solid rgba(128,128,128,.4);cursor:pointer;font-size:17px;line-height:1;padding:0}" +
      ".pe-facts{margin:0;display:grid;gap:6px}" +
      ".pe-facts>div{display:grid;grid-template-columns:110px 1fr;gap:8px}" +
      ".pe-facts dt{opacity:.75}.pe-facts dd{margin:0;word-break:break-word}" +
      ".pe-media-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;margin-top:8px}" +
      ".pe-media-item{margin:0;position:relative}" +
      ".pe-media-item img,.pe-media-item video{width:100%;height:140px;object-fit:cover;border-radius:12px;display:block;background:#000}" +
      ".pe-media-item figcaption{font-size:12px;opacity:.75;word-break:break-all;margin-top:4px}" +
      ".pe-play-badge{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:40px;height:40px;border-radius:50%;background:rgba(0,0,0,.6);color:#fff;display:flex;align-items:center;justify-content:center;font-size:16px;pointer-events:none}" +
      ".pe-btn{border:1px solid rgba(128,128,128,.5);border-radius:999px;padding:9px 18px;cursor:pointer;font-size:15px;background:transparent;color:inherit}" +
      ".pe-btn-danger{border-color:#c0392b;color:#c0392b}" +
      ".pe-photo-error{color:#c0392b;min-height:1em;margin:10px 0 4px}" +
      ".pe-error p{margin:0 0 10px}" +
      ".pe-modal-overlay{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:9999;padding:16px;box-sizing:border-box}" +
      ".pe-modal{border-radius:16px;padding:20px;max-width:380px;width:100%;box-sizing:border-box;background:#fff;color:#111}" +
      ".pe-modal h2{margin:0 0 8px;font-size:18px}.pe-modal p{margin:0 0 16px;line-height:1.5}" +
      ".pe-modal-actions{display:flex;gap:10px;justify-content:flex-end}" +
      "@media (prefers-color-scheme:dark){.pe-modal{background:#1c1c22;color:#f2f2f2}}";
    var style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
  }

  /* --------------------------------------------------------- registration */
  function register() {
    var r = RE();
    if (!r) return false;
    r.screens = r.screens || {};
    window.RE.screens.myRecord = myRecord;
    window.RE.screens.patientRecord = myRecord; // alias, same patient-only view
    window.RE.screens.patientProfile = patientProfile;
    return true;
  }

  if (!register()) {
    document.addEventListener("DOMContentLoaded", register);
    // Shell may load after this file; expose the installer for it.
    window.__rehabPatientScreens = register;
  }
})();
