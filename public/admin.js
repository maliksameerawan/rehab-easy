/* Rehab Easy — Admin screens (admin.js)
 *
 * Admin-only screens for the Cloudflare rebuild. Uses the shell globals
 * provided by public/app.js: RE.api(action, body), RE.go(screen, params),
 * RE.t(key), RE.toast(msg), RE.showDialog(opts), RE.state.
 *
 * API actions used (see DESIGN.md §5 / src/index.js):
 *   adminlistusers      -> { users: [{...publicUser, patientCount, recentActivity}] }
 *   adminlistpatients   -> { patients: [{...patient, doctor_name}] } (read-only)
 *   admindoctorrecords  -> { doctor, records: [fullPatientRecord...] }
 *   adminloginlogs      -> { logs }  (body: { search, filter, limit })
 *   adminsetuserstatus  -> { status } (body: { userId, action: approve|reject|block|unblock })
 *   adminsetduration    -> { durationKey, durationEndsAt } (body: { userId, durationKey })
 *
 * Rules enforced here:
 *  - NEVER show a PIN or PIN hash (the API strips them; we never render
 *    pin_hash / pin_salt even if present).
 *  - NO payments, NO appointments anywhere.
 *  - NO "Email Codes / OTP Off" block in the Admin Panel.
 *  - Admin contact is +92 339 4126983 everywhere.
 *  - Admin CANNOT open a patient record from the Patients tab — records
 *    are only viewable from a doctor's own profile (doctorProfileAdmin).
 *  - Overflow fix: every card/grid is min-width:0 constrained, phone and
 *    email are on separate lines, long emails ellipsis, text wraps inside
 *    its box — mobile and laptop.
 */
(function () {
  "use strict";

  var RE = window.RE || (window.RE = {});
  RE.screens = RE.screens || {};

  var ADMIN_PHONE = "+92 339 4126983";
  var ADMIN_EMAIL = "rehabeasyapp@gmail.com";

  var DURATIONS = [
    { key: "lifetime", label: "Lifetime" },
    { key: "6months", label: "6 Months" },
    { key: "1month", label: "1 Month" },
    { key: "7days", label: "7 Days" },
  ];

  var LOG_FILTERS = [
    { value: "", label: "All activity" },
    { value: "login_success", label: "Successful logins" },
    { value: "login_wrong_pin", label: "Wrong PIN" },
    { value: "login_wrong_code", label: "Wrong code" },
    { value: "login_code_issued", label: "Code issued" },
    { value: "login_blocked", label: "Blocked logins" },
    { value: "signup_code_requested", label: "Signup code requested" },
    { value: "signup_completed", label: "Signups completed" },
    { value: "admin_approve", label: "Approvals" },
    { value: "admin_reject", label: "Rejections" },
    { value: "admin_block", label: "Blocks" },
    { value: "admin_unblock", label: "Unblocks" },
    { value: "admin_set_duration", label: "Duration changes" },
    { value: "backup_created", label: "Backups created" },
    { value: "backup_restored", label: "Backups restored" },
  ];

  /* ---------------- helpers ---------------- */

  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function t(key, fallback) {
    try {
      if (RE && typeof RE.t === "function") {
        var v = RE.t(key);
        if (v && v !== key) return v;
      }
    } catch (e) { /* fall through */ }
    return fallback;
  }

  function toast(msg) {
    try {
      if (RE && typeof RE.toast === "function") { RE.toast(msg); return; }
    } catch (e) { /* fall through */ }
    var el = document.getElementById("re-toast-fallback");
    if (!el) {
      el = document.createElement("div");
      el.id = "re-toast-fallback";
      el.className = "re-toast-fallback";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.display = "block";
    setTimeout(function () { el.style.display = "none"; }, 3500);
  }

  function fmtDate(ms) {
    if (!ms) return "—";
    var d = new Date(typeof ms === "string" ? Date.parse(ms) : ms);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) +
      " " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }

  function fmtDay(ms) {
    if (!ms) return "Lifetime";
    var d = new Date(typeof ms === "string" ? Date.parse(ms) : ms);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  function durationLabel(key) {
    for (var i = 0; i < DURATIONS.length; i++) {
      if (DURATIONS[i].key === key) return DURATIONS[i].label;
    }
    return key || "—";
  }

  function statusLabel(s) {
    return { pending: "Pending", active: "Active", blocked: "Blocked", rejected: "Rejected" }[s] || s || "—";
  }

  function go(screen, params) {
    if (RE && typeof RE.go === "function") RE.go(screen, params || {});
  }

  function api(action, body) {
    if (RE && typeof RE.api === "function") return RE.api(action, body || {});
    return Promise.reject(new Error("RE.api is not available."));
  }

  /* Confirm dialog: prefer the shell's RE.showDialog when it resolves to a
   * boolean; otherwise fall back to the native confirm(). Server errors are
   * always shown as-is (err.message / err.error). */
  function confirmDlg(title, message, okText) {
    try {
      if (RE && typeof RE.showDialog === "function") {
        var r = RE.showDialog({
          title: title, body: esc(message),
          actions: [
            { label: okText || "Yes", value: true, kind: "danger" },
            { label: "Cancel", value: false, kind: "ghost" }
          ]
        });
        if (r && typeof r.then === "function") {
          return r.then(function (v) {
            if (typeof v === "boolean") return v;
            if (v && typeof v.confirmed === "boolean") return v.confirmed;
            if (v === undefined || v === null) return false;
            return !!v;
          });
        }
        if (typeof r === "boolean") return Promise.resolve(r);
      }
    } catch (e) { /* fall through to native confirm */ }
    return Promise.resolve(window.confirm(title + "\n\n" + message));
  }

  function showError(err) {
    var msg = (err && (err.error || err.message)) || "Something went wrong. Please try again.";
    toast(msg);
    return msg;
  }

  function initials(name) {
    return String(name || "?").trim().split(/\s+/).slice(0, 2)
      .map(function (w) { return w.charAt(0).toUpperCase(); }).join("") || "?";
  }

  function avatarHtml(user, size) {
    var px = size || 56;
    var photo = user && user.photo_url ? String(user.photo_url) : "";
    // M5: only https:/blob:/data:image: photo URLs are rendered as <img src>.
    if (photo) { try { var pr = new URL(photo).protocol; if (!(pr === "https:" || pr === "blob:" || /^data:image\//i.test(photo))) photo = ""; } catch (e) { photo = ""; } }
    var inner = photo
      ? '<img src="' + esc(photo) + '" alt="" class="re-avatar-img" />'
      : '<span class="re-avatar-initials">' + esc(initials(user && user.name)) + "</span>";
    return '<span class="re-avatar" style="width:' + px + 'px;height:' + px + 'px">' + inner +
      '<span class="re-avatar-cam" title="Photo">&#128247;</span></span>';
  }

  /* ---------------- overflow-safe CSS (injected once) ----------------
   * The known Admin Panel overflow bug: long emails / phone numbers pushed
   * cards wider than the screen and clipped headings. Fix: border-box
   * everywhere, min-width:0 on every grid child, phone/email on separate
   * block lines, long values ellipsis + break-word, and no fixed widths. */
  var CSS_DONE = false;
  function ensureCss() {
    if (CSS_DONE || !document.head) return;
    CSS_DONE = true;
    var css = [
      ".re-adm,.re-adm *{box-sizing:border-box}",
      ".re-adm{width:100%;max-width:100%;min-width:0;padding:16px}",
      ".re-adm h1,.re-adm h2,.re-adm h3{overflow-wrap:break-word;word-break:break-word}",
      ".re-adm-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;width:100%}",
      ".re-adm-card{background:var(--card,#fff);border:1px solid var(--border,#e5e7eb);border-radius:14px;padding:14px;min-width:0;max-width:100%;overflow:hidden}",
      ".re-adm-card h3{margin:0 0 4px;font-size:15px}",
      ".re-adm-num{font-size:26px;font-weight:700;line-height:1.2}",
      ".re-adm-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;min-width:0}",
      ".re-adm-col{min-width:0;flex:1 1 auto}",
      ".re-adm-name{font-weight:700;font-size:15px;overflow-wrap:break-word;word-break:break-word}",
      ".re-adm-line{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;color:var(--card-muted,#6b7280)}",
      ".re-adm-line.wrap{white-space:normal;overflow-wrap:break-word;word-break:break-word}",
      ".re-adm-badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap}",
      ".re-adm-badge.pending{background:#fef3c7;color:#92400e}",
      ".re-adm-badge.active{background:#dcfce7;color:#166534}",
      ".re-adm-badge.blocked{background:#fee2e2;color:#991b1b}",
      ".re-adm-badge.rejected{background:#e5e7eb;color:#374151}",
      ".re-adm-btn{border:1px solid var(--border,#d1d5db);background:var(--card,#fff);color:var(--card-text,#111827);border-radius:10px;padding:8px 12px;font-size:14px;cursor:pointer;white-space:nowrap}",
      ".re-adm-btn.primary{background:#1d4ed8;border-color:#1d4ed8;color:#fff}",
      ".re-adm-btn.danger{color:#b91c1c;border-color:#fecaca}",
      ".re-adm-btn:disabled{opacity:.5;cursor:default}",
      ".re-adm-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}",
      ".re-adm-tab{border:1px solid var(--border,#d1d5db);background:transparent;color:var(--text,#111827);border-radius:999px;padding:7px 14px;font-size:14px;cursor:pointer;white-space:nowrap}",
      ".re-adm-tab.on{background:#1d4ed8;border-color:#1d4ed8;color:#fff}",
      ".re-adm-list{display:flex;flex-direction:column;gap:10px;width:100%;min-width:0}",
      ".re-adm-empty{padding:24px 12px;text-align:center;color:var(--card-muted,#6b7280)}",
      ".re-adm-search{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}",
      ".re-adm-input,.re-adm-select{flex:1 1 160px;min-width:0;border:1px solid var(--input-border,#d1d5db);border-radius:10px;padding:9px 11px;font-size:14px;background:var(--input-bg,#fff);color:var(--input-text,#111827)}",
      ".re-logbox{height:420px;max-height:60vh;overflow-y:auto;overflow-x:hidden;border:1px solid var(--border,#e5e7eb);border-radius:12px;padding:6px;min-width:0}",
      ".re-logrow{display:grid;grid-template-columns:minmax(0,1fr);gap:2px;padding:9px 10px;border-bottom:1px solid var(--border,#f3f4f6);min-width:0}",
      ".re-logrow:last-child{border-bottom:none}",
      ".re-logmeta{font-size:12px;color:var(--card-muted,#6b7280);overflow-wrap:break-word;word-break:break-word}",
      ".re-avatar{position:relative;display:inline-flex;flex:none;border-radius:50%;background:linear-gradient(135deg,#1e3a8a,#7c3aed);color:#fff;align-items:center;justify-content:center;overflow:visible}",
      ".re-avatar-img{width:100%;height:100%;object-fit:cover;border-radius:50%;display:block}",
      ".re-avatar-initials{font-weight:700;font-size:18px}",
      ".re-avatar-cam{position:absolute;right:-2px;bottom:-2px;width:20px;height:20px;border-radius:50%;background:var(--card,#fff);border:1px solid var(--border,#d1d5db);display:flex;align-items:center;justify-content:center;font-size:11px;line-height:1}",
      ".re-profile-head{display:flex;gap:14px;align-items:center;min-width:0;flex-wrap:wrap}",
      ".re-kv{display:grid;grid-template-columns:minmax(90px,140px) minmax(0,1fr);gap:6px 10px;font-size:14px}",
      ".re-kv dt{color:var(--card-muted,#6b7280)}",
      ".re-kv dd{margin:0;min-width:0;overflow-wrap:break-word;word-break:break-word}",
      ".re-section{margin:16px 0}",
      ".re-section h3{margin:0 0 8px}",
      ".re-toast-fallback{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#111827;color:#fff;padding:10px 16px;border-radius:10px;font-size:14px;z-index:9999;display:none;max-width:92vw;overflow-wrap:break-word}",
      "@media (max-width:480px){.re-adm{padding:12px}.re-adm-num{font-size:22px}.re-kv{grid-template-columns:minmax(0,1fr)}}",
    ].join("\n");
    var st = document.createElement("style");
    st.setAttribute("data-re-admin", "1");
    st.textContent = css;
    document.head.appendChild(st);
  }

  function appEl() {
    return document.getElementById("app") || document.body;
  }

  function render(html) {
    ensureCss();
    var el = appEl();
    el.innerHTML = '<div class="re-adm">' + html + "</div>";
    return el.querySelector(".re-adm");
  }

  function spinnerHtml(msg) {
    return '<p class="re-adm-empty">' + esc(msg || "Loading…") + "</p>";
  }

  /* ---------------- shared data ---------------- */

  function loadUsers() {
    return api("adminlistusers", {}).then(function (r) {
      if (!r || !r.ok) throw new Error((r && r.error) || "Could not load doctors.");
      return r.users || [];
    });
  }

  function doctorsOnly(users) {
    return (users || []).filter(function (u) { return u.role === "doctor"; });
  }

  function durationPickerHtml(userId, currentKey) {
    return '<div class="re-adm-row" style="margin-top:8px">' +
      DURATIONS.map(function (d) {
        return '<button type="button" class="re-adm-btn' + (d.key === currentKey ? " primary" : "") +
          '" data-duration="' + d.key + '" data-user="' + userId + '">' + d.label + "</button>";
      }).join("") + "</div>";
  }

  /* Approve flow: Admin picks a duration (clock starts at approval), then
   * we set the duration and approve. Two calls, in order. */
  function approveDoctor(user, onDone) {
    var root = render(
      "<h1>Approve " + esc(user.name) + "</h1>" +
      "<p>Choose how long this doctor can use Rehab Easy. The duration starts today, at approval.</p>" +
      '<div class="re-adm-card"><div class="re-adm-name">' + esc(user.name) + "</div>" +
      '<span class="re-adm-line">' + esc(user.phone || "") + "</span>" +
      '<span class="re-adm-line">' + esc(user.email || "") + "</span></div>" +
      "<h3>Duration</h3>" + durationPickerHtml(user.id, user.duration_key || "lifetime") +
      '<div class="re-adm-row" style="margin-top:16px">' +
      '<button type="button" class="re-adm-btn" id="re-cancel-approve">Cancel</button></div>' +
      '<p class="re-adm-line wrap" id="re-approve-note"></p>'
    );
    root.querySelector("#re-cancel-approve").addEventListener("click", function () { go("adminPanel", { tab: "pending" }); });
    root.querySelectorAll("[data-duration]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var key = btn.getAttribute("data-duration");
        btn.disabled = true;
        var note = root.querySelector("#re-approve-note");
        note.textContent = "Approving…";
        api("adminsetduration", { userId: user.id, durationKey: key })
          .then(function (r1) {
            if (!r1 || !r1.ok) throw new Error(r1.error || "Could not set duration.");
            return api("adminsetuserstatus", { userId: user.id, action: "approve" });
          })
          .then(function (r2) {
            if (!r2 || !r2.ok) throw new Error(r2.error || "Could not approve.");
            toast(user.name + " approved for " + durationLabel(key) + ".");
            if (typeof onDone === "function") onDone();
            go("adminPanel", { tab: "pending" });
          })
          .catch(function (err) { btn.disabled = false; note.textContent = ""; showError(err); });
      });
    });
  }

  function setStatus(user, action, confirmTitle, confirmMsg, successMsg, onDone) {
    confirmDlg(confirmTitle, confirmMsg, action === "approve" ? "Approve" : "Yes")
      .then(function (yes) {
        if (!yes) return;
        return api("adminsetuserstatus", { userId: user.id, action: action })
          .then(function (r) {
            if (!r || !r.ok) throw new Error(r.error || "Could not update this account.");
            toast(successMsg);
            if (typeof onDone === "function") onDone();
          })
          .catch(showError);
      });
  }

  /* ---------------- 1. adminHome ---------------- */

  RE.screens.adminHome = function (params) {
    var me = (RE.state && RE.state.user) || {};
    var root = render("<h1>Salam" + (me.name ? ", " + esc(me.name) : "") + "</h1>" +
      '<p class="re-adm-line wrap">Admin — Rehab Easy</p>' +
      '<div id="re-adm-totals">' + spinnerHtml("Loading totals…") + "</div>" +
      '<div class="re-adm-row" style="margin-top:14px">' +
      '<button type="button" class="re-adm-btn primary" id="re-open-panel">Admin Panel</button></div>' +
      '<div class="re-adm-card" style="margin-top:14px"><h3>Queries</h3>' +
      '<span class="re-adm-line">WhatsApp: ' + esc(ADMIN_PHONE) + "</span>" +
      '<span class="re-adm-line">Email: ' + esc(ADMIN_EMAIL) + "</span></div>");
    root.querySelector("#re-open-panel").addEventListener("click", function () { go("adminPanel", {}); });

    Promise.all([
      loadUsers().catch(function (e) { return null; }),
      api("adminlistpatients", {}).catch(function () { return null; }),
    ]).then(function (res) {
      var users = res[0];
      var pats = res[1];
      var box = root.querySelector("#re-adm-totals");
      if (!box) return;
      if (!users) { box.innerHTML = '<p class="re-adm-empty">Could not load totals.</p>'; return; }
      var docs = doctorsOnly(users);
      var pending = docs.filter(function (u) { return u.status === "pending"; }).length;
      var active = docs.filter(function (u) { return u.status === "active"; }).length;
      var blocked = docs.filter(function (u) { return u.status === "blocked"; }).length;
      var totalPatients = pats && pats.ok ? (pats.patients || []).length
        : docs.reduce(function (n, u) { return n + (u.patientCount || 0); }, 0);
      box.innerHTML =
        '<div class="re-adm-grid">' +
        card("Doctors", docs.length) + card("Pending approvals", pending) +
        card("Active doctors", active) + card("Blocked doctors", blocked) +
        card("Patients", totalPatients) + "</div>";
    });

    function card(label, n) {
      return '<div class="re-adm-card"><div class="re-adm-num">' + n + '</div><div class="re-adm-line wrap">' + esc(label) + "</div></div>";
    }
  };

  /* ---------------- 1b. adminProfile ----------------
   * The shell's bottom nav shows a Profile tab for admin and
   * RE.resolveScreen("profile") tries "adminProfile" first (app.js:387).
   * Without this screen an admin tapping Profile fell back to welcome.
   * Read-only view of the admin's own account + links to Admin Panel
   * and Settings. No edit here (admin edits nothing about themselves). */
  RE.screens.adminProfile = function (params) {
    var me = (RE.state && RE.state.user) || {};
    var root = render("<h1>My Profile</h1>" +
      '<div class="re-adm-card"><div class="re-profile-head">' + avatarHtml(me, 72) +
      '<div class="re-adm-col"><div class="re-adm-name" style="font-size:18px">' + esc(me.name || "Admin") + "</div>" +
      '<span class="re-adm-badge ' + esc(me.status || "") + '">' + esc(statusLabel(me.status)) + "</span></div></div>" +
      '<dl class="re-kv" style="margin-top:14px">' +
      "<dt>Phone</dt><dd>" + esc(me.phone || "—") + "</dd>" +
      "<dt>Email</dt><dd>" + esc(me.email || "—") + "</dd>" +
      "<dt>Role</dt><dd>Admin</dd>" +
      "<dt>Duration</dt><dd>" + esc(durationLabel(me.duration_key)) +
      (me.duration_key && me.duration_key !== "lifetime" ? " · until " + esc(fmtDay(me.duration_ends_at)) : "") + "</dd>" +
      "<dt>Joined</dt><dd>" + esc(fmtDay(me.created_at)) + "</dd>" +
      "<dt>Last backup</dt><dd>" + esc(me.last_backup_at ? fmtDate(me.last_backup_at) : "—") + "</dd>" +
      "</dl></div>" +
      '<div class="re-adm-row" style="margin-top:14px">' +
      '<button type="button" class="re-adm-btn primary" id="re-prof-panel">Admin Panel</button>' +
      '<button type="button" class="re-adm-btn" id="re-prof-settings">Settings</button></div>');
    root.querySelector("#re-prof-panel").addEventListener("click", function () { go("adminPanel", {}); });
    root.querySelector("#re-prof-settings").addEventListener("click", function () { go("settings", {}); });
  };

  /* ---------------- 2. adminPanel ---------------- */

  RE.screens.adminPanel = function (params) {
    var tab = (params && params.tab) || "pending";
    var root = render(
      "<h1>Admin Panel</h1>" +
      '<div class="re-adm-tabs" role="tablist">' +
      tabBtn("pending", "Pending") + tabBtn("doctors", "All Doctors") +
      tabBtn("activity", "Login Activity") + tabBtn("patients", "Patients") +
      "</div>" +
      '<div id="re-panel-body">' + spinnerHtml("Loading…") + "</div>" +
      '<div class="re-adm-row" style="margin-top:14px">' +
      '<button type="button" class="re-adm-btn" id="re-back-home">Back to Home</button></div>'
    );
    function tabBtn(key, label) {
      return '<button type="button" class="re-adm-tab' + (tab === key ? " on" : "") +
        '" data-tab="' + key + '">' + esc(label) + "</button>";
    }
    root.querySelector("#re-back-home").addEventListener("click", function () { go("adminHome", {}); });
    root.querySelectorAll("[data-tab]").forEach(function (b) {
      b.addEventListener("click", function () { go("adminPanel", { tab: b.getAttribute("data-tab") }); });
    });
    var body = root.querySelector("#re-panel-body");
    if (tab === "pending") renderPending(body);
    else if (tab === "doctors") renderAllDoctors(body);
    else if (tab === "activity") renderLoginActivity(body, { inPanel: true });
    else renderPatientsTab(body);
  };

  function doctorCardHtml(u, opts) {
    opts = opts || {};
    var name = esc(u.name || "Doctor");
    var phone = esc(u.phone || "");
    var email = esc(u.email || "");
    var status = '<span class="re-adm-badge ' + esc(u.status || "") + '">' + esc(statusLabel(u.status)) + "</span>";
    var dur = "Duration: " + esc(durationLabel(u.duration_key)) +
      (u.duration_key === "lifetime" ? "" : " · until " + esc(fmtDay(u.duration_ends_at)));
    var html = '<div class="re-adm-card"><div class="re-adm-row">' + avatarHtml(u, 48) +
      '<div class="re-adm-col"><div class="re-adm-name">' + name + "</div>" +
      '<span class="re-adm-line">' + phone + "</span>" +
      '<span class="re-adm-line">' + email + "</span>" +
      '<span class="re-adm-line wrap">' + esc(dur) + "</span>" +
      '<span class="re-adm-line wrap">Patients: ' + (u.patientCount || 0) +
      " · Joined: " + esc(fmtDay(u.created_at)) + "</span></div>" +
      '<div class="re-adm-col" style="flex:0 0 auto">' + status + "</div></div>";
    if (opts.actions) html += '<div class="re-adm-row" style="margin-top:10px">' + opts.actions + "</div>";
    return html + "</div>";
  }

  function refreshPanel(tab) { go("adminPanel", { tab: tab }); }

  function renderPending(body) {
    body.innerHTML = spinnerHtml("Loading pending doctors…");
    loadUsers().then(function (users) {
      var pending = doctorsOnly(users).filter(function (u) { return u.status === "pending"; });
      if (!pending.length) {
        body.innerHTML = '<p class="re-adm-empty">No pending approvals.</p>';
        return;
      }
      body.innerHTML = '<div class="re-adm-list">' + pending.map(function (u) {
        return doctorCardHtml(u, {
          actions:
            '<button type="button" class="re-adm-btn primary" data-approve="' + u.id + '">Approve</button>' +
            '<button type="button" class="re-adm-btn danger" data-reject="' + u.id + '">Reject</button>' +
            '<button type="button" class="re-adm-btn" data-view="' + u.id + '">View Profile</button>',
        });
      }).join("") + "</div>";
      bindDoctorButtons(body, pending, "pending");
    }).catch(function (err) {
      body.innerHTML = '<p class="re-adm-empty">' + esc(showError(err)) + "</p>";
    });
  }

  function renderAllDoctors(body) {
    body.innerHTML = spinnerHtml("Loading doctors…");
    loadUsers().then(function (users) {
      var docs = doctorsOnly(users);
      if (!docs.length) { body.innerHTML = '<p class="re-adm-empty">No doctors yet.</p>'; return; }
      body.innerHTML = '<div class="re-adm-list">' + docs.map(function (u) {
        var actions =
          '<button type="button" class="re-adm-btn" data-view="' + u.id + '">View Profile</button>';
        if (u.status === "active") {
          actions += '<button type="button" class="re-adm-btn danger" data-block="' + u.id + '">Block</button>';
        } else if (u.status === "blocked") {
          actions += '<button type="button" class="re-adm-btn" data-unblock="' + u.id + '">Unblock</button>';
        } else if (u.status === "rejected") {
          actions += '<button type="button" class="re-adm-btn" data-approve="' + u.id + '">Approve</button>';
        }
        if (u.status === "active" || u.status === "blocked") {
          actions += '<button type="button" class="re-adm-btn" data-toggle-duration="' + u.id + '">Change Duration</button>';
        }
        return doctorCardHtml(u, { actions: actions }) +
          '<div class="re-adm-card" id="re-dur-' + u.id + '" style="display:none;margin-top:-6px">' +
          "<h3>Change duration for " + esc(u.name) + "</h3>" +
          '<p class="re-adm-line wrap">The new duration starts today.</p>' +
          durationPickerHtml(u.id, u.duration_key) + "</div>";
      }).join("") + "</div>";
      bindDoctorButtons(body, docs, "doctors");
      body.querySelectorAll("[data-toggle-duration]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var box = body.querySelector("#re-dur-" + btn.getAttribute("data-toggle-duration"));
          if (box) box.style.display = box.style.display === "none" ? "block" : "none";
        });
      });
      body.querySelectorAll("[data-user]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var userId = Number(btn.getAttribute("data-user"));
          var key = btn.getAttribute("data-duration");
          var u = docs.find(function (d) { return d.id === userId; });
          if (!u) return;
          confirmDlg("Change duration",
            "Set " + u.name + "'s duration to " + durationLabel(key) + "? It starts today.",
            "Change").then(function (yes) {
            if (!yes) return;
            api("adminsetduration", { userId: userId, durationKey: key })
              .then(function (r) {
                if (!r || !r.ok) throw new Error(r.error || "Could not change duration.");
                toast("Duration set to " + durationLabel(key) + " for " + u.name + ".");
                refreshPanel("doctors");
              }).catch(showError);
          });
        });
      });
    }).catch(function (err) {
      body.innerHTML = '<p class="re-adm-empty">' + esc(showError(err)) + "</p>";
    });
  }

  function bindDoctorButtons(scope, users, tab) {
    function find(id) { return users.find(function (u) { return String(u.id) === String(id); }); }
    scope.querySelectorAll("[data-view]").forEach(function (b) {
      b.addEventListener("click", function () { go("doctorProfileAdmin", { doctorId: Number(b.getAttribute("data-view")) }); });
    });
    scope.querySelectorAll("[data-approve]").forEach(function (b) {
      b.addEventListener("click", function () {
        var u = find(b.getAttribute("data-approve"));
        if (u) approveDoctor(u, function () { refreshPanel(tab); });
      });
    });
    scope.querySelectorAll("[data-reject]").forEach(function (b) {
      b.addEventListener("click", function () {
        var u = find(b.getAttribute("data-reject"));
        if (!u) return;
        setStatus(u, "reject", "Reject doctor",
          "Reject " + u.name + " (" + (u.phone || "") + ")? They will not be able to log in.",
          u.name + " rejected.", function () { refreshPanel(tab); });
      });
    });
    scope.querySelectorAll("[data-block]").forEach(function (b) {
      b.addEventListener("click", function () {
        var u = find(b.getAttribute("data-block"));
        if (!u) return;
        setStatus(u, "block", "Block doctor",
          "Block " + u.name + "? They will not be able to log in until unblocked.",
          u.name + " blocked.", function () { refreshPanel(tab); });
      });
    });
    scope.querySelectorAll("[data-unblock]").forEach(function (b) {
      b.addEventListener("click", function () {
        var u = find(b.getAttribute("data-unblock"));
        if (!u) return;
        setStatus(u, "unblock", "Unblock doctor",
          "Unblock " + u.name + "? They will be able to log in again.",
          u.name + " unblocked.", function () { refreshPanel(tab); });
      });
    });
  }

  function renderPatientsTab(body) {
    body.innerHTML = spinnerHtml("Loading patients…");
    api("adminlistpatients", {}).then(function (r) {
      if (!r || !r.ok) throw new Error((r && r.error) || "Could not load patients.");
      var list = r.patients || [];
      if (!list.length) { body.innerHTML = '<p class="re-adm-empty">No patients yet.</p>'; return; }
      body.innerHTML = '<p class="re-adm-line wrap">Read-only list. To view a patient record, open the doctor\'s profile and use "View Records of Patient".</p>' +
        '<div class="re-adm-list">' + list.map(function (p) {
          return '<div class="re-adm-card"><div class="re-adm-row">' + avatarHtml(p, 44) +
            '<div class="re-adm-col"><div class="re-adm-name">' + esc(p.name || "Patient") + "</div>" +
            '<span class="re-adm-line">' + esc(p.phone || "") + "</span>" +
            '<span class="re-adm-line wrap">' + esc(p.condition || "") + "</span>" +
            '<span class="re-adm-line wrap">Doctor: ' + esc(p.doctor_name || "—") + "</span></div></div></div>";
        }).join("") + "</div>";
    }).catch(function (err) {
      body.innerHTML = '<p class="re-adm-empty">' + esc(showError(err)) + "</p>";
    });
  }

  /* ---------------- 5. loginActivity ---------------- */

  function logLabel(event) {
    var map = {
      login_success: "Login successful", login_wrong_pin: "Wrong PIN",
      login_wrong_code: "Wrong code", login_code_issued: "Login code issued",
      login_blocked: "Login blocked", signup_code_requested: "Signup code requested",
      signup_completed: "Signup completed", admin_approve: "Doctor approved",
      admin_reject: "Doctor rejected", admin_block: "Doctor blocked",
      admin_unblock: "Doctor unblocked", admin_set_duration: "Duration changed",
      backup_created: "Backup created", backup_restored: "Backup restored",
      auto_backup_failed: "Auto backup failed",
    };
    return map[event] || String(event || "").replace(/_/g, " ");
  }

  function renderLoginActivity(body, opts) {
    body.innerHTML =
      '<div class="re-adm-search">' +
      '<input type="search" class="re-adm-input" id="re-log-search" placeholder="Search name, event or detail…" aria-label="Search login activity" />' +
      '<select class="re-adm-select" id="re-log-filter" aria-label="Filter login activity">' +
      LOG_FILTERS.map(function (f) { return '<option value="' + f.value + '">' + esc(f.label) + "</option>"; }).join("") +
      "</select></div>" +
      '<div class="re-logbox" id="re-logbox">' + spinnerHtml("Loading login activity…") + "</div>";
    var box = body.querySelector("#re-logbox");
    var searchEl = body.querySelector("#re-log-search");
    var filterEl = body.querySelector("#re-log-filter");
    var timer = null;

    function load() {
      var search = searchEl.value.trim();
      var filter = filterEl.value;
      box.innerHTML = spinnerHtml("Loading login activity…");
      api("adminloginlogs", { search: search, filter: filter, limit: 200 })
        .then(function (r) {
          if (!r || !r.ok) throw new Error((r && r.error) || "Could not load login activity.");
          var logs = r.logs || [];
          if (!logs.length) { box.innerHTML = '<p class="re-adm-empty">No login activity found.</p>'; return; }
          box.innerHTML = logs.map(function (l) {
            return '<div class="re-logrow"><div class="re-adm-name">' + esc(logLabel(l.event)) + "</div>" +
              '<div class="re-adm-line wrap">' + esc(l.actor_name || "—") +
              (l.detail ? " — " + esc(l.detail) : "") + "</div>" +
              '<div class="re-logmeta">' + esc(fmtDate(l.created_at)) + "</div></div>";
          }).join("");
        })
        .catch(function (err) { box.innerHTML = '<p class="re-adm-empty">' + esc(showError(err)) + "</p>"; });
    }
    function debounced() {
      clearTimeout(timer);
      timer = setTimeout(load, 350);
    }
    searchEl.addEventListener("input", debounced);
    filterEl.addEventListener("change", load);
    load();
  }

  RE.screens.loginActivity = function (params) {
    var root = render("<h1>Login Activity</h1>" +
      '<div id="re-log-body"></div>' +
      '<div class="re-adm-row" style="margin-top:14px">' +
      '<button type="button" class="re-adm-btn" id="re-log-back">Back to Admin Panel</button></div>');
    root.querySelector("#re-log-back").addEventListener("click", function () { go("adminPanel", { tab: "activity" }); });
    renderLoginActivity(root.querySelector("#re-log-body"), {});
  };

  /* ---------------- 4. doctorProfileAdmin ---------------- */

  RE.screens.doctorProfileAdmin = function (params) {
    var doctorId = params && (params.doctorId || params.doctor_id || (params.doctor && params.doctor.id));
    var root = render("<h1>Doctor Profile</h1>" +
      '<div id="re-doc-body">' + spinnerHtml("Loading doctor profile…") + "</div>" +
      '<div class="re-adm-row" style="margin-top:14px">' +
      '<button type="button" class="re-adm-btn" id="re-doc-back">Back to Admin Panel</button></div>');
    root.querySelector("#re-doc-back").addEventListener("click", function () { go("adminPanel", { tab: "doctors" }); });
    if (!doctorId) {
      root.querySelector("#re-doc-body").innerHTML = '<p class="re-adm-empty">No doctor selected.</p>';
      return;
    }
    var body = root.querySelector("#re-doc-body");
    api("admindoctorrecords", { doctorId: Number(doctorId) }).then(function (r) {
      if (!r || !r.ok) throw new Error((r && r.error) || "Could not load this doctor.");
      var d = r.doctor || {};
      var records = r.records || [];
      var html =
        '<div class="re-adm-card"><div class="re-profile-head">' + avatarHtml(d, 72) +
        '<div class="re-adm-col"><div class="re-adm-name" style="font-size:18px">' + esc(d.name || "Doctor") + "</div>" +
        '<span class="re-adm-badge ' + esc(d.status || "") + '">' + esc(statusLabel(d.status)) + "</span> " +
        '<span class="re-adm-line wrap">Duration: ' + esc(durationLabel(d.duration_key)) +
        (d.duration_key === "lifetime" ? "" : " · until " + esc(fmtDay(d.duration_ends_at))) + "</span></div></div>" +
        '<dl class="re-kv" style="margin-top:14px">' +
        "<dt>Phone</dt><dd>" + esc(d.phone || "—") + "</dd>" +
        "<dt>Email</dt><dd>" + esc(d.email || "—") + "</dd>" +
        "<dt>Qualification</dt><dd>" + esc(d.qualification || "—") + "</dd>" +
        "<dt>Clinic</dt><dd>" + esc(d.clinic || "—") + "</dd>" +
        "<dt>Timings</dt><dd>" + esc(d.timings || "—") + "</dd>" +
        "<dt>Bio</dt><dd>" + esc(d.bio || "—") + "</dd>" +
        "<dt>Language</dt><dd>" + esc(d.language || "—") + "</dd>" +
        "<dt>Joined</dt><dd>" + esc(fmtDay(d.created_at)) + "</dd>" +
        "<dt>Last backup</dt><dd>" + esc(d.last_backup_at ? fmtDate(d.last_backup_at) : "—") + "</dd>" +
        "</dl></div>";

      html += '<div class="re-section"><h3>Patients (' + records.length + ")</h3>";
      if (!records.length) {
        html += '<p class="re-adm-empty">This doctor has no patients yet.</p>';
      } else {
        html += '<div class="re-adm-list">' + records.map(function (rec, i) {
          var p = rec.patient || {};
          return '<div class="re-adm-card"><div class="re-adm-row">' + avatarHtml(p, 44) +
            '<div class="re-adm-col"><div class="re-adm-name">' + esc(p.name || "Patient") + "</div>" +
            '<span class="re-adm-line">' + esc(p.phone || "") + "</span>" +
            '<span class="re-adm-line wrap">' + esc(p.condition || "") + "</span></div></div>" +
            '<div class="re-adm-row" style="margin-top:10px">' +
            '<button type="button" class="re-adm-btn" data-rec="' + i + '">View Records of Patient</button></div>' +
            '<div id="re-rec-' + i + '" style="display:none;margin-top:12px"></div></div>';
        }).join("") + "</div>";
      }
      html += "</div>";
      body.innerHTML = html;

      body.querySelectorAll("[data-rec]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var i = Number(btn.getAttribute("data-rec"));
          var rec = records[i];
          var box = body.querySelector("#re-rec-" + i);
          if (!box || !rec) return;
          if (box.style.display === "none") {
            box.innerHTML = recordHtml(rec);
            box.style.display = "block";
            btn.textContent = "Hide Records";
          } else {
            box.style.display = "none";
            btn.textContent = "View Records of Patient";
          }
        });
      });
    }).catch(function (err) {
      body.innerHTML = '<p class="re-adm-empty">' + esc(showError(err)) + "</p>";
    });
  };

  function recordHtml(rec) {
    var p = rec.patient || {};
    var s = rec.sections || {};
    var weeks = rec.weeks || [];
    var media = rec.sectionMedia || {};
    function sectionBlock(title, kind) {
      var items = (media[kind] || []).map(function (m) {
        return '<span class="re-adm-line wrap">' + esc(m.file_name || m.storage_url || "Media") + "</span>";
      }).join("");
      return '<div class="re-adm-card" style="margin-top:8px"><h3>' + esc(title) + "</h3>" +
        '<p class="re-adm-line wrap">' + esc(s[kind] || "—") + "</p>" + items + "</div>";
    }
    var html = '<div class="re-adm-card" style="background:var(--surface-soft,#f9fafb)">' +
      '<div class="re-adm-name">' + esc(p.name || "Patient") + " — Full Record</div>" +
      '<span class="re-adm-line">Age: ' + esc(p.age == null ? "—" : p.age) + " · " + esc(p.gender || "—") + "</span>" +
      '<span class="re-adm-line wrap">Condition: ' + esc(p.condition || "—") + "</span>" +
      '<span class="re-adm-line wrap">Diagnosis: ' + esc(p.diagnosis || "—") + "</span></div>" +
      sectionBlock("1. Documentation", "documentation") +
      sectionBlock("2. History", "history") +
      sectionBlock("3. Assessment Plan", "assessment");
    html += '<div class="re-section"><h3>Treatment Weeks</h3>';
    if (!weeks.length) html += '<p class="re-adm-empty">No treatment weeks yet.</p>';
    else {
      html += weeks.map(function (w) {
        var wm = (w.media || []).map(function (m) {
          return '<span class="re-adm-line wrap">' + esc(m.file_name || "Media") + "</span>";
        }).join("");
        return '<div class="re-adm-card" style="margin-top:8px"><div class="re-adm-name">Week ' + esc(w.week_number) +
          " · " + esc(w.status || "") + "</div>" +
          '<span class="re-adm-line wrap">Start: ' + esc(w.start_date || "—") + "</span>" +
          '<p class="re-adm-line wrap"><strong>Exercises:</strong> ' + esc(w.exercises || "—") + "</p>" +
          '<p class="re-adm-line wrap"><strong>Outcomes:</strong> ' + esc(w.outcomes || "—") + "</p>" +
          '<p class="re-adm-line wrap"><strong>Goals:</strong> ' + esc(w.goals || "—") + "</p>" + wm + "</div>";
      }).join("");
    }
    return html + "</div>";
  }

  // Expose a tiny handle for the shell/tests (no secrets, read-only info).
  RE.admin = {
    screens: ["adminHome", "adminPanel", "adminProfile", "doctorProfileAdmin", "loginActivity"],
    contact: { phone: ADMIN_PHONE, email: ADMIN_EMAIL },
  };
})();
