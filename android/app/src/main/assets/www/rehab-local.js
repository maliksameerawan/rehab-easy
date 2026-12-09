/* Rehab Easy — local backend shim (standalone APK build).
 *
 * The Rehab Easy web app is a fullstack app: its React client
 * talks to a server by POSTing {action, args} to "./actions" and reading
 * back {data} (or {error}). A fullstack artifact has no public URL, so a
 * plain WebView wrapper cannot reach it. This file re-implements that same
 * "./actions" contract on-device, in plain JavaScript over localStorage,
 * using the exact same action names, request fields, response shapes and
 * error messages as server/src/actions.ts (security model from the 22 Nov
 * 2026 audit: salted+hashed PINs and codes, server-side sessions, strict
 * per-doctor isolation, login activity log).
 *
 * It is loaded as a classic <script> BEFORE the app bundle, so it replaces
 * window.fetch before the SDK's action client captures it. Only requests
 * whose path ends with "/actions" are answered locally; everything else
 * passes through to the real fetch.
 *
 * Honest limits of this on-device build (see README.md):
 *  - Data lives on this device only (localStorage) — no cross-device sync.
 *  - Photos are downscaled to max 1600px before storing, so they fit.
 *  - Videos must be small (a few MB); localStorage cannot hold big files.
 */
(function () {
  "use strict";

  /* ---------- SHA-256 (sync, pure JS: crypto.subtle is not available on
     file:// in every WebView, and PINs/codes must still be hashed) ---------- */
  function sha256Ascii(ascii) {
    function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
    var maxWord = Math.pow(2, 32), result = "";
    var words = [], bitLength = ascii.length * 8;
    var hash = sha256Ascii.h = sha256Ascii.h || [];
    var k = sha256Ascii.k = sha256Ascii.k || [];
    var primeCounter = k.length, isComposite = {};
    for (var candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (var i = 0; i < 313; i += candidate) { isComposite[i] = candidate; }
        hash[primeCounter] = (Math.pow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    ascii += "\x80";
    while (ascii.length % 64 - 56) { ascii += "\x00"; }
    for (var i2 = 0; i2 < ascii.length; i2++) {
      var j = ascii.charCodeAt(i2);
      if (j >> 8) { return ""; }
      words[i2 >> 2] |= j << ((3 - i2) % 4) * 8;
    }
    words[words.length] = (bitLength / maxWord) | 0;
    words[words.length] = bitLength;
    for (var j2 = 0; j2 < words.length;) {
      var w = words.slice(j2, j2 += 16), oldHash = hash;
      hash = hash.slice(0, 8);
      for (var i3 = 0; i3 < 64; i3++) {
        var w15 = w[i3 - 15], w2 = w[i3 - 2];
        var a = hash[0], e = hash[4];
        var temp1 = hash[7]
          + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25))
          + ((e & hash[5]) ^ (~e & hash[6]))
          + k[i3]
          + (w[i3] = i3 < 16 ? w[i3] : (w[i3 - 16]
            + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3))
            + w[i3 - 7]
            + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
        var temp2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22))
          + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash = [(temp1 + temp2) | 0].concat(hash);
        hash[4] = (hash[4] + temp1) | 0;
      }
      for (var i4 = 0; i4 < 8; i4++) { hash[i4] = (hash[i4] + oldHash[i4]) | 0; }
    }
    for (var i5 = 0; i5 < 8; i5++) {
      for (var j3 = 3; j3 + 1; j3--) {
        var b = (hash[i5] >> (j3 * 8)) & 255;
        result += (b < 16 ? "0" : "") + b.toString(16);
      }
    }
    return result;
  }
  function sha256Hex(text) {
    return sha256Ascii(unescape(encodeURIComponent(text)));
  }

  /* ---------- tiny helpers ---------- */
  function randomHex(bytes) {
    var out = "";
    try {
      var buf = new Uint8Array(bytes);
      if (typeof crypto !== "undefined" && crypto.getRandomValues) {
        crypto.getRandomValues(buf);
        for (var i = 0; i < buf.length; i++) {
          out += ("0" + buf[i].toString(16)).slice(-2);
        }
        return out;
      }
    } catch (e) { /* fall through to Math.random */ }
    for (var k = 0; k < bytes; k++) {
      out += ("0" + Math.floor(Math.random() * 256).toString(16)).slice(-2);
    }
    return out;
  }
  function hashSecret(secret) {
    var salt = randomHex(16);
    return salt + ":" + sha256Hex(salt + ":" + secret);
  }
  function verifySecret(secret, stored) {
    if (!stored) { return false; }
    var parts = String(stored).split(":");
    if (parts.length < 2 || !parts[0] || !parts[1]) { return false; }
    return sha256Hex(parts[0] + ":" + secret) === parts[1];
  }
  function isoNow() { return new Date().toISOString(); }
  function err(message) { throw new Error(message); }

  /* ---------- storage ---------- */
  var DB_KEY = "rehabeasy.localdb.v1";
  function emptyDb() {
    return {
      seq: { user: 1, otp: 1, patient: 1, section: 1, week: 1, media: 1,
        appointment: 1, session: 1, payment: 1, backup: 1, log: 1 },
      users: [], otps: [], sessions: [], patients: [], sections: [],
      weeks: [], media: [], appointments: [], treatmentSessions: [],
      payments: [], backups: [], loginLogs: []
    };
  }
  function createBackend(storage) {
    function loadDb() {
      try {
        var raw = storage.getItem(DB_KEY);
        if (!raw) { return emptyDb(); }
        var db = JSON.parse(raw);
        if (!db || typeof db !== "object" || !db.users) { return emptyDb(); }
        return db;
      } catch (e) { return emptyDb(); }
    }
    function saveDb(db) {
      try {
        storage.setItem(DB_KEY, JSON.stringify(db));
      } catch (e) {
        err("This device is out of storage space for Rehab Easy. Delete a photo or video first, then try again.");
      }
    }
    function nextId(db, kind) {
      var id = db.seq[kind] || 1;
      db.seq[kind] = id + 1;
      return id;
    }
    function logAttempt(db, entry) {
      db.loginLogs.push({
        id: nextId(db, "log"), phone: entry.phone,
        userId: entry.userId != null ? entry.userId : null,
        event: entry.event, success: !!entry.success,
        detail: entry.detail || "", createdAt: isoNow()
      });
    }

    /* ---------- lockout / OTP ---------- */
    var LOCK_MS = 15 * 60 * 1000;
    var OTP_TTL_MS = 2 * 60 * 1000;
    function lockMessage(user) {
      if (user.lockedUntil && user.lockedUntil > Date.now()) {
        var mins = Math.max(1, Math.ceil((user.lockedUntil - Date.now()) / 60000));
        return "Account locked after too many wrong tries. Try again in " + mins +
          " minute" + (mins === 1 ? "" : "s") + ", or contact the Admin.";
      }
      return null;
    }
    function registerFailure(db, user) {
      var attempts = (user.failedAttempts || 0) + 1;
      if (attempts >= 3) {
        user.failedAttempts = 0;
        user.lockedUntil = Date.now() + LOCK_MS;
        return "Too many wrong tries. Your account is locked for 15 minutes — please contact the Admin.";
      }
      user.failedAttempts = attempts;
      return "Incorrect details. " + (3 - attempts) + " " +
        (3 - attempts === 1 ? "try" : "tries") + " left before a 15-minute lock.";
    }
    function resetFailures(user) { user.failedAttempts = 0; user.lockedUntil = null; }
    function issueOtp(db, args) {
      db.otps.forEach(function (o) {
        if (o.phone === args.phone && o.purpose === args.purpose && !o.used) { o.used = true; }
      });
      var code = String(Math.floor(100000 + Math.random() * 900000));
      db.otps.push({
        id: nextId(db, "otp"), phone: args.phone, purpose: args.purpose,
        codeHash: hashSecret(code),
        pendingName: args.pendingName != null ? args.pendingName : null,
        pendingEmail: args.pendingEmail != null ? args.pendingEmail : null,
        pendingRole: args.pendingRole != null ? args.pendingRole : null,
        expiresAt: Date.now() + OTP_TTL_MS, attempts: 0, used: false
      });
      return code;
    }
    function verifyOtp(db, phone, purpose, code) {
      var candidates = db.otps.filter(function (o) {
        return o.phone === phone && o.purpose === purpose && !o.used;
      }).sort(function (a, b) { return b.id - a.id; });
      var otp = candidates[0];
      if (!otp) { err("No code was requested for this number. Start again."); }
      if (otp.expiresAt < Date.now()) {
        otp.used = true;
        err("This code has expired (codes are valid for 2 minutes). Request a new one.");
      }
      if (!verifySecret(code, otp.codeHash)) {
        otp.attempts = (otp.attempts || 0) + 1;
        if (otp.attempts >= 3) { otp.used = true; }
        err(otp.attempts >= 3
          ? "Wrong code three times — this code is cancelled. Request a new one."
          : "That code is not correct. Check the test box and try again.");
      }
      otp.used = true;
      return otp;
    }

    /* ---------- sessions / access ---------- */
    function userById(db, id) {
      for (var i = 0; i < db.users.length; i++) {
        if (db.users[i].id === id) { return db.users[i]; }
      }
      return null;
    }
    function requireUser(db, token) {
      if (!token || String(token).length < 10) {
        err("You are not logged in. Please log in again.");
      }
      var session = null;
      for (var i = 0; i < db.sessions.length; i++) {
        if (db.sessions[i].token === token) { session = db.sessions[i]; break; }
      }
      if (!session) { err("You are not logged in. Please log in again."); }
      var user = userById(db, session.userId);
      if (!user) { err("This account no longer exists."); }
      if (user.status === "blocked") {
        err("Your account has been blocked. Please contact the Admin.");
      }
      if (user.status !== "active") { err("This account is not active yet."); }
      return user;
    }
    function requireDoctor(db, token) {
      var user = requireUser(db, token);
      if (user.role !== "doctor") { err("Only doctors can do this."); }
      return user;
    }
    function requireAdmin(db, token) {
      var user = requireUser(db, token);
      if (user.role !== "admin") { err("Only the Admin can do this."); }
      return user;
    }
    function ownPatient(db, doctor, patientId) {
      for (var i = 0; i < db.patients.length; i++) {
        var p = db.patients[i];
        if (p.id === patientId) {
          if (p.doctorId !== doctor.id) {
            err("This patient record is not available to your account.");
          }
          return p;
        }
      }
      err("This patient record is not available to your account.");
      return null;
    }
    function publicUser(user) {
      return {
        id: user.id, role: user.role, name: user.name, phone: user.phone,
        email: user.email, status: user.status,
        qualification: user.qualification || "", clinic: user.clinic || "",
        photoUrl: user.photoDataUrl || null,
        language: user.language || "en", theme: user.theme || "teal",
        backupFrequency: user.backupFrequency || "weekly",
        duration: user.duration || "lifetime",
        expiresAt: user.expiresAt ? new Date(user.expiresAt).toISOString() : null,
        createdAt: user.createdAt
      };
    }
    function mediaOut(m) {
      return {
        id: m.id, mediaType: m.mediaType, url: m.dataUrl || null,
        targetKind: m.targetKind, sectionKind: m.sectionKind != null ? m.sectionKind : null,
        weekId: m.weekId != null ? m.weekId : null
      };
    }
    function buildRecord(db, patientRow, doctorName, patientFacing) {
      var kinds = ["documentation", "history", "assessment"];
      var sections = kinds.map(function (kind) {
        var text = "";
        for (var i = 0; i < db.sections.length; i++) {
          if (db.sections[i].patientId === patientRow.id && db.sections[i].kind === kind) {
            text = db.sections[i].text || "";
          }
        }
        var media = db.media.filter(function (m) {
          return m.patientId === patientRow.id && m.targetKind === "section" && m.sectionKind === kind;
        }).map(mediaOut);
        return { kind: kind, text: text, media: media };
      });
      var todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      var weeks = db.weeks.filter(function (w) { return w.patientId === patientRow.id; })
        .sort(function (a, b) { return a.weekNumber - b.weekNumber; })
        .filter(function (w) {
          if (!patientFacing) { return true; }
          if (!w.startDate) { return true; }
          var start = new Date(w.startDate + "T00:00:00");
          if (isNaN(start.getTime())) { return true; }
          var end = new Date(start.getTime() + 7 * 24 * 3600 * 1000);
          return end.getTime() > todayStart.getTime();
        })
        .map(function (w) {
          return {
            id: w.id, weekNumber: w.weekNumber, startDate: w.startDate || "",
            exercises: w.exercises || "", outcomes: w.outcomes || "", goals: w.goals || "",
            media: db.media.filter(function (m) {
              return m.targetKind === "week" && m.weekId === w.id;
            }).map(mediaOut)
          };
        });
      var appointments = db.appointments.filter(function (a) {
        return a.patientId === patientRow.id;
      }).sort(function (a, b) {
        return a.dateTime < b.dateTime ? -1 : a.dateTime > b.dateTime ? 1 : 0;
      }).map(function (a) {
        return { id: a.id, dateTime: a.dateTime, note: a.note || "", status: a.status };
      });
      return {
        patient: {
          id: patientRow.id, name: patientRow.name, phone: patientRow.phone || "",
          age: patientRow.age != null ? patientRow.age : null,
          gender: patientRow.gender || "", condition: patientRow.condition || "",
          photoUrl: patientRow.photoDataUrl || null, createdAt: patientRow.createdAt
        },
        doctorName: doctorName, sections: sections, weeks: weeks,
        appointments: appointments
      };
    }

    /* ---------- media: shrink big phone photos so they fit localStorage ---------- */
    function maybeDownscaleImage(dataBase64, mimeType) {
      if (typeof Image === "undefined" || typeof document === "undefined") {
        return Promise.resolve({ dataBase64: dataBase64, mimeType: mimeType });
      }
      var approxBytes = Math.floor(dataBase64.length * 0.75);
      if (approxBytes <= 1500000) {
        return Promise.resolve({ dataBase64: dataBase64, mimeType: mimeType });
      }
      return new Promise(function (resolve) {
        var done = false;
        var finish = function (v) { if (!done) { done = true; resolve(v); } };
        try {
          var img = new Image();
          img.onload = function () {
            try {
              var MAX = 1600, w = img.naturalWidth, h = img.naturalHeight;
              if (!w || !h || (w <= MAX && h <= MAX)) {
                finish({ dataBase64: dataBase64, mimeType: mimeType });
                return;
              }
              var scale = Math.min(MAX / w, MAX / h);
              var canvas = document.createElement("canvas");
              canvas.width = Math.round(w * scale);
              canvas.height = Math.round(h * scale);
              var ctx2d = canvas.getContext("2d");
              if (!ctx2d) { finish({ dataBase64: dataBase64, mimeType: mimeType }); return; }
              ctx2d.drawImage(img, 0, 0, canvas.width, canvas.height);
              var out = canvas.toDataURL("image/jpeg", 0.85);
              var parts = out.split(",");
              finish({ dataBase64: parts[1] || dataBase64, mimeType: "image/jpeg" });
            } catch (e) {
              finish({ dataBase64: dataBase64, mimeType: mimeType });
            }
          };
          img.onerror = function () { finish({ dataBase64: dataBase64, mimeType: mimeType }); };
          img.src = "data:" + mimeType + ";base64," + dataBase64;
          setTimeout(function () { finish({ dataBase64: dataBase64, mimeType: mimeType }); }, 8000);
        } catch (e) {
          resolve({ dataBase64: dataBase64, mimeType: mimeType });
        }
      });
    }
    function dataUrl(mimeType, dataBase64) {
      return "data:" + mimeType + ";base64," + dataBase64;
    }

    /* ---------- backup snapshot ---------- */
    function buildSnapshot(db, doctor) {
      var data = [];
      db.patients.filter(function (p) { return p.doctorId === doctor.id; })
        .sort(function (a, b) { return a.id - b.id; })
        .forEach(function (p) {
          var secs = db.sections.filter(function (s) { return s.patientId === p.id; });
          var wks = db.weeks.filter(function (w) { return w.patientId === p.id; })
            .sort(function (a, b) { return a.weekNumber - b.weekNumber; });
          var med = db.media.filter(function (m) { return m.patientId === p.id; })
            .sort(function (a, b) { return a.id - b.id; });
          data.push({
            patient: {
              name: p.name, phone: p.phone || "", age: p.age != null ? p.age : null,
              gender: p.gender || "", condition: p.condition || "",
              photoDataUrl: p.photoDataUrl || null
            },
            sections: secs.map(function (s) { return { kind: s.kind, text: s.text || "" }; }),
            weeks: wks.map(function (w) {
              return {
                weekNumber: w.weekNumber, startDate: w.startDate || "",
                exercises: w.exercises || "", outcomes: w.outcomes || "", goals: w.goals || ""
              };
            }),
            media: med.map(function (m) {
              var weekNumber = null;
              if (m.weekId != null) {
                for (var i = 0; i < wks.length; i++) {
                  if (wks[i].id === m.weekId) { weekNumber = wks[i].weekNumber; }
                }
              }
              return {
                targetKind: m.targetKind, sectionKind: m.sectionKind,
                weekNumber: weekNumber, mediaType: m.mediaType,
                dataUrl: m.dataUrl, mimeType: m.mimeType
              };
            }),
            appointments: db.appointments.filter(function (a) { return a.patientId === p.id; })
              .map(function (a) { return { dateTime: a.dateTime, note: a.note || "", status: a.status }; }),
            sessions: db.treatmentSessions.filter(function (s) { return s.patientId === p.id; })
              .map(function (s) { return { date: s.date, note: s.note || "" }; }),
            payments: db.payments.filter(function (x) { return x.patientId === p.id; })
              .map(function (x) { return { amount: x.amount, date: x.date, note: x.note || "" }; })
          });
        });
      return JSON.stringify({ version: 1, doctorId: doctor.id, patients: data });
    }
    function pruneBackups(db, userId) {
      var rows = db.backups.filter(function (b) { return b.userId === userId; })
        .sort(function (a, b) { return b.id - a.id; });
      var extra = rows.slice(10).map(function (r) { return r.id; });
      if (extra.length > 0) {
        db.backups = db.backups.filter(function (b) { return extra.indexOf(b.id) === -1; });
      }
    }
    function createBackup(db, user, kind) {
      var snapshot = buildSnapshot(db, user);
      var id = nextId(db, "backup");
      db.backups.push({
        id: id, userId: user.id, kind: kind, snapshot: snapshot,
        sizeBytes: snapshot.length, createdAt: isoNow()
      });
      pruneBackups(db, user.id);
      return id;
    }

    /* ---------- actions ---------- */
    var handlers = {
      getBootstrap: function (db) {
        var adminExists = db.users.some(function (u) { return u.role === "admin"; });
        return { adminExists: adminExists };
      },

      requestSignupCode: function (db, args) {
        var role = args.role, name = (args.name || "").trim();
        var phone = (args.phone || "").trim(), email = (args.email || "").trim();
        if (role === "admin") {
          if (db.users.some(function (u) { return u.role === "admin"; })) {
            err("The Admin account is already set up.");
          }
        }
        if (role === "doctor" && email.indexOf("@") === -1) {
          err("Doctors need a valid email address to sign up.");
        }
        var existing = null;
        for (var i = 0; i < db.users.length; i++) {
          if (db.users[i].phone === phone) { existing = db.users[i]; break; }
        }
        if (existing) {
          logAttempt(db, { phone: phone, userId: existing.id, event: "signup_code", success: false, detail: "Phone number already registered" });
          err("This phone number is already registered. Please log in instead.");
        }
        if (role === "patient") {
          var added = db.patients.some(function (p) { return p.phone === phone; });
          if (!added) {
            logAttempt(db, { phone: phone, event: "signup_code", success: false, detail: "Patient not added by any doctor" });
            err("No doctor has added this phone number as a patient yet, so a patient account cannot be created.");
          }
        }
        var code = issueOtp(db, {
          phone: phone, purpose: "signup",
          pendingName: name, pendingEmail: email, pendingRole: role
        });
        logAttempt(db, { phone: phone, event: "signup_code", success: true, detail: "Code issued for " + role + " sign up" });
        return {
          testCode: code,
          message: "Your code is shown in the test box — it is valid for 2 minutes and can be used once."
        };
      },

      completeSignup: function (db, args) {
        var phone = (args.phone || "").trim();
        var otp;
        try {
          otp = verifyOtp(db, phone, "signup", String(args.code || "").trim());
        } catch (e) {
          logAttempt(db, { phone: phone, event: "signup_verify", success: false, detail: e.message || "Wrong code" });
          throw e;
        }
        var role = otp.pendingRole || "doctor";
        var user = {
          id: nextId(db, "user"), role: role, name: otp.pendingName || "",
          phone: phone, email: otp.pendingEmail || "",
          pinHash: hashSecret(String(args.pin || "").trim()),
          status: role === "doctor" ? "pending" : "active",
          duration: "lifetime", expiresAt: null,
          failedAttempts: 0, lockedUntil: null,
          qualification: "", clinic: "", photoDataUrl: null,
          language: "en", theme: "teal", backupFrequency: "weekly",
          createdAt: isoNow()
        };
        db.users.push(user);
        logAttempt(db, {
          phone: phone, userId: user.id, event: "signup_complete", success: true,
          detail: role === "doctor" ? "Doctor account created (Pending)" : role + " account created"
        });
        if (role === "doctor") {
          return { status: "pending", message: "Account created. It is Pending — the Admin must approve it before you can log in." };
        }
        return { status: "active", message: "Account created. You can log in now with your phone number and PIN." };
      },

      loginStart: function (db, args) {
        var phone = (args.phone || "").trim();
        var user = null;
        for (var i = 0; i < db.users.length; i++) {
          if (db.users[i].phone === phone) { user = db.users[i]; break; }
        }
        if (!user) {
          logAttempt(db, { phone: phone, event: "login_pin", success: false, detail: "No account with this phone number" });
          err("Phone number or PIN is incorrect.");
        }
        var locked = lockMessage(user);
        if (locked) {
          logAttempt(db, { phone: phone, userId: user.id, event: "login_pin", success: false, detail: "Account locked" });
          err(locked);
        }
        if (user.status === "pending") {
          err("Your account is still Pending. The Admin must approve it before you can log in.");
        }
        if (user.status === "blocked") {
          err("Your account has been blocked. Please contact the Admin.");
        }
        if (user.status === "rejected") {
          err("Your sign-up was not approved. Please contact the Admin.");
        }
        if (user.expiresAt && user.expiresAt < Date.now()) {
          err("Your account duration has ended. Please contact the Admin.");
        }
        if (!verifySecret(String(args.pin || "").trim(), user.pinHash)) {
          var message = registerFailure(db, user);
          logAttempt(db, { phone: phone, userId: user.id, event: "login_pin", success: false, detail: "Wrong PIN" });
          err(message);
        }
        resetFailures(user);
        var code = issueOtp(db, { phone: phone, purpose: "login" });
        logAttempt(db, { phone: phone, userId: user.id, event: "login_pin", success: true, detail: "PIN accepted, code issued" });
        return { testCode: code };
      },

      loginVerify: function (db, args) {
        var phone = (args.phone || "").trim();
        var user = null;
        for (var i = 0; i < db.users.length; i++) {
          if (db.users[i].phone === phone) { user = db.users[i]; break; }
        }
        if (!user) { err("Phone number or PIN is incorrect."); }
        var locked = lockMessage(user);
        if (locked) { err(locked); }
        try {
          verifyOtp(db, phone, "login", String(args.code || "").trim());
        } catch (e) {
          var attemptsBefore = user.failedAttempts || 0;
          var message = registerFailure(db, user);
          logAttempt(db, { phone: phone, userId: user.id, event: "login_code", success: false, detail: e.message || "Wrong code" });
          err(attemptsBefore + 1 >= 3 ? message : (e.message || "That code is not correct."));
        }
        resetFailures(user);
        var token = randomHex(32);
        db.sessions.push({ token: token, userId: user.id, createdAt: isoNow() });
        logAttempt(db, { phone: phone, userId: user.id, event: "login", success: true, detail: "Logged in" });
        return { token: token, user: publicUser(user) };
      },

      me: function (db, args) {
        return { user: publicUser(requireUser(db, args.token)) };
      },

      logout: function (db, args) {
        db.sessions = db.sessions.filter(function (s) { return s.token !== args.token; });
        return { ok: true };
      },

      unlockWithPin: function (db, args) {
        var user = requireUser(db, args.token);
        if (!verifySecret(String(args.pin || "").trim(), user.pinHash)) {
          err("That PIN is not correct.");
        }
        return { ok: true };
      },

      updateProfile: function (db, args) {
        var user = requireUser(db, args.token);
        user.name = (args.name || "").trim();
        user.email = (args.email || "").trim();
        user.qualification = (args.qualification || "").trim();
        user.clinic = (args.clinic || "").trim();
        return { user: publicUser(user) };
      },

      setMyPhoto: function (db, args) {
        var user = requireUser(db, args.token);
        if (!args.mimeType || args.mimeType.indexOf("image/") !== 0) {
          err("Profile photos can only be pictures, not videos.");
        }
        return maybeDownscaleImage(args.dataBase64, args.mimeType).then(function (r) {
          user.photoDataUrl = dataUrl(r.mimeType, r.dataBase64);
          return { photoUrl: user.photoDataUrl };
        });
      },

      updateSettings: function (db, args) {
        var user = requireUser(db, args.token);
        if (args.language !== undefined) { user.language = args.language; }
        if (args.theme !== undefined) { user.theme = args.theme; }
        if (args.backupFrequency !== undefined) { user.backupFrequency = args.backupFrequency; }
        return { user: publicUser(user) };
      },

      requestChangePinCode: function (db, args) {
        var user = requireUser(db, args.token);
        return { testCode: issueOtp(db, { phone: user.phone, purpose: "change_pin" }) };
      },

      changePin: function (db, args) {
        var user = requireUser(db, args.token);
        verifyOtp(db, user.phone, "change_pin", String(args.code || "").trim());
        user.pinHash = hashSecret(String(args.newPin || "").trim());
        db.sessions = db.sessions.filter(function (s) { return s.userId !== user.id; });
        logAttempt(db, { phone: user.phone, userId: user.id, event: "change_pin", success: true, detail: "PIN changed; sessions ended" });
        return { ok: true };
      },

      getDoctorHome: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        var patientRows = db.patients.filter(function (p) { return p.doctorId === doctor.id; })
          .sort(function (a, b) { return b.id - a.id; });
        var nowIso = new Date().toISOString().slice(0, 16);
        var nameOf = function (pid) {
          for (var i = 0; i < patientRows.length; i++) {
            if (patientRows[i].id === pid) { return patientRows[i].name; }
          }
          return "Patient";
        };
        var upcoming = db.appointments.filter(function (a) {
          return a.doctorId === doctor.id && a.status === "scheduled" && a.dateTime >= nowIso;
        }).sort(function (a, b) {
          return a.dateTime < b.dateTime ? -1 : a.dateTime > b.dateTime ? 1 : 0;
        }).slice(0, 5).map(function (a) {
          return { id: a.id, patientId: a.patientId, patientName: nameOf(a.patientId), dateTime: a.dateTime, note: a.note || "", status: a.status };
        });
        var recent = patientRows.slice(0, 5).map(function (p) {
          return { id: p.id, name: p.name, condition: p.condition || "", photoUrl: p.photoDataUrl || null };
        });
        var sessionCount = db.treatmentSessions.filter(function (s) { return s.doctorId === doctor.id; }).length;
        var paymentTotal = db.payments.filter(function (x) { return x.doctorId === doctor.id; })
          .reduce(function (sum, x) { return sum + (x.amount || 0); }, 0);
        return {
          patientCount: patientRows.length, upcomingAppointments: upcoming,
          recentPatients: recent, sessionCount: sessionCount, paymentTotal: paymentTotal
        };
      },

      listPatients: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        var patients = db.patients.filter(function (p) { return p.doctorId === doctor.id; })
          .sort(function (a, b) { return b.id - a.id; })
          .map(function (p) {
            var weekCount = db.weeks.filter(function (w) { return w.patientId === p.id; }).length;
            return {
              id: p.id, name: p.name, phone: p.phone || "",
              age: p.age != null ? p.age : null, gender: p.gender || "",
              condition: p.condition || "", photoUrl: p.photoDataUrl || null,
              weekCount: weekCount, createdAt: p.createdAt
            };
          });
        return { patients: patients };
      },

      addPatient: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        var id = nextId(db, "patient");
        db.patients.push({
          id: id, doctorId: doctor.id, name: (args.name || "").trim(),
          phone: (args.phone || "").trim(), age: args.age != null ? args.age : null,
          gender: (args.gender || "").trim(), condition: (args.condition || "").trim(),
          photoDataUrl: null, createdAt: isoNow()
        });
        ["documentation", "history", "assessment"].forEach(function (kind) {
          db.sections.push({ id: nextId(db, "section"), patientId: id, kind: kind, text: "", updatedAt: isoNow() });
        });
        return { id: id };
      },

      updatePatient: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        var patient = ownPatient(db, doctor, args.patientId);
        patient.name = (args.name || "").trim();
        patient.phone = (args.phone || "").trim();
        patient.age = args.age != null ? args.age : null;
        patient.gender = (args.gender || "").trim();
        patient.condition = (args.condition || "").trim();
        return { ok: true };
      },

      setPatientPhoto: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        var patient = ownPatient(db, doctor, args.patientId);
        if (!args.mimeType || args.mimeType.indexOf("image/") !== 0) {
          err("Patient photos can only be pictures, not videos.");
        }
        return maybeDownscaleImage(args.dataBase64, args.mimeType).then(function (r) {
          patient.photoDataUrl = dataUrl(r.mimeType, r.dataBase64);
          return { photoUrl: patient.photoDataUrl };
        });
      },

      requestDeletePatientCode: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        return { testCode: issueOtp(db, { phone: doctor.phone, purpose: "delete_patient" }) };
      },

      deletePatient: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        verifyOtp(db, doctor.phone, "delete_patient", String(args.code || "").trim());
        var pid = args.patientId;
        db.media = db.media.filter(function (m) { return m.patientId !== pid; });
        db.weeks = db.weeks.filter(function (w) { return w.patientId !== pid; });
        db.sections = db.sections.filter(function (s) { return s.patientId !== pid; });
        db.appointments = db.appointments.filter(function (a) { return a.patientId !== pid; });
        db.treatmentSessions = db.treatmentSessions.filter(function (s) { return s.patientId !== pid; });
        db.payments = db.payments.filter(function (x) { return x.patientId !== pid; });
        db.patients = db.patients.filter(function (p) { return p.id !== pid; });
        return { ok: true };
      },

      getPatientRecord: function (db, args) {
        var user = requireUser(db, args.token);
        if (user.role === "doctor") {
          var patient = ownPatient(db, user, args.patientId);
          return buildRecord(db, patient, user.name, false);
        }
        if (user.role === "patient") {
          var row = null;
          for (var i = 0; i < db.patients.length; i++) {
            if (db.patients[i].id === args.patientId) { row = db.patients[i]; break; }
          }
          if (!row || row.phone !== user.phone) {
            err("You can only open your own record.");
          }
          var doctor = userById(db, row.doctorId);
          return buildRecord(db, row, doctor ? doctor.name : "Your doctor", true);
        }
        err("The Admin does not open patient records.");
        return null;
      },

      getMyRecord: function (db, args) {
        var user = requireUser(db, args.token);
        if (user.role !== "patient") { err("Only patients have a personal record view."); }
        var rows = db.patients.filter(function (p) { return p.phone === user.phone; })
          .sort(function (a, b) { return b.id - a.id; });
        var patient = rows[0];
        if (!patient) { return { record: null }; }
        var doctor = userById(db, patient.doctorId);
        return { record: buildRecord(db, patient, doctor ? doctor.name : "Your doctor", true) };
      },

      saveSection: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        var found = null;
        for (var i = 0; i < db.sections.length; i++) {
          var s = db.sections[i];
          if (s.patientId === args.patientId && s.kind === args.kind) { found = s; break; }
        }
        if (found) {
          found.text = args.text || "";
          found.updatedAt = isoNow();
        } else {
          db.sections.push({
            id: nextId(db, "section"), patientId: args.patientId,
            kind: args.kind, text: args.text || "", updatedAt: isoNow()
          });
        }
        return { ok: true };
      },

      addWeek: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        var next = 0;
        db.weeks.forEach(function (w) {
          if (w.patientId === args.patientId && w.weekNumber > next) { next = w.weekNumber; }
        });
        next += 1;
        var id = nextId(db, "week");
        db.weeks.push({
          id: id, patientId: args.patientId, weekNumber: next,
          startDate: args.startDate || "", exercises: "", outcomes: "", goals: ""
        });
        return { id: id, weekNumber: next };
      },

      updateWeek: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        var wk = null;
        for (var i = 0; i < db.weeks.length; i++) {
          var w = db.weeks[i];
          if (w.id === args.weekId && w.patientId === args.patientId) { wk = w; break; }
        }
        if (!wk) { err("That week does not belong to this patient."); }
        wk.startDate = args.startDate || "";
        wk.exercises = args.exercises || "";
        wk.outcomes = args.outcomes || "";
        wk.goals = args.goals || "";
        return { ok: true };
      },

      deleteWeek: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        db.media = db.media.filter(function (m) { return m.weekId !== args.weekId; });
        db.weeks = db.weeks.filter(function (w) { return w.id !== args.weekId; });
        return { ok: true };
      },

      addMedia: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        if (args.mediaType === "image" && (!args.mimeType || args.mimeType.indexOf("image/") !== 0)) {
          err("That file is not a picture.");
        }
        if (args.mediaType === "video" && (!args.mimeType || args.mimeType.indexOf("video/") !== 0)) {
          err("That file is not a video.");
        }
        var siblings = db.media.filter(function (m) {
          if (m.patientId !== args.patientId || m.targetKind !== args.targetKind) { return false; }
          if (args.targetKind === "section") {
            return m.sectionKind === (args.sectionKind != null ? args.sectionKind : "documentation");
          }
          return m.weekId === (args.weekId != null ? args.weekId : -1);
        });
        var sameType = siblings.filter(function (m) { return m.mediaType === args.mediaType; });
        if (args.mediaType === "image" && sameType.length >= 5) {
          err("This section already has 5 pictures — the maximum. Delete one first.");
        }
        if (args.mediaType === "video" && sameType.length >= 3) {
          err("This section already has 3 videos — the maximum. Delete one first.");
        }
        var approxBytes = Math.floor(String(args.dataBase64 || "").length * 0.75);
        if (args.mediaType === "video" && approxBytes > 4000000) {
          err("That video is too large to store on this device. Please use a shorter or smaller video.");
        }
        var store = function (b64, mime) {
          var id = nextId(db, "media");
          db.media.push({
            id: id, patientId: args.patientId, targetKind: args.targetKind,
            sectionKind: args.targetKind === "section" ? args.sectionKind : null,
            weekId: args.targetKind === "week" ? args.weekId : null,
            mediaType: args.mediaType, mimeType: mime, dataUrl: dataUrl(mime, b64)
          });
          return { id: id, url: dataUrl(mime, b64) };
        };
        if (args.mediaType === "image") {
          return maybeDownscaleImage(args.dataBase64, args.mimeType).then(function (r) {
            return store(r.dataBase64, r.mimeType);
          });
        }
        return store(args.dataBase64, args.mimeType);
      },

      deleteMedia: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        var found = false;
        for (var i = 0; i < db.media.length; i++) {
          if (db.media[i].id === args.mediaId && db.media[i].patientId === args.patientId) {
            found = true;
            break;
          }
        }
        if (!found) { err("That file is not part of this record."); }
        db.media = db.media.filter(function (m) { return m.id !== args.mediaId; });
        return { ok: true };
      },

      listPatientExtras: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        var pid = args.patientId;
        return {
          appointments: db.appointments.filter(function (a) { return a.patientId === pid; })
            .sort(function (a, b) { return a.dateTime < b.dateTime ? 1 : a.dateTime > b.dateTime ? -1 : 0; })
            .map(function (a) { return { id: a.id, dateTime: a.dateTime, note: a.note || "", status: a.status }; }),
          sessions: db.treatmentSessions.filter(function (s) { return s.patientId === pid; })
            .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; })
            .map(function (s) { return { id: s.id, date: s.date, note: s.note || "" }; }),
          payments: db.payments.filter(function (x) { return x.patientId === pid; })
            .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; })
            .map(function (x) { return { id: x.id, amount: x.amount, date: x.date, note: x.note || "" }; })
        };
      },

      addAppointment: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        var id = nextId(db, "appointment");
        db.appointments.push({
          id: id, doctorId: doctor.id, patientId: args.patientId,
          dateTime: args.dateTime, note: (args.note || "").trim(), status: "scheduled"
        });
        return { id: id };
      },

      setAppointmentStatus: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        for (var i = 0; i < db.appointments.length; i++) {
          var a = db.appointments[i];
          if (a.id === args.appointmentId && a.doctorId === doctor.id) { a.status = args.status; }
        }
        return { ok: true };
      },

      deleteAppointment: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        db.appointments = db.appointments.filter(function (a) {
          return !(a.id === args.appointmentId && a.doctorId === doctor.id);
        });
        return { ok: true };
      },

      addSession: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        var id = nextId(db, "session");
        db.treatmentSessions.push({
          id: id, doctorId: doctor.id, patientId: args.patientId,
          date: args.date, note: (args.note || "").trim()
        });
        return { id: id };
      },

      deleteSession: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        db.treatmentSessions = db.treatmentSessions.filter(function (s) {
          return !(s.id === args.sessionId && s.doctorId === doctor.id);
        });
        return { ok: true };
      },

      addPayment: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        if (typeof args.amount !== "number" || !(args.amount > 0) || args.amount > 10000000) {
          err("Enter a valid payment amount.");
        }
        var id = nextId(db, "payment");
        db.payments.push({
          id: id, doctorId: doctor.id, patientId: args.patientId,
          amount: args.amount, date: args.date, note: (args.note || "").trim()
        });
        return { id: id };
      },

      deletePayment: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        ownPatient(db, doctor, args.patientId);
        db.payments = db.payments.filter(function (x) {
          return !(x.id === args.paymentId && x.doctorId === doctor.id);
        });
        return { ok: true };
      },

      backupNow: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        return { id: createBackup(db, doctor, "manual") };
      },

      listBackups: function (db, args) {
        var user = requireUser(db, args.token);
        var backups = db.backups.filter(function (b) { return b.userId === user.id; })
          .sort(function (a, b) { return b.id - a.id; })
          .map(function (b) {
            return { id: b.id, kind: b.kind, sizeBytes: b.sizeBytes, createdAt: b.createdAt };
          });
        return { backups: backups };
      },

      restoreBackup: function (db, args) {
        var doctor = requireDoctor(db, args.token);
        if (args.confirm !== "RESTORE") {
          err("Type RESTORE (in capitals) to confirm the restore.");
        }
        var backup = null;
        for (var i = 0; i < db.backups.length; i++) {
          if (db.backups[i].id === args.backupId && db.backups[i].userId === doctor.id) {
            backup = db.backups[i];
            break;
          }
        }
        if (!backup) { err("That backup does not exist."); }
        var parsed;
        try {
          parsed = JSON.parse(backup.snapshot);
        } catch (e) {
          err("This backup is damaged and cannot be restored.");
        }
        if (!parsed || !Array.isArray(parsed.patients)) {
          err("This backup is damaged and cannot be restored.");
        }
        var currentIds = db.patients.filter(function (p) { return p.doctorId === doctor.id; })
          .map(function (p) { return p.id; });
        var has = function (id) { return currentIds.indexOf(id) !== -1; };
        db.media = db.media.filter(function (m) { return !has(m.patientId); });
        db.weeks = db.weeks.filter(function (w) { return !has(w.patientId); });
        db.sections = db.sections.filter(function (s) { return !has(s.patientId); });
        db.appointments = db.appointments.filter(function (a) { return !has(a.patientId); });
        db.treatmentSessions = db.treatmentSessions.filter(function (s) { return !has(s.patientId); });
        db.payments = db.payments.filter(function (x) { return !has(x.patientId); });
        db.patients = db.patients.filter(function (p) { return p.doctorId !== doctor.id; });
        parsed.patients.forEach(function (entry) {
          var pid = nextId(db, "patient");
          db.patients.push({
            id: pid, doctorId: doctor.id, name: entry.patient.name,
            phone: entry.patient.phone || "", age: entry.patient.age != null ? entry.patient.age : null,
            gender: entry.patient.gender || "", condition: entry.patient.condition || "",
            photoDataUrl: entry.patient.photoDataUrl || null, createdAt: isoNow()
          });
          (entry.sections || []).forEach(function (s) {
            if (s.kind === "documentation" || s.kind === "history" || s.kind === "assessment") {
              db.sections.push({ id: nextId(db, "section"), patientId: pid, kind: s.kind, text: s.text || "", updatedAt: isoNow() });
            }
          });
          var weekIdByNumber = {};
          (entry.weeks || []).forEach(function (w) {
            var wid = nextId(db, "week");
            weekIdByNumber[w.weekNumber] = wid;
            db.weeks.push({
              id: wid, patientId: pid, weekNumber: w.weekNumber, startDate: w.startDate || "",
              exercises: w.exercises || "", outcomes: w.outcomes || "", goals: w.goals || ""
            });
          });
          (entry.media || []).forEach(function (m) {
            db.media.push({
              id: nextId(db, "media"), patientId: pid,
              targetKind: m.targetKind === "week" ? "week" : "section",
              sectionKind: m.targetKind === "section" &&
                (m.sectionKind === "documentation" || m.sectionKind === "history" || m.sectionKind === "assessment")
                ? m.sectionKind : null,
              weekId: m.targetKind === "week" && m.weekNumber != null
                ? (weekIdByNumber[m.weekNumber] != null ? weekIdByNumber[m.weekNumber] : null) : null,
              mediaType: m.mediaType === "video" ? "video" : "image",
              mimeType: m.mimeType || "image/jpeg", dataUrl: m.dataUrl || null
            });
          });
          (entry.appointments || []).forEach(function (a) {
            db.appointments.push({
              id: nextId(db, "appointment"), doctorId: doctor.id, patientId: pid,
              dateTime: a.dateTime, note: a.note || "",
              status: a.status === "done" || a.status === "cancelled" ? a.status : "scheduled"
            });
          });
          (entry.sessions || []).forEach(function (s) {
            db.treatmentSessions.push({
              id: nextId(db, "session"), doctorId: doctor.id, patientId: pid,
              date: s.date, note: s.note || ""
            });
          });
          (entry.payments || []).forEach(function (p) {
            db.payments.push({
              id: nextId(db, "payment"), doctorId: doctor.id, patientId: pid,
              amount: p.amount, date: p.date, note: p.note || ""
            });
          });
        });
        return { ok: true };
      },

      deleteBackup: function (db, args) {
        var user = requireUser(db, args.token);
        db.backups = db.backups.filter(function (b) {
          return !(b.id === args.backupId && b.userId === user.id);
        });
        return { ok: true };
      },

      runAutoBackups: function (db) {
        var intervalMs = {
          daily: 24 * 3600 * 1000,
          weekly: 7 * 24 * 3600 * 1000,
          monthly: 30 * 24 * 3600 * 1000
        };
        var created = 0;
        db.users.filter(function (u) { return u.role === "doctor" && u.status === "active"; })
          .forEach(function (doctor) {
            var last = db.backups.filter(function (b) { return b.userId === doctor.id; })
              .sort(function (a, b) { return b.id - a.id; })[0];
            var interval = intervalMs[doctor.backupFrequency] || 7 * 24 * 3600 * 1000;
            var due = !last || Date.now() - new Date(last.createdAt).getTime() >= interval;
            if (due) {
              createBackup(db, doctor, "auto");
              created += 1;
            }
          });
        return { created: created };
      },

      adminListUsers: function (db, args) {
        requireAdmin(db, args.token);
        var users = db.users.slice().sort(function (a, b) { return b.id - a.id; })
          .map(publicUser);
        return { users: users };
      },

      adminSetUserStatus: function (db, args) {
        var admin = requireAdmin(db, args.token);
        if (args.userId === admin.id) {
          err("The Admin cannot change their own account status.");
        }
        var status = args.action === "approve" || args.action === "unblock" ? "active"
          : args.action === "reject" ? "rejected" : "blocked";
        var target = userById(db, args.userId);
        if (target) { target.status = status; }
        if (status === "blocked" || status === "rejected") {
          db.sessions = db.sessions.filter(function (s) { return s.userId !== args.userId; });
        }
        logAttempt(db, {
          phone: admin.phone, userId: args.userId, event: "admin_" + args.action,
          success: true, detail: "By Admin " + admin.name
        });
        return { ok: true };
      },

      adminSetDuration: function (db, args) {
        requireAdmin(db, args.token);
        var target = userById(db, args.userId);
        if (!target) { err("That account does not exist."); }
        if (args.months === null || args.months === undefined) {
          target.duration = "lifetime";
          target.expiresAt = null;
        } else {
          var expires = new Date();
          expires.setMonth(expires.getMonth() + args.months);
          target.duration = args.months + " months";
          target.expiresAt = expires.getTime();
        }
        return { ok: true };
      },

      adminLoginLogs: function (db, args) {
        requireAdmin(db, args.token);
        var limit = args.limit != null ? Math.min(args.limit, 200) : 100;
        var logs = db.loginLogs.slice().sort(function (a, b) { return b.id - a.id; })
          .slice(0, limit)
          .map(function (l) {
            return {
              id: l.id, phone: l.phone, event: l.event,
              success: l.success, detail: l.detail || "", createdAt: l.createdAt
            };
          });
        return { logs: logs };
      }
    };

    function handleAction(action, args) {
      var db = loadDb();
      var fn = handlers[action];
      if (!fn) {
        return Promise.reject(new Error("Unknown action: " + action));
      }
      var result;
      try {
        result = fn(db, args || {});
      } catch (e) {
        // Persist failed-attempt counters, OTP cancellations and log rows
        // even when the action itself fails (the server does the same).
        try { saveDb(db); } catch (e2) { /* keep the original error */ }
        return Promise.reject(e);
      }
      return Promise.resolve(result).then(function (data) {
        saveDb(db);
        return data;
      }, function (e) {
        try { saveDb(db); } catch (e2) { /* keep the original error */ }
        throw e;
      });
    }

    return { handleAction: handleAction };
  }

    /* ---------- install the fetch override (browser only) ---------- */
    function installFetchOverride(handleAction) {
      if (typeof window === "undefined" || typeof window.fetch !== "function") { return; }
      var origFetch = window.fetch.bind(window);
      window.fetch = function (input, init) {
        var url = typeof input === "string" ? input : (input && input.url) || "";
        var path = "";
        try {
          path = new URL(url, window.location.href).pathname;
        } catch (e) { path = url; }
        if (path.slice(-8) !== "/actions") {
          return origFetch(input, init);
        }
        var body = {};
        try {
          body = JSON.parse((init && init.body) || "{}");
        } catch (e) { body = {}; }
        return handleAction(body.action, body.args || {}).then(function (data) {
          return new Response(JSON.stringify({ data: data }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }).catch(function (err2) {
          var msg = err2 && err2.message ? String(err2.message) : "Something went wrong. Please try again.";
          return new Response(JSON.stringify({ error: msg }), {
            status: 400,
            headers: { "content-type": "application/json" }
          });
        });
      };
    }

  if (typeof window !== "undefined" && window.localStorage) {
    installFetchOverride(createBackend(window.localStorage).handleAction);
  }

  /* Node smoke-test hook (the file is a classic script in the APK; in Node
     `window` is undefined so nothing is installed and the backend is
     exported instead). */
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { createLocalBackend: createBackend };
  }
})();
