/* Rehab Easy — Doctor screens.
 * Registers RE.screens.doctorHome, patients, addPatient, patientDetail,
 * sectionEdit, weekDetail, weekForm, doctorProfile.
 * Shell contract (public/app.js): RE.api(action, body), RE.go(screen, params),
 * RE.t(key), RE.toast(msg), RE.showDialog(opts), RE.state.
 * API actions come from src/index.js. No secrets are stored or written here.
 */
(function () {
  "use strict";
  var RE = (window.RE = window.RE || {});
  RE.screens = RE.screens || {};
  var app = function () { return document.getElementById("app"); };

  /* ---------- small helpers ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function tr(key, fb) {
    try {
      var v = RE.t && RE.t(key);
      if (v && v !== key) return v;
    } catch (e) { /* fall through to English fallback */ }
    return fb;
  }
  function api(action, body) {
    if (typeof RE.api !== "function") return Promise.reject(new Error("Service unavailable. Please try again."));
    return Promise.resolve(RE.api(action, body || {}));
  }
  function go(screen, params) {
    if (typeof RE.go === "function") RE.go(screen, params || {});
  }
  function toast(msg) {
    try { if (typeof RE.toast === "function") { RE.toast(msg); return; } } catch (e) { /* fallback below */ }
    var t = document.createElement("div");
    t.className = "re-toast-fallback";
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3500);
  }
  function fmtDate(d) {
    if (!d) return "";
    var dt = new Date(String(d).length <= 10 ? d + "T00:00:00" : d);
    if (isNaN(dt.getTime())) return String(d);
    return dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }
  function todayStr() {
    return new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  }
  function initials(name) {
    var parts = String(name || "?").trim().split(/\s+/);
    return ((parts[0] || "?")[0] + (parts[1] ? parts[1][0] : "")).toUpperCase();
  }
  function avatarHtml(url, name, size) {
    var s = size || 56;
    if (url) return '<span class="re-avatar" style="width:' + s + 'px;height:' + s + 'px"><img src="' + esc(url) + '" alt=""></span>';
    return '<span class="re-avatar re-avatar-initials" style="width:' + s + 'px;height:' + s + 'px">' + esc(initials(name)) + "</span>";
  }
  function statusLabel(st) {
    return { completed: "Completed", current: "Current", upcoming: "Upcoming", not_added: "Not added yet" }[st] || "Not added yet";
  }
  function setErr(id, msg) {
    var el = document.getElementById(id);
    if (el) el.textContent = msg || "";
    return !msg;
  }
  function clearErrs(root) {
    (root || document).querySelectorAll(".re-err").forEach(function (el) { el.textContent = ""; });
  }
  function failMsg(r) {
    if (r && r.error) return r.error;
    return "Please try again.";
  }
  function loadingHtml(title) {
    return '<div class="re-wrap"><div class="re-loading">' + esc(title || "Loading…") + "</div></div>";
  }
  function errorHtml(msg, retryFn) {
    var id = "re-retry-" + Math.floor(Math.random() * 1e9);
    setTimeout(function () {
      var b = document.getElementById(id);
      if (b) b.addEventListener("click", retryFn);
    }, 0);
    return '<div class="re-wrap"><div class="re-card re-error-card"><p>' + esc(msg) + '</p>' +
      '<button id="' + id + '" class="re-btn re-btn-primary">Try again</button></div></div>';
  }

  /* ---------- modal + confirm + OTP dialogs (own overlay; RE.showDialog tried first for confirms) ---------- */
  function openModal(html) {
    closeModal();
    var ov = document.createElement("div");
    ov.className = "re-modal-overlay";
    ov.id = "re-modal";
    ov.innerHTML = '<div class="re-modal" role="dialog">' + html + "</div>";
    ov.addEventListener("click", function (e) { if (e.target === ov) closeModal(); });
    document.body.appendChild(ov);
    return ov;
  }
  function closeModal() {
    var m = document.getElementById("re-modal");
    if (m) m.remove();
  }
  function confirmDlg(title, message, okLabel) {
    // Try the shell dialog first when it behaves like a promise-based confirm.
    try {
      if (typeof RE.showDialog === "function") {
        var r = RE.showDialog({ title: title, body: esc(message), actions: [
          { label: okLabel || "Delete", value: true, kind: "danger" },
          { label: "Cancel", value: false, kind: "ghost" }
        ] });
        if (r && typeof r.then === "function") {
          return r.then(function (v) { return !!v; }).catch(function () { return confirmFallback(title, message, okLabel); });
        }
        if (typeof r === "boolean") return Promise.resolve(r);
      }
    } catch (e) { /* fall through to own modal */ }
    return confirmFallback(title, message, okLabel);
  }
  function confirmFallback(title, message, okLabel) {
    return new Promise(function (resolve) {
      var ov = openModal(
        '<h3 class="re-modal-title">' + esc(title) + "</h3>" +
        '<p class="re-modal-text">' + esc(message) + "</p>" +
        '<div class="re-modal-actions">' +
        '<button class="re-btn re-btn-ghost" id="re-modal-cancel">Cancel</button>' +
        '<button class="re-btn re-btn-danger" id="re-modal-ok">' + esc(okLabel || "Delete") + "</button></div>");
      ov.querySelector("#re-modal-cancel").addEventListener("click", function () { closeModal(); resolve(false); });
      ov.querySelector("#re-modal-ok").addEventListener("click", function () { closeModal(); resolve(true); });
    });
  }
  function otpDlg(title, message, testCode) {
    return new Promise(function (resolve) {
      var testBox = testCode
        ? '<div class="re-test-box"><strong>Test Only</strong><br>Your code is <strong>' + esc(testCode) + "</strong></div>"
        : "";
      var ov = openModal(
        '<h3 class="re-modal-title">' + esc(title) + "</h3>" +
        '<p class="re-modal-text">' + esc(message) + "</p>" + testBox +
        '<label class="re-label" for="re-otp-input">Enter OTP</label>' +
        '<input id="re-otp-input" class="re-input re-otp-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code">' +
        '<div class="re-err" id="re-otp-err"></div>' +
        '<div class="re-modal-actions">' +
        '<button class="re-btn re-btn-ghost" id="re-modal-cancel">Cancel</button>' +
        '<button class="re-btn re-btn-primary" id="re-modal-ok">Confirm</button></div>');
      var input = ov.querySelector("#re-otp-input");
      input.focus();
      input.addEventListener("input", function () { input.value = input.value.replace(/\D/g, "").slice(0, 6); });
      input.addEventListener("paste", function (e) {
        e.preventDefault();
        var t = (e.clipboardData || window.clipboardData).getData("text") || "";
        input.value = t.replace(/\D/g, "").slice(0, 6);
      });
      ov.querySelector("#re-modal-cancel").addEventListener("click", function () { closeModal(); resolve(null); });
      ov.querySelector("#re-modal-ok").addEventListener("click", function () {
        if (input.value.length !== 6) { setErr("re-otp-err", "Please enter the 6-digit code."); return; }
        var v = input.value; closeModal(); resolve(v);
      });
    });
  }

  /* ---------- photo / media handling ----------
   * Phase 1: if the shell offers a file helper use it, otherwise the file is
   * read locally and its data URL is passed to the API as the photo/media URL
   * (the API stores the URL; bytes never go through D1 directly).
   *
   * PHOTO SIZE GUARD (technical cap, NOT a user upload limit — no count or
   * size limit is imposed on media): a photo stored as a data URL lands in
   * a TEXT column, and a D1 row caps at 2MB. Every PHOTO (avatar / patient
   * photo / image media) is therefore compressed to max 640px JPEG first;
   * if the compressed data URL would still exceed ~1.5MB it is refused
   * client-side with a specific message instead of a cryptic server
   * failure. VIDEOS are passed through unchanged — no limit is applied
   * to them here (they need the Phase-2 blob store; see src/index.js). */
  var MAX_PHOTO_DATA_URL = 1500000; // ~1.5MB chars — headroom under D1's 2MB row cap
  var PHOTO_TOO_LARGE_MSG = "This picture is too large to save. Please choose a smaller picture.";
  function compressImageFile(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        var img = new Image();
        img.onload = function () {
          try {
            var maxSide = 640;
            var scale = Math.min(1, maxSide / Math.max(img.width, img.height));
            var w = Math.max(1, Math.round(img.width * scale));
            var h = Math.max(1, Math.round(img.height * scale));
            var canvas = document.createElement("canvas");
            canvas.width = w; canvas.height = h;
            var ctx = canvas.getContext("2d");
            if (!ctx) { reject(new Error("The file could not be read. Please try again.")); return; }
            ctx.drawImage(img, 0, 0, w, h);
            var url = canvas.toDataURL("image/jpeg", 0.82);
            if (!url || url.length > MAX_PHOTO_DATA_URL) reject(new Error(PHOTO_TOO_LARGE_MSG));
            else resolve(url);
          } catch (e) { reject(new Error("The file could not be read. Please try again.")); }
        };
        img.onerror = function () { reject(new Error("The file could not be read. Please try again.")); };
        img.src = String(fr.result);
      };
      fr.onerror = function () { reject(new Error("The file could not be read. Please try again.")); };
      fr.readAsDataURL(file);
    });
  }
  function fileToUrl(file) {
    if (typeof RE.uploadFile === "function") {
      return Promise.resolve(RE.uploadFile(file)).then(function (r) {
        if (typeof r === "string") return r;
        if (r && r.url) return r.url;
        if (r && r.storageUrl) return r.storageUrl;
        throw new Error("The file could not be added. Please try again.");
      });
    }
    if (isImageFile(file)) return compressImageFile(file);
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result)); };
      fr.onerror = function () { reject(new Error("The file could not be read. Please try again.")); };
      fr.readAsDataURL(file);
    });
  }
  function isVideoFile(f) { return (f.type || "").indexOf("video") === 0 || /\.(mp4|mov|webm|mkv|avi)$/i.test(f.name || ""); }
  function isImageFile(f) { return (f.type || "").indexOf("image") === 0; }

  /* Avatar picker: round avatar + camera icon only. Tap to choose / replace. */
  function avatarPickerHtml(currentUrl, name, inputId) {
    return '<div class="re-avatar-picker" id="re-avatar-wrap">' +
      '<button type="button" class="re-avatar-btn" id="re-avatar-btn" aria-label="Change photo">' +
      avatarHtml(currentUrl, name, 96) +
      '<span class="re-camera-badge"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg></span>' +
      "</button>" +
      '<input type="file" id="' + inputId + '" accept="image/*" capture="environment" hidden>' +
      "</div>";
  }
  function bindAvatarPicker(inputId, onPicked) {
    var input = document.getElementById(inputId);
    var btn = document.getElementById("re-avatar-btn");
    if (!input || !btn) return;
    btn.addEventListener("click", function () { input.click(); });
    input.addEventListener("change", function () {
      var f = input.files && input.files[0];
      input.value = "";
      if (f) onPicked(f);
    });
  }

  /* ---------- media grid + viewer ---------- */
  // M5 (audit 2026-12-10): only https:/blob: media URLs are rendered.
  function safeMediaUrl(u) {
    if (typeof u !== "string" || !u) return false;
    try { var pr = new URL(u).protocol; return pr === "https:" || pr === "blob:"; } catch (e) { return false; }
  }
  function mediaGridHtml(items) {
    items = (items || []).filter(function (m) { return m && safeMediaUrl(m.storage_url); });
    if (!items || !items.length) return '<p class="re-empty">Nothing added yet.</p>';
    return '<div class="re-media-grid">' + items.map(function (m) {
      var isVid = m.media_type === "video";
      var inner = isVid
        ? '<video src="' + esc(m.storage_url) + '" preload="metadata" muted playsinline></video><span class="re-play-badge">▶</span>'
        : '<img src="' + esc(m.storage_url) + '" alt="' + esc(m.file_name || "Photo") + '" loading="lazy">';
      return '<button type="button" class="re-media-item" data-media-id="' + m.id + '" aria-label="' + esc(m.file_name || "Media") + '">' + inner + "</button>";
    }).join("") + "</div>";
  }
  function bindMediaGrid(items, onDeleted) {
    document.querySelectorAll(".re-media-item").forEach(function (el) {
      el.addEventListener("click", function () {
        var id = Number(el.getAttribute("data-media-id"));
        var m = (items || []).find(function (x) { return x.id === id; });
        if (m) openMediaViewer(m, onDeleted);
      });
    });
  }
  function openMediaViewer(m, onDeleted) {
    if (!m || !safeMediaUrl(m.storage_url)) return;
    var isVid = m.media_type === "video";
    var body = isVid
      ? '<video src="' + esc(m.storage_url) + '" controls autoplay playsinline class="re-viewer-media"></video>'
      : '<img src="' + esc(m.storage_url) + '" alt="' + esc(m.file_name || "Photo") + '" class="re-viewer-media">';
    var ov = openModal(
      body +
      '<p class="re-viewer-name">' + esc(m.file_name || "File") + "</p>" +
      '<div class="re-modal-actions">' +
      '<button class="re-btn re-btn-ghost" id="re-viewer-close">Close</button>' +
      '<button class="re-btn re-btn-danger" id="re-viewer-delete">Delete Media</button></div>');
    ov.querySelector("#re-viewer-close").addEventListener("click", closeModal);
    ov.querySelector("#re-viewer-delete").addEventListener("click", function () {
      confirmDlg("Delete media?", "This photo or video will be removed from the record.", "Delete").then(function (ok) {
        if (!ok) return;
        api("deletemedia", { mediaId: m.id }).then(function (r) {
          if (!r.ok) { toast(failMsg(r)); return; }
          closeModal();
          toast("Media deleted.");
          if (typeof onDeleted === "function") onDeleted();
        }).catch(function (e) { toast(e.message || "Please try again."); });
      });
    });
  }
  function bindMediaAdd(inputId, onFiles) {
    var input = document.getElementById(inputId);
    if (!input) return;
    input.addEventListener("change", function () {
      var files = Array.prototype.slice.call(input.files || []);
      input.value = "";
      if (files.length) onFiles(files);
    });
  }
  function addMediaFiles(patientId, target, files, onDone) {
    // target: { targetKind: "section"|"week", sectionKind?, weekId? }
    var chain = Promise.resolve();
    var failed = [];
    files.forEach(function (f) {
      chain = chain.then(function () {
        return fileToUrl(f).then(function (url) {
          return api("addmedia", {
            patientId: patientId,
            targetKind: target.targetKind,
            sectionKind: target.sectionKind || null,
            weekId: target.weekId || null,
            mediaType: isVideoFile(f) ? "video" : "image",
            fileName: f.name || "",
            mimeType: f.type || "",
            sizeBytes: f.size || 0,
            storageUrl: url
          });
        }).then(function (r) {
          if (!r.ok) failed.push(failMsg(r));
        }).catch(function (e) { failed.push(e.message || "Please try again."); });
      });
    });
    return chain.then(function () {
      if (failed.length) toast(failed[0]);
      else toast(files.length === 1 ? "Added." : "All files added.");
      if (typeof onDone === "function") onDone();
    });
  }

  /* ---------- current user ---------- */
  function currentUser() {
    if (RE.state && RE.state.user) return Promise.resolve(RE.state.user);
    return api("me").then(function (r) {
      if (!r.ok) throw new Error(failMsg(r));
      if (RE.state) RE.state.user = r.user;
      return r.user;
    });
  }

  /* ================================================================
     1. doctorHome
     ================================================================ */
  RE.screens.doctorHome = function (params) {
    var root = app();
    if (!root) return;
    root.innerHTML = loadingHtml("Loading…");
    Promise.all([api("getdoctorhome"), currentUser()]).then(function (res) {
      var home = res[0], user = res[1];
      if (!home.ok) { root.innerHTML = errorHtml(failMsg(home), function () { RE.screens.doctorHome(params); }); return; }
      var name = (user && user.name) || "";
      var recent = home.recentPatients || [];
      // Backup reminder: due when never backed up, or past the chosen frequency.
      var freq = (user && user.backup_frequency) || "daily";
      var last = (user && user.last_backup_at) || 0;
      var dueMs = freq === "weekly" ? 7 * 864e5 : freq === "monthly" ? 30 * 864e5 : 864e5;
      var backupDue = !last || (Date.now() - last > dueMs);
      var dismissed = false;
      try { dismissed = sessionStorage.getItem("re-backup-banner-dismissed") === "1"; } catch (e) { /* ignore */ }
      var banner = "";
      if (backupDue && !dismissed) {
        banner = '<div class="re-card re-backup-banner" id="re-backup-banner">' +
          '<div><strong>Back up your data</strong><p>Your last backup was ' + (last ? fmtDate(new Date(last).toISOString().slice(0, 10)) : "never") + ". Back up now to keep patient records safe.</p></div>" +
          '<div class="re-banner-actions"><button class="re-btn re-btn-primary re-btn-sm" id="re-backup-now">Back Up Now</button>' +
          '<button class="re-btn re-btn-ghost re-btn-sm" id="re-backup-dismiss">Later</button></div></div>';
      }
      root.innerHTML = '<div class="re-wrap">' +
        '<header class="re-home-head"><h1 class="re-greeting">Salam, Dr ' + esc(name) + "</h1>" +
        '<p class="re-sub">' + esc(todayStr()) + "</p></header>" +
        banner +
        '<section class="re-card"><h2 class="re-section-title">Today</h2>' +
        '<p class="re-summary">You have <strong>' + (home.patientCount || 0) + "</strong> patient" + ((home.patientCount || 0) === 1 ? "" : "s") +
        " · <strong>" + (home.sessionCount || 0) + "</strong> treatment session" + ((home.sessionCount || 0) === 1 ? "" : "s") + " recorded.</p>" +
        (recent.length
          ? '<ul class="re-recent-list">' + recent.map(function (p) {
            return '<li><button type="button" class="re-recent-item" data-patient-id="' + p.id + '">' +
              avatarHtml(p.photo_url, p.name, 44) +
              '<span class="re-recent-text"><strong>' + esc(p.name) + "</strong>" +
              (p.condition ? "<span>" + esc(p.condition) + "</span>" : "") + "</span>" +
              '<span class="re-chevron">›</span></button></li>';
          }).join("") + "</ul>"
          : '<p class="re-empty">No patients yet. Add your first patient to get started.</p>') +
        "</section>" +
        '<section class="re-quick"><h2 class="re-section-title">Quick Actions</h2>' +
        '<div class="re-quick-grid">' +
        '<button class="re-btn re-btn-primary re-btn-big" id="re-qa-add">+ Add New Patient</button>' +
        '<button class="re-btn re-btn-outline re-btn-big" id="re-qa-list">My Patients</button>' +
        "</div></section></div>";
      document.getElementById("re-qa-add").addEventListener("click", function () { go("addPatient"); });
      document.getElementById("re-qa-list").addEventListener("click", function () { go("patients"); });
      root.querySelectorAll(".re-recent-item").forEach(function (b) {
        b.addEventListener("click", function () { go("patientDetail", { patientId: Number(b.getAttribute("data-patient-id")) }); });
      });
      var bn = document.getElementById("re-backup-now");
      if (bn) bn.addEventListener("click", function () {
        bn.disabled = true;
        api("backupnow").then(function (r) {
          if (!r.ok) { toast(failMsg(r)); bn.disabled = false; return; }
          toast("Backup saved.");
          try { sessionStorage.setItem("re-backup-banner-dismissed", "1"); } catch (e) { /* ignore */ }
          if (RE.state && RE.state.user) RE.state.user.last_backup_at = Date.now();
          RE.screens.doctorHome(params);
        }).catch(function (e) { toast(e.message || "Please try again."); bn.disabled = false; });
      });
      var bd = document.getElementById("re-backup-dismiss");
      if (bd) bd.addEventListener("click", function () {
        try { sessionStorage.setItem("re-backup-banner-dismissed", "1"); } catch (e) { /* ignore */ }
        var el = document.getElementById("re-backup-banner");
        if (el) el.remove();
      });
    }).catch(function (e) {
      root.innerHTML = errorHtml(e.message || "Please try again.", function () { RE.screens.doctorHome(params); });
    });
  };

  /* ================================================================
     2. patients
     ================================================================ */
  RE.screens.patients = function (params) {
    var root = app();
    if (!root) return;
    root.innerHTML = loadingHtml("Loading patients…");
    api("listpatients").then(function (r) {
      if (!r.ok) { root.innerHTML = errorHtml(failMsg(r), function () { RE.screens.patients(params); }); return; }
      var all = r.patients || [];
      root.innerHTML = '<div class="re-wrap">' +
        '<header class="re-page-head"><h1 class="re-page-title">My Patients</h1></header>' +
        '<div class="re-search"><input id="re-patient-search" class="re-input" type="search" placeholder="Search by name, phone or condition" aria-label="Search patients"></div>' +
        '<div class="re-patient-grid" id="re-patient-grid"></div>' +
        '<button class="re-btn re-btn-primary re-btn-big re-add-tile" id="re-add-patient">+ Add New Patient</button></div>';
      var grid = document.getElementById("re-patient-grid");
      var search = document.getElementById("re-patient-search");
      function render(list) {
        if (!list.length) {
          grid.innerHTML = '<p class="re-empty re-empty-full">' + (all.length ? "No patients match your search." : "No patients yet. Add your first patient below.") + "</p>";
          return;
        }
        grid.innerHTML = list.map(function (p) {
          return '<button type="button" class="re-card re-patient-card" data-patient-id="' + p.id + '">' +
            avatarHtml(p.photo_url, p.name, 56) +
            '<span class="re-patient-text"><strong>' + esc(p.name) + "</strong>" +
            (p.condition ? "<span>" + esc(p.condition) + "</span>" : (p.phone ? "<span>" + esc(p.phone) + "</span>" : "")) +
            "</span></button>";
        }).join("");
        grid.querySelectorAll(".re-patient-card").forEach(function (b) {
          b.addEventListener("click", function () { go("patientDetail", { patientId: Number(b.getAttribute("data-patient-id")) }); });
        });
      }
      render(all);
      search.addEventListener("input", function () {
        var q = search.value.trim().toLowerCase();
        if (!q) { render(all); return; }
        render(all.filter(function (p) {
          return (p.name || "").toLowerCase().indexOf(q) !== -1 ||
            (p.phone || "").toLowerCase().indexOf(q) !== -1 ||
            (p.condition || "").toLowerCase().indexOf(q) !== -1;
        }));
      });
      document.getElementById("re-add-patient").addEventListener("click", function () { go("addPatient"); });
    }).catch(function (e) {
      root.innerHTML = errorHtml(e.message || "Please try again.", function () { RE.screens.patients(params); });
    });
  };

  /* ================================================================
     3. addPatient (also used to edit an existing patient)
     ================================================================ */
  RE.screens.addPatient = function (params) {
    var root = app();
    if (!root) return;
    params = params || {};
    var patientId = params.patientId ? Number(params.patientId) : null;
    var editing = !!patientId;
    root.innerHTML = loadingHtml(editing ? "Loading patient…" : "Add New Patient");
    var loadP = editing
      ? api("getpatientrecord", { patientId: patientId }).then(function (r) {
        if (!r.ok) throw new Error(failMsg(r));
        return r.patient;
      })
      : Promise.resolve(null);
    loadP.then(function (patient) {
      var p = patient || {};
      var pendingPhotoUrl = null; // chosen but not yet saved (new patient)
      var currentPhoto = p.photo_url || "";
      root.innerHTML = '<div class="re-wrap re-narrow">' +
        '<header class="re-page-head"><button type="button" class="re-back" id="re-back">‹ Back</button>' +
        '<h1 class="re-page-title">' + (editing ? "Edit Patient" : "Add New Patient") + "</h1></header>" +
        '<form class="re-card re-form" id="re-patient-form" novalidate>' +
        '<div class="re-photo-row">' + avatarPickerHtml(currentPhoto, p.name || "", "re-photo-input") + "</div>" +
        '<div class="re-err re-form-err" id="err-form"></div>' +
        '<label class="re-label" for="re-f-name">Name</label>' +
        '<input id="re-f-name" class="re-input" type="text" placeholder="Enter patient name" value="' + esc(p.name || "") + '" maxlength="80">' +
        '<div class="re-err" id="err-name"></div>' +
        '<label class="re-label" for="re-f-phone">Phone</label>' +
        '<input id="re-f-phone" class="re-input" type="tel" placeholder="Enter phone number" value="' + esc(p.phone || "") + '" maxlength="20">' +
        '<div class="re-err" id="err-phone"></div>' +
        '<label class="re-label" for="re-f-age">Age</label>' +
        '<input id="re-f-age" class="re-input" type="number" min="0" max="120" placeholder="Enter age" value="' + esc(p.age == null ? "" : p.age) + '">' +
        '<div class="re-err" id="err-age"></div>' +
        '<label class="re-label" for="re-f-gender">Gender</label>' +
        '<select id="re-f-gender" class="re-input re-select">' +
        '<option value="">Select Gender</option>' +
        '<option value="Male"' + (p.gender === "Male" ? " selected" : "") + ">Male</option>" +
        '<option value="Female"' + (p.gender === "Female" ? " selected" : "") + ">Female</option>" +
        '<option value="Other"' + (p.gender === "Other" ? " selected" : "") + ">Other</option>" +
        "</select>" +
        '<div class="re-err" id="err-gender"></div>' +
        '<label class="re-label" for="re-f-condition">Condition</label>' +
        '<input id="re-f-condition" class="re-input" type="text" placeholder="Enter condition" value="' + esc(p.condition || "") + '" maxlength="200">' +
        '<div class="re-err" id="err-condition"></div>' +
        '<label class="re-label" for="re-f-diagnosis">Diagnosis</label>' +
        '<input id="re-f-diagnosis" class="re-input" type="text" placeholder="Enter diagnosis" value="' + esc(p.diagnosis || "") + '" maxlength="200">' +
        '<div class="re-err" id="err-diagnosis"></div>' +
        '<button type="submit" class="re-btn re-btn-primary re-btn-big re-submit" id="re-save-patient">' + (editing ? "Save Changes" : "Add Patient") + "</button>" +
        "</form></div>";
      document.getElementById("re-back").addEventListener("click", function () {
        go(editing ? "patientDetail" : "patients", editing ? { patientId: patientId } : {});
      });
      var onPhotoPicked = function (file) {
        fileToUrl(file).then(function (url) {
          var wrap = document.getElementById("re-avatar-wrap");
          if (wrap) wrap.outerHTML = avatarPickerHtml(url, document.getElementById("re-f-name").value || p.name || "", "re-photo-input");
          bindAvatarPicker("re-photo-input", onPhotoPicked);
          if (editing) {
            api("setpatientphoto", { patientId: patientId, photoUrl: url }).then(function (r) {
              if (!r.ok) toast(failMsg(r)); else { currentPhoto = url; toast("Photo updated."); }
            }).catch(function (e) { toast(e.message || "Please try again."); });
          } else {
            pendingPhotoUrl = url;
            currentPhoto = url;
          }
        }).catch(function (e) { toast(e.message || "Please try again."); });
      };
      bindAvatarPicker("re-photo-input", onPhotoPicked);
      document.getElementById("re-patient-form").addEventListener("submit", function (e) {
        e.preventDefault();
        clearErrs(root);
        var name = document.getElementById("re-f-name").value.trim();
        var phone = document.getElementById("re-f-phone").value.trim();
        var ageRaw = document.getElementById("re-f-age").value;
        var gender = document.getElementById("re-f-gender").value;
        var condition = document.getElementById("re-f-condition").value.trim();
        var diagnosis = document.getElementById("re-f-diagnosis").value.trim();
        var valid = true;
        if (name.length < 2) { setErr("err-name", "Please enter the patient's name."); valid = false; }
        if (!gender) { setErr("err-gender", "Please select a gender."); valid = false; }
        if (ageRaw !== "" && (isNaN(Number(ageRaw)) || Number(ageRaw) < 0 || Number(ageRaw) > 120)) {
          setErr("err-age", "Please enter a valid age."); valid = false;
        }
        if (!valid) return;
        var btn = document.getElementById("re-save-patient");
        btn.disabled = true;
        var body = { name: name, phone: phone, age: ageRaw === "" ? null : Number(ageRaw), gender: gender, condition: condition, diagnosis: diagnosis };
        var call = editing
          ? api("updatepatient", Object.assign({ patientId: patientId }, body))
          : api("addpatient", body);
        call.then(function (r) {
          if (!r.ok) {
            var msg = failMsg(r);
            if (/name/i.test(msg)) setErr("err-name", msg);
            else if (/age/i.test(msg)) setErr("err-age", msg);
            else if (/phone/i.test(msg)) setErr("err-phone", msg);
            else setErr("err-form", msg);
            btn.disabled = false;
            return;
          }
          var id = editing ? patientId : r.patientId;
          var afterPhoto = Promise.resolve();
          if (!editing && pendingPhotoUrl && id) {
            afterPhoto = api("setpatientphoto", { patientId: id, photoUrl: pendingPhotoUrl }).catch(function () { /* photo is optional */ });
          }
          afterPhoto.then(function () {
            toast(editing ? "Patient updated." : "Patient added.");
            go("patientDetail", { patientId: id });
          });
        }).catch(function (err) { setErr("err-form", err.message || "Please try again."); btn.disabled = false; });
      });
    }).catch(function (e) {
      root.innerHTML = errorHtml(e.message || "Please try again.", function () { RE.screens.addPatient(params); });
    });
  };

  /* ================================================================
     4. patientDetail
     Fixed order: 1 Documentation, 2 History, 3 Assessment Plan,
     then Treatment Plan Weeks. Plus Treatment Sessions (kept).
     ================================================================ */
  var SECTION_ORDER = [
    { kind: "documentation", n: 1, title: "Documentation" },
    { kind: "history", n: 2, title: "History" },
    { kind: "assessment", n: 3, title: "Assessment Plan" }
  ];
  function sectionPreview(text) {
    var t = String(text || "").trim();
    if (!t) return "Nothing written yet.";
    return t.length > 140 ? t.slice(0, 140) + "…" : t;
  }
  function loadRecord(patientId) {
    return api("getpatientrecord", { patientId: patientId }).then(function (r) {
      if (!r.ok) throw new Error(failMsg(r));
      return r;
    });
  }

  RE.screens.patientDetail = function (params) {
    var root = app();
    if (!root) return;
    params = params || {};
    var patientId = Number(params.patientId);
    if (!patientId) { root.innerHTML = errorHtml("Patient not found.", function () { go("patients"); }); return; }
    root.innerHTML = loadingHtml("Loading record…");
    Promise.all([
      loadRecord(patientId),
      api("listpatientextras", { patientId: patientId }).then(function (r) { return r.ok ? (r.sessions || []) : []; }).catch(function () { return []; })
    ]).then(function (res) {
      var rec = res[0], sessions = res[1];
      var p = rec.patient;
      var weeks = (rec.weeks || []).slice().sort(function (a, b) { return a.week_number - b.week_number; });
      var media = rec.sectionMedia || {};
      root.innerHTML = '<div class="re-wrap">' +
        '<header class="re-page-head"><button type="button" class="re-back" id="re-back">‹ My Patients</button>' +
        '<div class="re-detail-head">' +
        '<div class="re-detail-photo" id="re-detail-photo">' + avatarPickerHtml(p.photo_url, p.name, "re-detail-photo-input") + "</div>" +
        '<div class="re-detail-id"><h1 class="re-page-title">' + esc(p.name) + '</h1>' +
        '<span class="re-status-badge">Active</span>' +
        '<p class="re-sub">' + [p.age != null ? esc(p.age) + " yrs" : "", p.gender ? esc(p.gender) : "", p.phone ? esc(p.phone) : ""].filter(Boolean).join(" · ") + "</p>" +
        (p.condition ? '<p class="re-sub"><strong>Condition:</strong> ' + esc(p.condition) + "</p>" : "") +
        (p.diagnosis ? '<p class="re-sub"><strong>Diagnosis:</strong> ' + esc(p.diagnosis) + "</p>" : "") +
        (p.photo_url ? '<button type="button" class="re-link-btn" id="re-remove-photo">Remove photo</button>' : "") +
        "</div></div>" +
        '<div class="re-head-actions"><button class="re-btn re-btn-outline" id="re-edit-patient">Edit Details</button></div></header>' +
        '<section class="re-card"><h2 class="re-section-title">Patient Record</h2>' +
        SECTION_ORDER.map(function (s) {
          var m = media[s.kind] || [];
          return '<button type="button" class="re-section-row" data-kind="' + s.kind + '">' +
            '<span class="re-section-num">' + s.n + "</span>" +
            '<span class="re-section-text"><strong>' + esc(s.title) + "</strong>" +
            '<span>' + esc(sectionPreview(rec.sections ? rec.sections[s.kind] : "")) + "</span>" +
            (m.length ? '<span class="re-media-count">' + m.length + " file" + (m.length === 1 ? "" : "s") + "</span>" : "") +
            "</span><span class=\"re-chevron\">›</span></button>";
        }).join("") + "</section>" +
        '<section class="re-card"><div class="re-card-head"><h2 class="re-section-title">Treatment Plan Weeks</h2>' +
        '<button class="re-btn re-btn-primary re-btn-sm" id="re-add-week">+ Add Week</button></div>' +
        (weeks.length
          ? '<div class="re-week-list">' + weeks.map(function (w) {
            return '<button type="button" class="re-week-card" data-week-id="' + w.id + '">' +
              '<span class="re-week-num">Week ' + w.week_number + "</span>" +
              '<span class="re-week-date">' + (w.start_date ? fmtDate(w.start_date) : "Not added yet") + "</span>" +
              '<span class="re-status-pill re-st-' + (w.status || "not_added") + '">' + esc(statusLabel(w.status)) + "</span></button>";
          }).join("") + "</div>"
          : '<p class="re-empty">No weeks added yet.</p>') +
        "</section>" +
        '<section class="re-card"><div class="re-card-head"><h2 class="re-section-title">Treatment Sessions</h2></div>' +
        (sessions.length
          ? '<ul class="re-session-list">' + sessions.map(function (s) {
            return '<li class="re-session-row"><span><strong>' + esc(fmtDate(s.date)) + "</strong>" +
              (s.note ? " — " + esc(s.note) : "") + "</span>" +
              '<button type="button" class="re-link-btn re-danger-link" data-session-id="' + s.id + '">Delete</button></li>';
          }).join("") + "</ul>"
          : '<p class="re-empty">No sessions recorded yet.</p>') +
        '<form class="re-session-form" id="re-session-form">' +
        '<input id="re-session-date" class="re-input" type="date" aria-label="Session date">' +
        '<input id="re-session-note" class="re-input" type="text" placeholder="Session note" maxlength="500">' +
        '<button type="submit" class="re-btn re-btn-outline re-btn-sm">Add Session</button></form>' +
        '<div class="re-err" id="err-session"></div></section>' +
        '<div class="re-danger-zone"><button class="re-btn re-btn-danger re-btn-big" id="re-delete-patient">Delete Patient</button></div>' +
        "</div>";
      document.getElementById("re-back").addEventListener("click", function () { go("patients"); });
      document.getElementById("re-edit-patient").addEventListener("click", function () { go("addPatient", { patientId: patientId }); });
      bindAvatarPicker("re-detail-photo-input", function (file) {
        fileToUrl(file).then(function (url) {
          return api("setpatientphoto", { patientId: patientId, photoUrl: url });
        }).then(function (r) {
          if (!r.ok) { toast(failMsg(r)); return; }
          toast("Photo updated.");
          RE.screens.patientDetail(params);
        }).catch(function (e) { toast(e.message || "Please try again."); });
      });
      var rmPhoto = document.getElementById("re-remove-photo");
      if (rmPhoto) rmPhoto.addEventListener("click", function () {
        confirmDlg("Remove photo?", "The patient's photo will be removed.", "Remove").then(function (ok) {
          if (!ok) return;
          api("deletepatientphoto", { patientId: patientId }).then(function (r) {
            if (!r.ok) { toast(failMsg(r)); return; }
            toast("Photo removed.");
            RE.screens.patientDetail(params);
          }).catch(function (e) { toast(e.message || "Please try again."); });
        });
      });
      root.querySelectorAll(".re-section-row").forEach(function (b) {
        b.addEventListener("click", function () { go("sectionEdit", { patientId: patientId, kind: b.getAttribute("data-kind") }); });
      });
      root.querySelectorAll(".re-week-card").forEach(function (b) {
        b.addEventListener("click", function () { go("weekDetail", { patientId: patientId, weekId: Number(b.getAttribute("data-week-id")) }); });
      });
      document.getElementById("re-add-week").addEventListener("click", function () { go("weekForm", { patientId: patientId }); });
      root.querySelectorAll("[data-session-id]").forEach(function (b) {
        b.addEventListener("click", function () {
          confirmDlg("Delete session?", "This treatment session will be removed.", "Delete").then(function (ok) {
            if (!ok) return;
            api("deletesession", { sessionId: Number(b.getAttribute("data-session-id")) }).then(function (r) {
              if (!r.ok) { toast(failMsg(r)); return; }
              toast("Session deleted.");
              RE.screens.patientDetail(params);
            }).catch(function (e) { toast(e.message || "Please try again."); });
          });
        });
      });
      document.getElementById("re-session-form").addEventListener("submit", function (e) {
        e.preventDefault();
        var date = document.getElementById("re-session-date").value;
        var note = document.getElementById("re-session-note").value.trim();
        if (!date) { setErr("err-session", "Please choose a date."); return; }
        setErr("err-session", "");
        api("addsession", { patientId: patientId, date: date, note: note }).then(function (r) {
          if (!r.ok) { setErr("err-session", failMsg(r)); return; }
          toast("Session added.");
          RE.screens.patientDetail(params);
        }).catch(function (err) { setErr("err-session", err.message || "Please try again."); });
      });
      document.getElementById("re-delete-patient").addEventListener("click", function () {
        confirmDlg("Delete patient?", "This will permanently delete " + p.name + " and their full record. This cannot be undone.", "Delete").then(function (ok) {
          if (!ok) return;
          api("requestdeletepatientcode", { patientId: patientId }).then(function (r) {
            if (!r.ok) { toast(failMsg(r)); return; }
            return otpDlg("Delete Patient", "OTP sent to your email and phone number.", r.testCode || null);
          }).then(function (code) {
            if (!code) return;
            return api("deletepatient", { patientId: patientId, code: code }).then(function (r2) {
              if (!r2.ok) { toast(failMsg(r2)); return; } // wrong OTP never deletes (server-gated)
              toast("Patient deleted.");
              go("patients");
            });
          }).catch(function (e) { toast(e.message || "Please try again."); });
        });
      });
    }).catch(function (e) {
      root.innerHTML = errorHtml(e.message || "Please try again.", function () { RE.screens.patientDetail(params); });
    });
  };

  /* ================================================================
     5. sectionEdit — Documentation / History / Assessment Plan
     ================================================================ */
  RE.screens.sectionEdit = function (params) {
    var root = app();
    if (!root) return;
    params = params || {};
    var patientId = Number(params.patientId);
    var kind = params.kind;
    var meta = SECTION_ORDER.find(function (s) { return s.kind === kind; }) || SECTION_ORDER[0];
    if (!patientId || !kind) { root.innerHTML = errorHtml("Section not found.", function () { go("patients"); }); return; }
    root.innerHTML = loadingHtml("Loading…");
    loadRecord(patientId).then(function (rec) {
      var text = (rec.sections && rec.sections[kind]) || "";
      var items = (rec.sectionMedia && rec.sectionMedia[kind]) || [];
      root.innerHTML = '<div class="re-wrap re-narrow">' +
        '<header class="re-page-head"><button type="button" class="re-back" id="re-back">‹ ' + esc(rec.patient.name) + "</button>" +
        '<h1 class="re-page-title">' + meta.n + ". " + esc(meta.title) + "</h1></header>" +
        '<div class="re-card"><label class="re-label" for="re-section-text">Notes</label>' +
        '<textarea id="re-section-text" class="re-input re-textarea" rows="8" placeholder="Write here…">' + esc(text) + "</textarea>" +
        '<div class="re-err" id="err-section"></div>' +
        '<button class="re-btn re-btn-primary re-btn-big re-submit" id="re-save-section">Save</button></div>' +
        '<section class="re-card"><div class="re-card-head"><h2 class="re-section-title">Photos &amp; Videos</h2>' +
        '<button class="re-btn re-btn-outline re-btn-sm" id="re-add-media-btn">Add photos or videos</button></div>' +
        '<input type="file" id="re-media-input" accept="image/*,video/*" multiple hidden>' +
        '<div id="re-media-wrap">' + mediaGridHtml(items) + "</div></section></div>";
      document.getElementById("re-back").addEventListener("click", function () { go("patientDetail", { patientId: patientId }); });
      bindMediaGrid(items, function () { RE.screens.sectionEdit(params); });
      document.getElementById("re-add-media-btn").addEventListener("click", function () { document.getElementById("re-media-input").click(); });
      bindMediaAdd("re-media-input", function (files) {
        addMediaFiles(patientId, { targetKind: "section", sectionKind: kind }, files, function () { RE.screens.sectionEdit(params); });
      });
      document.getElementById("re-save-section").addEventListener("click", function () {
        var btn = document.getElementById("re-save-section");
        btn.disabled = true;
        api("savesection", { patientId: patientId, kind: kind, text: document.getElementById("re-section-text").value }).then(function (r) {
          btn.disabled = false;
          if (!r.ok) { setErr("err-section", failMsg(r)); return; }
          toast("Saved.");
          go("patientDetail", { patientId: patientId });
        }).catch(function (e) { btn.disabled = false; setErr("err-section", e.message || "Please try again."); });
      });
    }).catch(function (e) {
      root.innerHTML = errorHtml(e.message || "Please try again.", function () { RE.screens.sectionEdit(params); });
    });
  };

  /* ================================================================
     6. weekDetail / weekForm
     ================================================================ */
  function weekFieldHtml(label, value) {
    return '<div class="re-week-field"><h3 class="re-field-title">' + esc(label) + "</h3>" +
      '<p class="re-field-text">' + (String(value || "").trim() ? esc(value) : "Nothing written yet.") + "</p></div>";
  }
  RE.screens.weekDetail = function (params) {
    var root = app();
    if (!root) return;
    params = params || {};
    var patientId = Number(params.patientId);
    var weekId = Number(params.weekId);
    if (!patientId || !weekId) { root.innerHTML = errorHtml("Week not found.", function () { go("patients"); }); return; }
    root.innerHTML = loadingHtml("Loading week…");
    loadRecord(patientId).then(function (rec) {
      var w = (rec.weeks || []).find(function (x) { return x.id === weekId; });
      if (!w) { root.innerHTML = errorHtml("Week not found.", function () { go("patientDetail", { patientId: patientId }); }); return; }
      var items = w.media || [];
      root.innerHTML = '<div class="re-wrap re-narrow">' +
        '<header class="re-page-head"><button type="button" class="re-back" id="re-back">‹ ' + esc(rec.patient.name) + "</button>" +
        '<h1 class="re-page-title">Week ' + w.week_number + ' <span class="re-status-pill re-st-' + (w.status || "not_added") + '">' + esc(statusLabel(w.status)) + "</span></h1>" +
        '<p class="re-sub">' + (w.start_date ? "Starts " + esc(fmtDate(w.start_date)) : "Not added yet") + "</p></header>" +
        '<div class="re-card">' +
        weekFieldHtml("Exercises", w.exercises) +
        weekFieldHtml("Outcomes", w.outcomes) +
        weekFieldHtml("Goals", w.goals) +
        '<div class="re-row-actions"><button class="re-btn re-btn-primary" id="re-edit-week">Edit Week</button>' +
        '<button class="re-btn re-btn-danger-outline" id="re-delete-week">Delete Week</button></div></div>' +
        '<section class="re-card"><div class="re-card-head"><h2 class="re-section-title">Photos &amp; Videos</h2>' +
        '<button class="re-btn re-btn-outline re-btn-sm" id="re-add-media-btn">Add photos or videos</button></div>' +
        '<input type="file" id="re-media-input" accept="image/*,video/*" multiple hidden>' +
        '<div id="re-media-wrap">' + mediaGridHtml(items) + "</div></section></div>";
      document.getElementById("re-back").addEventListener("click", function () { go("patientDetail", { patientId: patientId }); });
      bindMediaGrid(items, function () { RE.screens.weekDetail(params); });
      document.getElementById("re-add-media-btn").addEventListener("click", function () { document.getElementById("re-media-input").click(); });
      bindMediaAdd("re-media-input", function (files) {
        addMediaFiles(patientId, { targetKind: "week", weekId: weekId }, files, function () { RE.screens.weekDetail(params); });
      });
      document.getElementById("re-edit-week").addEventListener("click", function () { go("weekForm", { patientId: patientId, weekId: weekId }); });
      document.getElementById("re-delete-week").addEventListener("click", function () {
        confirmDlg("Delete week?", "Week " + w.week_number + " and its photos and videos will be removed.", "Delete").then(function (ok) {
          if (!ok) return;
          api("deleteweek", { weekId: weekId }).then(function (r) {
            if (!r.ok) { toast(failMsg(r)); return; }
            toast("Week deleted.");
            go("patientDetail", { patientId: patientId });
          }).catch(function (e) { toast(e.message || "Please try again."); });
        });
      });
    }).catch(function (e) {
      root.innerHTML = errorHtml(e.message || "Please try again.", function () { RE.screens.weekDetail(params); });
    });
  };

  RE.screens.weekForm = function (params) {
    var root = app();
    if (!root) return;
    params = params || {};
    var patientId = Number(params.patientId);
    var weekId = params.weekId ? Number(params.weekId) : null;
    if (!patientId) { root.innerHTML = errorHtml("Patient not found.", function () { go("patients"); }); return; }
    root.innerHTML = loadingHtml("Loading…");
    loadRecord(patientId).then(function (rec) {
      var editing = !!weekId;
      var w = editing ? (rec.weeks || []).find(function (x) { return x.id === weekId; }) : null;
      if (editing && !w) { root.innerHTML = errorHtml("Week not found.", function () { go("patientDetail", { patientId: patientId }); }); return; }
      var maxN = (rec.weeks || []).reduce(function (m, x) { return Math.max(m, x.week_number || 0); }, 0);
      var nextN = editing ? w.week_number : maxN + 1;
      root.innerHTML = '<div class="re-wrap re-narrow">' +
        '<header class="re-page-head"><button type="button" class="re-back" id="re-back">‹ Back</button>' +
        '<h1 class="re-page-title">' + (editing ? "Edit Week " + w.week_number : "Add Week " + nextN) + "</h1></header>" +
        '<form class="re-card re-form" id="re-week-form" novalidate>' +
        '<div class="re-err re-form-err" id="err-form"></div>' +
        '<label class="re-label" for="re-f-weeknum">Week Number</label>' +
        '<input id="re-f-weeknum" class="re-input" type="number" min="1" max="52" value="' + nextN + '">' +
        '<div class="re-err" id="err-weeknum"></div>' +
        '<label class="re-label" for="re-f-start">Start Date</label>' +
        '<input id="re-f-start" class="re-input" type="date" value="' + esc(editing ? (w.start_date || "") : "") + '">' +
        '<div class="re-err" id="err-start"></div>' +
        '<label class="re-label" for="re-f-ex">Exercises</label>' +
        '<textarea id="re-f-ex" class="re-input re-textarea" rows="4" placeholder="Write here…">' + esc(editing ? (w.exercises || "") : "") + "</textarea>" +
        '<label class="re-label" for="re-f-out">Outcomes</label>' +
        '<textarea id="re-f-out" class="re-input re-textarea" rows="4" placeholder="Write here…">' + esc(editing ? (w.outcomes || "") : "") + "</textarea>" +
        '<label class="re-label" for="re-f-goals">Goals</label>' +
        '<textarea id="re-f-goals" class="re-input re-textarea" rows="4" placeholder="Write here…">' + esc(editing ? (w.goals || "") : "") + "</textarea>" +
        '<button type="submit" class="re-btn re-btn-primary re-btn-big re-submit" id="re-save-week">' + (editing ? "Save Changes" : "Add Week") + "</button>" +
        "</form></div>";
      document.getElementById("re-back").addEventListener("click", function () {
        go(editing ? "weekDetail" : "patientDetail", editing ? { patientId: patientId, weekId: weekId } : { patientId: patientId });
      });
      document.getElementById("re-week-form").addEventListener("submit", function (e) {
        e.preventDefault();
        clearErrs(root);
        var num = Number(document.getElementById("re-f-weeknum").value);
        var start = document.getElementById("re-f-start").value;
        var body = {
          startDate: start,
          exercises: document.getElementById("re-f-ex").value,
          outcomes: document.getElementById("re-f-out").value,
          goals: document.getElementById("re-f-goals").value
        };
        if (!num || num < 1 || num > 52) { setErr("err-weeknum", "Week number must be between 1 and 52."); return; }
        var btn = document.getElementById("re-save-week");
        btn.disabled = true;
        var call = editing
          ? api("updateweek", Object.assign({ weekId: weekId }, body))
          : api("addweek", Object.assign({ patientId: patientId, weekNumber: num }, body));
        call.then(function (r) {
          btn.disabled = false;
          if (!r.ok) {
            var msg = failMsg(r);
            if (/week/i.test(msg) && /exist|between/i.test(msg)) setErr("err-weeknum", msg);
            else setErr("err-form", msg);
            return;
          }
          toast(editing ? "Week updated." : "Week added.");
          go("patientDetail", { patientId: patientId });
        }).catch(function (err) { btn.disabled = false; setErr("err-form", err.message || "Please try again."); });
      });
    }).catch(function (e) {
      root.innerHTML = errorHtml(e.message || "Please try again.", function () { RE.screens.weekForm(params); });
    });
  };

  /* ================================================================
     7. doctorProfile
     ================================================================ */
  RE.screens.doctorProfile = function (params) {
    var root = app();
    if (!root) return;
    root.innerHTML = loadingHtml("Loading profile…");
    currentUser().then(function (user) {
      var pendingPhotoUrl = null;
      root.innerHTML = '<div class="re-wrap re-narrow">' +
        '<header class="re-page-head"><h1 class="re-page-title">My Profile</h1></header>' +
        '<form class="re-card re-form" id="re-profile-form" novalidate>' +
        '<div class="re-photo-row">' + avatarPickerHtml(user.photo_url, user.name, "re-profile-photo-input") + "</div>" +
        (user.photo_url ? '<div class="re-photo-row"><button type="button" class="re-link-btn" id="re-remove-my-photo">Remove photo</button></div>' : "") +
        '<div class="re-err re-form-err" id="err-form"></div>' +
        '<label class="re-label" for="re-f-name">Name</label>' +
        '<input id="re-f-name" class="re-input" type="text" placeholder="Enter your name" value="' + esc(user.name || "") + '" maxlength="80">' +
        '<div class="re-err" id="err-name"></div>' +
        '<label class="re-label" for="re-f-email">Email</label>' +
        '<input id="re-f-email" class="re-input" type="email" placeholder="Enter your email" value="' + esc(user.email || "") + '" maxlength="120">' +
        '<div class="re-err" id="err-email"></div>' +
        '<label class="re-label" for="re-f-qual">Qualification</label>' +
        '<input id="re-f-qual" class="re-input" type="text" placeholder="Enter your qualification" value="' + esc(user.qualification || "") + '">' +
        '<label class="re-label" for="re-f-clinic">Clinic</label>' +
        '<input id="re-f-clinic" class="re-input" type="text" placeholder="Enter your clinic" value="' + esc(user.clinic || "") + '">' +
        '<label class="re-label" for="re-f-timings">Timings</label>' +
        '<input id="re-f-timings" class="re-input" type="text" placeholder="Enter your timings" value="' + esc(user.timings || "") + '">' +
        '<label class="re-label" for="re-f-bio">Bio</label>' +
        '<textarea id="re-f-bio" class="re-input re-textarea" rows="4" placeholder="Write a short bio…">' + esc(user.bio || "") + "</textarea>" +
        '<button type="submit" class="re-btn re-btn-primary re-btn-big re-submit" id="re-save-profile">Save Profile</button>' +
        "</form></div>";
      var onProfilePhotoPicked = function (file) {
        fileToUrl(file).then(function (url) {
          pendingPhotoUrl = url;
          var wrap = document.getElementById("re-avatar-wrap");
          if (wrap) wrap.outerHTML = avatarPickerHtml(url, document.getElementById("re-f-name").value || user.name || "", "re-profile-photo-input");
          bindAvatarPicker("re-profile-photo-input", onProfilePhotoPicked);
        }).catch(function (e) { toast(e.message || "Please try again."); });
      };
      bindAvatarPicker("re-profile-photo-input", onProfilePhotoPicked);
      var rm = document.getElementById("re-remove-my-photo");
      if (rm) rm.addEventListener("click", function () {
        confirmDlg("Remove photo?", "Your profile photo will be removed.", "Remove").then(function (ok) {
          if (!ok) return;
          api("deletemyphoto").then(function (r) {
            if (!r.ok) { toast(failMsg(r)); return; }
            if (RE.state) RE.state.user = null;
            toast("Photo removed.");
            RE.screens.doctorProfile(params);
          }).catch(function (e) { toast(e.message || "Please try again."); });
        });
      });
      document.getElementById("re-profile-form").addEventListener("submit", function (e) {
        e.preventDefault();
        clearErrs(root);
        var name = document.getElementById("re-f-name").value.trim();
        if (name.length < 2) { setErr("err-name", "Please enter your full name."); return; }
        var btn = document.getElementById("re-save-profile");
        btn.disabled = true;
        api("updateprofile", {
          name: name,
          email: document.getElementById("re-f-email").value.trim(),
          qualification: document.getElementById("re-f-qual").value.trim(),
          clinic: document.getElementById("re-f-clinic").value.trim(),
          timings: document.getElementById("re-f-timings").value.trim(),
          bio: document.getElementById("re-f-bio").value.trim()
        }).then(function (r) {
          if (!r.ok) {
            setErr("err-form", failMsg(r));
            btn.disabled = false;
            return;
          }
          var afterPhoto = pendingPhotoUrl
            ? api("setmyphoto", { photoUrl: pendingPhotoUrl }).catch(function () { /* photo is optional */ })
            : Promise.resolve();
          afterPhoto.then(function () {
            if (RE.state) RE.state.user = null; // force fresh `me` next time
            toast("Profile saved.");
            btn.disabled = false;
            RE.screens.doctorProfile(params);
          });
        }).catch(function (err) { btn.disabled = false; setErr("err-form", err.message || "Please try again."); });
      });
    }).catch(function (e) {
      root.innerHTML = errorHtml(e.message || "Please try again.", function () { RE.screens.doctorProfile(params); });
    });
  };

  /* ---------- self-contained styles (namespaced re-*) ---------- */
  if (!document.getElementById("re-doctor-css")) {
    var st = document.createElement("style");
    st.id = "re-doctor-css";
    st.textContent = [
      ".re-wrap{max-width:960px;margin:0 auto;padding:16px 16px 96px}",
      ".re-narrow{max-width:640px}",
      ".re-loading{padding:48px 16px;text-align:center;color:#5b6478}",
      ".re-card{background:#fff;border:1px solid #e6e9f2;border-radius:28px;padding:20px;margin-bottom:16px;box-shadow:0 2px 10px rgba(16,24,64,.05)}",
      ".re-error-card p{margin:0 0 14px;color:#b3261e}",
      ".re-greeting{font-size:26px;line-height:1.25;margin:4px 0;color:#101838}",
      ".re-page-title{font-size:22px;margin:0;color:#101838}",
      ".re-section-title{font-size:17px;margin:0 0 8px;color:#101838}",
      ".re-sub{color:#5b6478;margin:4px 0;font-size:14px}",
      ".re-summary{color:#2c3550;font-size:15px;margin:6px 0 14px}",
      ".re-empty{color:#8a90a5;font-size:14px;margin:8px 0}",
      ".re-empty-full{grid-column:1/-1;text-align:center;padding:24px 0}",
      ".re-back{background:none;border:0;color:#4f46e5;font-size:15px;padding:4px 0;cursor:pointer;margin-bottom:8px}",
      ".re-page-head{margin-bottom:14px}",
      ".re-home-head{margin:8px 0 16px}",
      ".re-backup-banner{display:flex;gap:12px;align-items:center;justify-content:space-between;border-color:#c7d2fe;background:#eef2ff}",
      ".re-backup-banner p{margin:4px 0 0;color:#3b4364;font-size:14px}",
      ".re-banner-actions{display:flex;gap:8px;flex-shrink:0}",
      ".re-recent-list{list-style:none;margin:0;padding:0}",
      ".re-recent-item{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid #eef0f6;padding:10px 0;cursor:pointer}",
      ".re-recent-item:last-child{border-bottom:0}",
      ".re-recent-text{display:flex;flex-direction:column;flex:1;min-width:0}",
      ".re-recent-text strong{color:#101838;font-size:15px}",
      ".re-recent-text span{color:#8a90a5;font-size:13px}",
      ".re-chevron{color:#aab0c2;font-size:20px}",
      ".re-quick-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}",
      ".re-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border-radius:14px;border:1px solid transparent;padding:12px 18px;font-size:15px;cursor:pointer;background:#fff;color:#101838}",
      ".re-btn:disabled{opacity:.55;cursor:default}",
      ".re-btn-primary{background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff}",
      ".re-btn-outline{border-color:#c7cdea;color:#3730a3;background:#fff}",
      ".re-btn-ghost{color:#5b6478}",
      ".re-btn-danger{background:#dc2626;color:#fff}",
      ".re-btn-danger-outline{border-color:#fca5a5;color:#b91c1c;background:#fff}",
      ".re-btn-big{width:100%;min-height:52px;font-size:16px}",
      ".re-btn-sm{padding:8px 14px;font-size:14px}",
      ".re-search{margin-bottom:16px}",
      ".re-patient-grid{display:grid;grid-template-columns:1fr;gap:12px;margin-bottom:16px}",
      "@media(min-width:640px){.re-patient-grid{grid-template-columns:1fr 1fr}}",
      "@media(min-width:1024px){.re-patient-grid{grid-template-columns:1fr 1fr 1fr}}",
      ".re-patient-card{display:flex;align-items:center;gap:14px;text-align:left;cursor:pointer;width:100%;margin-bottom:0}",
      ".re-patient-card:hover{border-color:#c7d2fe}",
      ".re-patient-text{display:flex;flex-direction:column;min-width:0}",
      ".re-patient-text strong{color:#101838;font-size:16px}",
      ".re-patient-text span{color:#8a90a5;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".re-add-tile{margin-top:4px}",
      ".re-avatar{border-radius:50%;overflow:hidden;display:inline-flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;font-weight:600;flex-shrink:0}",
      ".re-avatar img{width:100%;height:100%;object-fit:cover;display:block}",
      ".re-avatar-initials{font-size:18px}",
      ".re-avatar-picker{display:inline-block}",
      ".re-avatar-btn{position:relative;border:0;background:none;padding:0;cursor:pointer;border-radius:50%}",
      ".re-camera-badge{position:absolute;right:-2px;bottom:-2px;width:30px;height:30px;border-radius:50%;background:#4f46e5;color:#fff;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 2px 6px rgba(16,24,64,.25)}",
      ".re-photo-row{display:flex;justify-content:center;margin:4px 0 8px}",
      ".re-link-btn{background:none;border:0;color:#4f46e5;font-size:13px;padding:2px 0;cursor:pointer}",
      ".re-danger-link{color:#b91c1c}",
      ".re-form .re-label,.re-label{display:block;font-size:14px;font-weight:600;color:#2c3550;margin:14px 0 6px}",
      ".re-input{width:100%;box-sizing:border-box;border:1.5px solid #d5dae8;border-radius:12px;padding:12px 14px;font-size:15px;color:#101838;background:#fff}",
      ".re-input:focus{outline:none;border-color:#4f46e5;box-shadow:0 0 0 3px rgba(79,70,229,.15)}",
      ".re-input::placeholder{color:#9aa1b5}",
      ".re-textarea{resize:vertical;line-height:1.5}",
      ".re-select{appearance:auto}",
      ".re-err{display:block;text-align:left;color:#b3261e;font-size:13px;margin:6px 2px 0;min-height:0}",
      ".re-err:empty{display:none}",
      ".re-form-err{margin:0 0 4px}",
      ".re-submit{margin-top:20px}",
      ".re-detail-head{display:flex;gap:16px;align-items:flex-start;margin-top:8px}",
      ".re-detail-photo{flex-shrink:0}",
      ".re-detail-id{min-width:0}",
      ".re-status-badge{display:inline-block;background:#dcfce7;color:#166534;font-size:12px;font-weight:600;border-radius:999px;padding:3px 10px;margin-top:6px}",
      ".re-head-actions{margin-top:12px}",
      ".re-section-row{display:flex;align-items:center;gap:14px;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid #eef0f6;padding:14px 0;cursor:pointer}",
      ".re-section-row:last-child{border-bottom:0}",
      ".re-section-num{width:30px;height:30px;border-radius:50%;background:#eef2ff;color:#3730a3;font-weight:700;display:flex;align-items:center;justify-content:center;flex-shrink:0}",
      ".re-section-text{display:flex;flex-direction:column;flex:1;min-width:0}",
      ".re-section-text strong{color:#101838;font-size:15px}",
      ".re-section-text span{color:#8a90a5;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".re-media-count{color:#4f46e5 !important;font-weight:600}",
      ".re-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}",
      ".re-card-head .re-section-title{margin:0}",
      ".re-week-list{display:flex;flex-direction:column;gap:10px}",
      ".re-week-card{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:#f8f9fd;border:1px solid #e6e9f2;border-radius:16px;padding:14px;cursor:pointer}",
      ".re-week-num{font-weight:700;color:#101838}",
      ".re-week-date{color:#5b6478;font-size:14px;flex:1}",
      ".re-status-pill{font-size:12px;font-weight:600;border-radius:999px;padding:3px 10px;white-space:nowrap}",
      ".re-st-completed{background:#dcfce7;color:#166534}",
      ".re-st-current{background:#dbeafe;color:#1d4ed8}",
      ".re-st-upcoming{background:#fef3c7;color:#92400e}",
      ".re-st-not_added{background:#e5e7eb;color:#4b5563}",
      ".re-session-list{list-style:none;margin:0 0 12px;padding:0}",
      ".re-session-row{display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid #eef0f6;padding:10px 0;font-size:14px;color:#2c3550}",
      ".re-session-row:last-child{border-bottom:0}",
      ".re-session-form{display:grid;grid-template-columns:1fr;gap:10px}",
      "@media(min-width:640px){.re-session-form{grid-template-columns:150px 1fr auto}}",
      ".re-danger-zone{margin-top:8px}",
      ".re-week-field{margin-bottom:16px}",
      ".re-field-title{font-size:14px;color:#2c3550;margin:0 0 4px}",
      ".re-field-text{font-size:15px;color:#101838;margin:0;white-space:pre-wrap;line-height:1.55}",
      ".re-row-actions{display:flex;gap:10px;margin-top:8px}",
      ".re-media-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:8px}",
      "@media(min-width:640px){.re-media-grid{grid-template-columns:repeat(4,1fr)}}",
      ".re-media-item{position:relative;aspect-ratio:1;border:0;border-radius:14px;overflow:hidden;padding:0;cursor:pointer;background:#eef0f6}",
      ".re-media-item img,.re-media-item video{width:100%;height:100%;object-fit:cover;display:block}",
      ".re-play-badge{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;font-size:22px;text-shadow:0 1px 6px rgba(0,0,0,.6);pointer-events:none}",
      ".re-modal-overlay{position:fixed;inset:0;background:rgba(16,24,64,.55);display:flex;align-items:center;justify-content:center;z-index:1000;padding:16px}",
      ".re-modal{background:#fff;border-radius:24px;padding:22px;max-width:480px;width:100%;max-height:90vh;overflow:auto;box-sizing:border-box}",
      ".re-modal-title{margin:0 0 8px;font-size:18px;color:#101838}",
      ".re-modal-text{color:#5b6478;font-size:14px;margin:0 0 14px;line-height:1.5}",
      ".re-modal-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:16px}",
      ".re-otp-input{letter-spacing:4px;text-align:center;font-size:20px}",
      ".re-test-box{background:#fef3c7;border:1px solid #fcd34d;border-radius:12px;padding:10px 12px;font-size:14px;color:#78350f;margin-bottom:12px}",
      ".re-viewer-media{width:100%;max-height:60vh;object-fit:contain;border-radius:14px;background:#101838;display:block}",
      ".re-viewer-name{color:#5b6478;font-size:13px;margin:10px 0 0;word-break:break-all}",
      ".re-toast-fallback{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#101838;color:#fff;padding:12px 18px;border-radius:12px;font-size:14px;z-index:2000;box-shadow:0 4px 16px rgba(0,0,0,.3);max-width:90vw}"
    ].join("\n");
    document.head.appendChild(st);
  }
})();
