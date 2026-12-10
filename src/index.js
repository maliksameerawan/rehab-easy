/**
 * Rehab Easy — Cloudflare Worker + D1 backend (free tier, no card).
 *
 * One Worker, one D1 database ("rehab-easy"), one API surface that mirrors
 * the live existing app's published actions 1:1 (same action names, same
 * request fields, same specific error messages), so the future Cloudflare
 * frontend can reuse the same calls.
 *
 * Routes: POST /api/<action>   (JSON body, token in body.token or
 *         Authorization: Bearer <token>)
 *         GET  /api/health     (no auth: { ok, emailOtpEnabled })
 *         GET  /               (no auth: small status page)
 *
 * Rules kept from the live app — do not weaken them:
 *  - 3 roles: admin / doctor / patient. Doctor signup starts Pending;
 *    only the Admin approves. Admin account is created only when none
 *    exists yet (getbootstrap).
 *  - Login: phone + PIN, then a 6-digit OTP by email (Brevo). 3 wrong
 *    tries (PIN or OTP) = 15-minute lock. OTP valid 2 minutes, single-use.
 *  - Patient signup: name AND phone must BOTH match a patient row a doctor
 *    already added, or: "Please ask your doctor to add you first."
 *  - Patient record order: Documentation, History, Assessment Plan,
 *    then Treatment Weeks 1..3+. No count or file-size limits are
 *    enforced on media (removed 2026-12-07); sizeBytes/sha256/file_name
 *    are still recorded as metadata.
 *  - Appointments and payments are REMOVED entirely (2026-12-07):
 *    no tables, no actions, no snapshot data. Treatment sessions stay.
 *  - Sessions are 1-hour sliding tokens (hash stored only). After a
 *    session expires, re-entry is PIN-only via unlockwithpin, allowed
 *    while the old token expired less than 24 hours ago (no OTP).
 *  - Per-doctor isolation is enforced in code on EVERY query (D1 does not
 *    enforce foreign keys by default). A doctor only ever sees own patients.
 *  - Patient view: own record only, current/upcoming weeks only, doctor's
 *    name only (no photo, qualification or contact).
 *  - Backups: last 10 per doctor, restore needs confirm "RESTORE" and a
 *    SHA-256 hash check. Auto-backup daily 03:19 PKT via Cron Trigger.
 *  - PINs are stored ONLY as PBKDF2-SHA256 hashes (100k iterations, per-user
 *    salt); legacy SHA-256 PIN hashes still verify and are re-hashed to
 *    PBKDF2 on the next successful PIN login. OTP codes are stored ONLY as
 *    SHA-256 hashes and are never returned. Sessions are 1-hour sliding
 *    tokens (hash stored only) with a 30-day absolute cap from login.
 *  - SECURITY (audit 2026-12-10): an OTP code is NEVER returned in an API
 *    response in production. The on-screen Test Only box appears ONLY when
 *    env.ALLOW_TEST_CODE === "1" (local dev). If email delivery fails in
 *    production the user is told the code was sent to their email and to
 *    contact the Admin — there is NO fallback that reveals the code, so a
 *    Brevo outage means users cannot log in until email works or the Admin
 *    issues a code another way (Zack to decide, see report).
 *
 * D1 free-tier facts this code is built around (verified Dec 2026):
 *  - 500 MB per database, 5 GB per account, 10 databases; max row 2 MB;
 *    5M rows read / 100k rows written per day, account-wide, reset 00:00
 *    UTC, queries FAIL past the cap. Max 50 queries per Worker invocation.
 *  - No interactive transactions: multi-row writes use db.batch().
 *  - Workers Free: 100,000 requests/day, 10 ms CPU per request.
 * Media bytes NEVER go in D1 (a video alone can exceed the 2 MB row cap).
 * Phase 1: media rows store metadata + the existing blob-storage URL.
 * Phase 2 (optional): S3-compatible file store, see requestMediaUpload.
 */

// ------------------------------------------------------------------ config
const OTP_TTL_MS = 2 * 60 * 1000;          // 6-digit OTP valid 2 minutes
const LOCK_MS = 15 * 60 * 1000;            // 3 wrong tries = 15-minute lock
const MAX_TRIES = 3;
const SESSION_TTL_MS = 60 * 60 * 1000;           // 1 hour sliding from last activity
const SESSION_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1000; // absolute cap: 30 days from login
const PBKDF2_ITERATIONS = 100000;               // slow KDF for PINs (audit H1)
const OTP_RATE_PER_PHONE = 5;                   // max 5 OTP sends / hour / phone (H2)
const OTP_RATE_PER_IP = 20;                     // max 20 OTP sends / hour / IP (H2)
const RATE_WINDOW_MS = 60 * 60 * 1000;
const LOG_RETENTION_MS = 90 * 24 * 60 * 60 * 1000; // login_logs pruned after ~90 days (L4)
const LIVE_ORIGIN = "https://rehab-easy.rehabeasyapp.workers.dev"; // locked CORS origin (H4)
const GENERIC_PREAUTH = "We could not log you in with those details. Please check the phone number and PIN, or contact the Admin."; // M6: one message for all pre-auth failures
const UNLOCK_WINDOW_MS = 24 * 60 * 60 * 1000;    // unlockwithpin: old token must have expired < 24h ago
const MAX_BACKUPS = 10;
const CHUNK_CHARS = 1_000_000;             // backup chunk size (< 2 MB row cap)
const ADMIN_PHONE = "+923394126983";       // owner contact (display only)
const BREVO_FROM = { name: "Rehab Easy", email: "rehabeasyapp@gmail.com" };
const BREVO_FOOTER = "Rehab Easy — Block H 1, Johar Town, Lahore, Pakistan 54782";

// ------------------------------------------------------------- small utils
const enc = new TextEncoder();
const now = () => Date.now();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function sha256(text) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}
function randomHex(bytes = 32) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return hex(a);
}
function randomCode() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(100000 + (a[0] % 900000)); // 6 digits, never leading zero
}
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};
function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...SECURITY_HEADERS, ...extraHeaders },
  });
}
const ok = (data = {}) => json({ ok: true, ...data });
const fail = (error, status = 400, extra = {}) => json({ ok: false, error, ...extra }, status);

/** Phone normalisation — same rule as the live app: spaces/dashes ignored,
 *  0300… and +92 300… are the same account, no duplicates. */
function normalizePhone(raw) {
  if (!raw) return "";
  let p = String(raw).trim().replace(/[\s\-()]/g, "");
  if (p.startsWith("+")) return p;
  if (p.startsWith("00")) p = "+" + p.slice(2);
  else if (p.startsWith("0")) p = "+92" + p.slice(1); // Pakistan default
  else if (/^3\d{9}$/.test(p)) p = "+92" + p;          // bare 3xx-xxxxxxx
  else if (!p.startsWith("+")) p = "+" + p;
  return p;
}
const sameName = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

/** M5: only https: / blob: URLs may be stored or rendered as media. Photos
 *  may additionally be data:image/* URLs (the client compresses a picked
 *  picture to a JPEG data URL before upload). Anything else — javascript:,
 *  data:text/html, http:, … — is refused. */
function isSafeUrl(url, { allowDataImage = false } = {}) {
  if (typeof url !== "string" || !url) return false;
  try {
    const u = new URL(url);
    if (u.protocol === "https:" || u.protocol === "blob:") return true;
    if (allowDataImage && u.protocol === "data:" && /^data:image\/[a-z0-9.+-]+;base64,/i.test(url)) return true;
    return false;
  } catch { return false; }
}

/** H2: D1-backed fixed-window counter. Returns true when the action may
 *  proceed (and counts it), false when the cap is hit. Fails OPEN on any
 *  DB error (e.g. rate_limits table not migrated yet) so a missing table
 *  can never lock every user out. */
async function checkRateLimit(db, key, limit) {
  try {
    const row = await q(db, "SELECT count, window_start FROM rate_limits WHERE key = ?", key).first();
    const t = now();
    if (!row || t - row.window_start >= RATE_WINDOW_MS) {
      await q(db, "INSERT OR REPLACE INTO rate_limits (key, count, window_start) VALUES (?, 1, ?)", key, t).run();
      return true;
    }
    if (row.count >= limit) return false;
    await q(db, "UPDATE rate_limits SET count = count + 1 WHERE key = ?", key).run();
    return true;
  } catch { return true; }
}
function rateLimitError() {
  const e = new Error("Too many codes sent. Please wait a while and try again.");
  e.status = 429;
  return e;
}

// ------------------------------------------------------------ D1 helpers
const q = (db, sql, ...params) => db.prepare(sql).bind(...params);
async function getUserByPhone(db, phone) {
  return q(db, "SELECT * FROM users WHERE phone = ?", phone).first();
}
async function getUserById(db, id) {
  return q(db, "SELECT * FROM users WHERE id = ?", id).first();
}
function publicUser(u) {
  if (!u) return null;
  const { pin_hash, pin_salt, ...rest } = u; // PIN hash NEVER leaves the server
  return rest;
}
async function logEvent(db, userId, actorName, event, detail = "") {
  try {
    await q(db, "INSERT INTO login_logs (user_id, actor_name, event, detail, created_at) VALUES (?, ?, ?, ?, ?)",
      userId, actorName || "", event, detail || "", now()).run();
  } catch { /* logging must never break the request */ }
}
function durationEndsAt(key) {
  if (key === "lifetime") return null;
  const days = { "7days": 7, "1month": 30, "6months": 180 }[key] ?? 30;
  return now() + days * 24 * 60 * 60 * 1000;
}
function accountUsable(user) {
  if (!user) return { ok: false, error: "Phone number doesn't match — no account is registered with this number." };
  if (user.status === "pending") return { ok: false, error: "Your account is waiting for Admin approval. Please contact the Admin." };
  if (user.status === "rejected") return { ok: false, error: "Your account was not approved. Please contact the Admin." };
  if (user.status === "blocked") return { ok: false, error: "Your account is blocked. Please contact the Admin." };
  if (user.locked_until && user.locked_until > now())
    return { ok: false, error: "Your account is locked for 15 minutes after too many wrong tries. Please contact the Admin." };
  if (user.duration_ends_at && user.duration_ends_at <= now())
    return { ok: false, error: "Your account duration has ended. Please contact the Admin." };
  return { ok: true };
}
async function lockAccount(db, user, reason, force = false) {
  // force=true: lock NOW regardless of the PIN-tries counter. Used by the
  // OTP path (verifyOtp): wrong OTPs never touch failed_attempts, so the
  // counter alone would never reach MAX_TRIES and the "lock" would be a
  // lie in the API response only (QA 5A T22, 2026-12-07).
  const tries = (user.failed_attempts || 0) + 1;
  if (force || tries >= MAX_TRIES) {
    await q(db, "UPDATE users SET failed_attempts = 0, locked_until = ?, updated_at = ? WHERE id = ?",
      now() + LOCK_MS, now(), user.id).run();
    await logEvent(db, user.id, user.name, "account_locked", reason);
    return true; // now locked
  }
  await q(db, "UPDATE users SET failed_attempts = ?, updated_at = ? WHERE id = ?",
    tries, now(), user.id).run();
  return false;
}
async function clearTries(db, userId) {
  await q(db, "UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?",
    now(), userId).run();
}

// ------------------------------------------------------------------- auth
async function authUser(db, req, body) {
  const header = req.headers.get("Authorization") || "";
  const token = body?.token || (header.startsWith("Bearer ") ? header.slice(7) : "");
  if (!token || token.length < 10) return null;
  const tokenHash = await sha256(token);
  const session = await q(db, "SELECT * FROM sessions WHERE token_hash = ?", tokenHash).first();
  if (!session || session.expires_at <= now()) return null;
  // M2 absolute cap: a session never lives past 30 days from login, even
  // though the 1-hour window slides on every use.
  if (session.created_at && session.created_at + SESSION_ABSOLUTE_MS <= now()) {
    await q(db, "DELETE FROM sessions WHERE id = ?", session.id).run();
    return null;
  }
  const user = await getUserById(db, session.user_id);
  if (!user) return null;
  const usable = accountUsable(user);
  if (!usable.ok) return null;
  // Sliding session: extend on use (one cheap write per authed request).
  await q(db, "UPDATE sessions SET expires_at = ?, last_used_at = ? WHERE id = ?",
    now() + SESSION_TTL_MS, now(), session.id).run();
  return user;
}
async function requireAuth(db, req, body) {
  const user = await authUser(db, req, body);
  if (!user) return { error: fail("Your session has ended. Please log in again.", 401) };
  return { user };
}
function requireRole(user, roles) {
  if (!roles.includes(user.role))
    return fail("You do not have permission to do this.", 403);
  return null;
}
async function endAllSessions(db, userId, keepTokenHash = null) {
  if (keepTokenHash) {
    await q(db, "DELETE FROM sessions WHERE user_id = ? AND token_hash != ?", userId, keepTokenHash).run();
  } else {
    await q(db, "DELETE FROM sessions WHERE user_id = ?", userId).run();
  }
}

// -------------------------------------------------------------- Brevo OTP
async function sendOtpEmail(env, toEmail, code, purpose) {
  const key = env.BREVO_API_KEY;
  if (!key) return { emailed: false, note: "Email is not set up yet. Your code was sent to your email address — if it does not arrive, please contact the Admin." };
  const subject = "Your Rehab Easy code";
  const text =
    `Your Rehab Easy code is ${code}.\n\n` +
    `It is valid for 2 minutes and can be used only once.\n` +
    `If you did not ask for this code, please ignore this email.\n\n` +
    `${BREVO_FOOTER}`;
  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-key": key },
      body: JSON.stringify({
        sender: BREVO_FROM,
        to: [{ email: toEmail }],
        subject,
        textContent: text,
      }),
    });
    if (!res.ok) return { emailed: false, note: "The email could not be sent. Your code was sent to your email address — if it does not arrive, please contact the Admin." };
    return { emailed: true, note: `Your code was sent to ${toEmail}.` };
  } catch {
    return { emailed: false, note: "The email could not be sent. Your code was sent to your email address — if it does not arrive, please contact the Admin." };
  }
}

// C1: the OTP code is returned to the caller ONLY when the dev-only flag
// ALLOW_TEST_CODE === "1". In production the code travels by email only.
function testCodeFor(env, issued) {
  return env.ALLOW_TEST_CODE === "1" && !issued.emailed ? { testCode: issued.code } : {};
}

/** Issue a 6-digit OTP: store only its hash, email it when possible.
 *  Rate-limited (H2): max 5 sends/hour per phone — throws a 429 error
 *  when the cap is hit. The code itself is never exposed by this function
 *  to any API response except via testCodeFor() (dev flag only, C1).
 *  The caller decides the exact response shape; this returns the facts. */
async function issueOtp(env, db, phone, purpose, email, extra = {}) {
  if (!(await checkRateLimit(db, `otp:phone:${phone}`, OTP_RATE_PER_PHONE))) throw rateLimitError();
  const code = randomCode();
  const codeHash = await sha256(code);
  await q(db, "UPDATE otps SET used = 1 WHERE phone = ? AND purpose = ? AND used = 0",
    phone, purpose).run(); // invalidate older unused codes for this purpose
  await q(db, "INSERT INTO otps (phone, purpose, code_hash, name, email, role, attempts, expires_at, used, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 0, ?)",
    phone, purpose, codeHash, extra.name || "", email || "", extra.role || "", now() + OTP_TTL_MS, now()).run();
  const sent = email ? await sendOtpEmail(env, email, code, purpose) : { emailed: false, note: "" };
  return { code, emailed: sent.emailed, note: sent.note };
}

/** Verify an OTP. Returns { ok } or { ok:false, error, locked }. */
async function verifyOtp(db, phone, purpose, code) {
  const row = await q(db,
    "SELECT * FROM otps WHERE phone = ? AND purpose = ? AND used = 0 ORDER BY created_at DESC LIMIT 1",
    phone, purpose).first();
  if (!row) return { ok: false, error: "This code has expired. Please request a new code." };
  if (row.expires_at <= now()) {
    await q(db, "UPDATE otps SET used = 1 WHERE id = ?", row.id).run();
    return { ok: false, error: "This code has expired. Please request a new code." };
  }
  if ((await sha256(String(code))) !== row.code_hash) {
    const attempts = (row.attempts || 0) + 1;
    await q(db, "UPDATE otps SET attempts = ? WHERE id = ?", attempts, row.id).run();
    const user = await getUserByPhone(db, phone);
    if (attempts >= MAX_TRIES) {
      // Kill the code after 3 wrong guesses so it cannot be guessed
      // further (matters for signup codes, which have no account to lock).
      await q(db, "UPDATE otps SET used = 1 WHERE id = ?", row.id).run();
      if (user) {
        // Force-lock: the OTP path must lock the ACCOUNT, not just count
        // on the OTP row — wrong OTPs never increment failed_attempts,
        // so a plain lockAccount() call here would compute tries=1 and
        // silently not lock (QA 5A T22).
        await lockAccount(db, user, `wrong ${purpose} code`, true);
        return { ok: false, error: "Too many wrong codes. Your account is locked for 15 minutes. Please contact the Admin.", locked: true };
      }
    }
    const left = MAX_TRIES - attempts;
    return { ok: false, error: `The code is incorrect. ${left} ${left === 1 ? "try" : "tries"} left.` };
  }
  await q(db, "UPDATE otps SET used = 1 WHERE id = ?", row.id).run();
  return { ok: true, row };
}

// H1: PBKDF2-SHA256, 100k iterations. Stored pin_hash for a new/changed PIN
// is "pbkdf2$100000$<hex>"; legacy rows keep the old plain SHA-256 hex and
// verify through the legacy path, then get re-hashed on next successful login.
async function pbkdf2Hex(pin, saltHex) {
  const saltBytes = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    key, 256);
  return hex(bits);
}
async function hashPin(pin, salt) {
  return `pbkdf2$${PBKDF2_ITERATIONS}$${await pbkdf2Hex(pin, salt)}`;
}
function isLegacyPin(user) {
  return typeof user.pin_hash === "string" && !user.pin_hash.startsWith("pbkdf2$");
}
async function checkPin(user, pin) {
  if (isLegacyPin(user)) return (await sha256(`${user.pin_salt}:${pin}`)) === user.pin_hash;
  const parts = String(user.pin_hash).split("$");
  if (parts.length !== 3 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]) || PBKDF2_ITERATIONS;
  const saltBytes = new Uint8Array(user.pin_salt.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" }, key, 256);
  return hex(bits) === parts[2];
}
// Re-hash a legacy PIN to PBKDF2 after a successful PIN check — the user
// keeps logging in with the same PIN, old hashes disappear over time.
async function rehashPinIfLegacy(db, user, pin) {
  if (!isLegacyPin(user)) return;
  const pinHash = await hashPin(pin, user.pin_salt);
  await q(db, "UPDATE users SET pin_hash = ?, updated_at = ? WHERE id = ?", pinHash, now(), user.id).run();
}

// ============================================================ AUTH ACTIONS
const authActions = {
  async getbootstrap(env, db) {
    const row = await q(db, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").first();
    return ok({ adminExists: (row?.n || 0) > 0 });
  },

  async getemailotpstatus(env) {
    return ok({ emailOtpEnabled: !!env.BREVO_API_KEY });
  },

  async requestsignupcode(env, db, req, b) {
    const role = b.role;
    if (!["admin", "doctor", "patient"].includes(role)) return fail("Please choose Doctor or Patient.");
    const name = String(b.name || "").trim();
    const phone = normalizePhone(b.phone);
    const email = String(b.email || "").trim().toLowerCase();
    if (name.length < 2) return fail("Please enter your full name.");
    if (phone.length < 7) return fail("Please enter a valid phone number.");
    const existing = await getUserByPhone(db, phone);
    if (existing) return fail("An account already exists with this phone number. Please log in instead.");
    if (role === "admin") {
      const admins = await q(db, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").first();
      if ((admins?.n || 0) > 0) return fail("An Admin account already exists. Please log in instead.");
    }
    if (role === "patient") {
      // Patient joins ONLY if a doctor already added them — name AND phone
      // must BOTH match the doctor's patient row.
      const match = await q(db, "SELECT * FROM patients WHERE phone = ?", phone).first();
      if (!match || !sameName(match.name, name)) {
        return fail("Please ask your doctor to add you first.", 400, {
          errorCode: "patient_not_added",
          hint: "Ask your doctor to add you first.",
        });
      }
    }
    await q(db, "DELETE FROM signup_requests WHERE phone = ?", phone).run();
    await q(db, "INSERT INTO signup_requests (phone, name, email, role, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
      phone, name, email, role, now(), now() + 10 * 60 * 1000).run();
    const issued = await issueOtp(env, db, phone, "signup", email || null, { name, email, role });
    await logEvent(db, null, name, "signup_code_requested", `role=${role}`);
    return ok({
      emailed: issued.emailed,
      note: issued.emailed ? issued.note : "Your code was sent to your email. If it does not arrive, please contact the Admin.",
      ...testCodeFor(env, issued),
    });
  },

  async completesignup(env, db, req, b) {
    const phone = normalizePhone(b.phone);
    const pin = String(b.pin || "");
    if (pin.length < 4 || pin.length > 8) return fail("PIN must be 4 to 8 digits.");
    if (!/^\d+$/.test(pin)) return fail("PIN must contain digits only.");
    const verified = await verifyOtp(db, phone, "signup", String(b.code || ""));
    if (!verified.ok) return fail(verified.error, 400, verified.locked ? { locked: true } : {});
    const signupReq = await q(db, "SELECT * FROM signup_requests WHERE phone = ? ORDER BY created_at DESC LIMIT 1", phone).first();
    if (!signupReq) return fail("Your sign-up details have expired. Please start again.");
    const existing = await getUserByPhone(db, phone);
    if (existing) return fail("An account already exists with this phone number. Please log in instead.");
    const salt = randomHex(16);
    const pinHash = await hashPin(pin, salt);
    let status = "pending";
    let durationKey = "lifetime";
    let durationEndsAt = null;
    let patientId = null;
    if (signupReq.role === "admin") {
      const admins = await q(db, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").first();
      if ((admins?.n || 0) > 0) return fail("An Admin account already exists. Please log in instead.");
      status = "active"; // first Admin is active immediately, Lifetime
    }
    if (signupReq.role === "patient") {
      const match = await q(db, "SELECT * FROM patients WHERE phone = ?", phone).first();
      if (!match || !sameName(match.name, signupReq.name)) {
        return fail("Please ask your doctor to add you first.", 400, { errorCode: "patient_not_added" });
      }
      status = "active";
      patientId = match.id;
    }
    const res = await q(db,
      `INSERT INTO users (role, name, phone, email, pin_hash, pin_salt, status, duration_key, duration_ends_at,
        language, mode, backup_frequency, patient_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'en', 'dark', 'daily', ?, ?, ?)`,
      signupReq.role, signupReq.name, phone, signupReq.email, pinHash, salt, status, durationKey, durationEndsAt,
      patientId, now(), now()).run();
    const userId = res.meta.last_row_id;
    await q(db, "DELETE FROM signup_requests WHERE phone = ?", phone).run();
    await logEvent(db, userId, signupReq.name, "signup_completed", `role=${signupReq.role} status=${status}`);
    return ok({
      userId,
      status,
      message: status === "pending"
        ? "Your account is created and waiting for Admin approval."
        : "Your account is ready. You can log in now.",
    });
  },

  async loginstart(env, db, req, b) {
    const phone = normalizePhone(b.phone);
    const pin = String(b.pin || "");
    const user = await getUserByPhone(db, phone);
    const usable = accountUsable(user);
    if (!usable.ok) {
      // M6: one generic message for every pre-auth failure — the specific
      // reason stays in the server-side log only, never in the response.
      if (user) await logEvent(db, user.id, user.name, "login_blocked", usable.error);
      return fail(GENERIC_PREAUTH, 400);
    }
    if (!(await checkPin(user, pin))) {
      const locked = await lockAccount(db, user, "wrong PIN");
      await logEvent(db, user.id, user.name, "login_wrong_pin", locked ? "locked" : "");
      if (locked) return fail("Too many wrong PINs. Your account is locked for 15 minutes. Please contact the Admin.", 400, { locked: true });
      const left = MAX_TRIES - (user.failed_attempts || 0) - 1;
      return fail(`PIN incorrect. ${Math.max(left, 0)} ${left === 1 ? "try" : "tries"} left before a 15-minute lock.`, 400);
    }
    await clearTries(db, user.id);
    await rehashPinIfLegacy(db, user, pin);
    const issued = await issueOtp(env, db, phone, "login", user.email || null);
    await logEvent(db, user.id, user.name, "login_code_issued", issued.emailed ? "emailed" : "test_box");
    return ok({
      emailed: issued.emailed,
      note: issued.emailed ? issued.note : "Your code was sent to your email. If it does not arrive, please contact the Admin.",
      ...testCodeFor(env, issued),
    });
  },

  async loginverify(env, db, req, b) {
    const phone = normalizePhone(b.phone);
    const user = await getUserByPhone(db, phone);
    // M6: one generic message for every pre-auth failure (no account,
    // pending/blocked/rejected/locked/expired all look the same).
    if (!user) return fail(GENERIC_PREAUTH, 400);
    const usable = accountUsable(user);
    if (!usable.ok) return fail(GENERIC_PREAUTH, 400);
    const verified = await verifyOtp(db, phone, "login", String(b.code || ""));
    if (!verified.ok) {
      await logEvent(db, user.id, user.name, "login_wrong_code", verified.error);
      return fail(verified.error, 400, verified.locked ? { locked: true } : {});
    }
    await clearTries(db, user.id);
    const token = randomHex(32);
    const tokenHash = await sha256(token);
    await q(db, "INSERT INTO sessions (user_id, token_hash, expires_at, created_at, last_used_at) VALUES (?, ?, ?, ?, ?)",
      user.id, tokenHash, now() + SESSION_TTL_MS, now(), now()).run();
    await logEvent(db, user.id, user.name, "login_success", `role=${user.role}`);
    return ok({ token, user: publicUser(user) });
  },

  async logout(env, db, req, b) {
    const { user } = await requireAuth(db, req, b);
    if (!user) return fail("Your session has ended. Please log in again.", 401);
    const header = req.headers.get("Authorization") || "";
    const token = b?.token || (header.startsWith("Bearer ") ? header.slice(7) : "");
    if (token) await q(db, "DELETE FROM sessions WHERE token_hash = ?", await sha256(token)).run();
    await logEvent(db, user.id, user.name, "logout", "");
    return ok({});
  },

  // PIN-only re-entry after a session expired (no OTP involved).
  // { phone, pin, oldToken }: the old token's hash must exist and have
  // expired less than 24 hours ago. On success returns a fresh 1-hour
  // session. Wrong PIN counts toward the same 3-strike 15-minute lock
  // as login; pending/blocked/rejected/locked/expired accounts get the
  // same specific errors as login.
  async unlockwithpin(env, db, req, b) {
    const oldToken = String(b.oldToken || "");
    if (!oldToken || oldToken.length < 10)
      return fail("Your session has ended. Please log in again.", 401);
    const session = await q(db, "SELECT * FROM sessions WHERE token_hash = ?",
      await sha256(oldToken)).first();
    if (!session || session.expires_at <= now() - UNLOCK_WINDOW_MS)
      return fail("Your session has ended. Please log in again.", 401);
    const user = await getUserById(db, session.user_id);
    const usable = accountUsable(user);
    if (!usable.ok) {
      if (user) await logEvent(db, user.id, user.name, "unlock_blocked", usable.error);
      return fail(usable.error, 400);
    }
    if (!(await checkPin(user, String(b.pin || "")))) {
      const locked = await lockAccount(db, user, "wrong unlock PIN");
      await logEvent(db, user.id, user.name, "unlock_wrong_pin", locked ? "locked" : "");
      if (locked) return fail("Too many wrong PINs. Your account is locked for 15 minutes. Please contact the Admin.", 400, { locked: true });
      const left = MAX_TRIES - (user.failed_attempts || 0) - 1;
      return fail(`PIN incorrect. ${Math.max(left, 0)} ${left === 1 ? "try" : "tries"} left before a 15-minute lock.`, 400);
    }
    await clearTries(db, user.id);
    await rehashPinIfLegacy(db, user, String(b.pin || ""));
    await q(db, "DELETE FROM sessions WHERE id = ?", session.id).run();
    const token = randomHex(32);
    const tokenHash = await sha256(token);
    await q(db, "INSERT INTO sessions (user_id, token_hash, expires_at, created_at, last_used_at) VALUES (?, ?, ?, ?, ?)",
      user.id, tokenHash, now() + SESSION_TTL_MS, now(), now()).run();
    await logEvent(db, user.id, user.name, "unlock_success", "pin re-entry");
    return ok({ token, user: publicUser(user) });
  },

  async requestpasswordresetcode(env, db, req, b) {
    const phone = normalizePhone(b.phone);
    const user = await getUserByPhone(db, phone);
    // M6: one generic message for every pre-auth failure.
    if (!user) return fail(GENERIC_PREAUTH, 400);
    if (user.status !== "active") return fail(GENERIC_PREAUTH, 400);
    const usable = accountUsable(user);
    if (!usable.ok) return fail(GENERIC_PREAUTH, 400);
    const issued = await issueOtp(env, db, phone, "forgot_pin", user.email || null);
    await logEvent(db, user.id, user.name, "forgot_pin_code_issued", issued.emailed ? "emailed" : "test_box");
    return ok({
      emailed: issued.emailed,
      note: issued.emailed ? issued.note : "Your code was sent to your email. If it does not arrive, please contact the Admin.",
      ...testCodeFor(env, issued),
    });
  },

  async resetpinwithcode(env, db, req, b) {
    const phone = normalizePhone(b.phone);
    const pin = String(b.pin || "");
    if (pin.length < 4 || pin.length > 8 || !/^\d+$/.test(pin)) return fail("PIN must be 4 to 8 digits.");
    const user = await getUserByPhone(db, phone);
    if (!user) return fail("Phone number doesn't match — no account is registered with this number.");
    const verified = await verifyOtp(db, phone, "forgot_pin", String(b.code || ""));
    if (!verified.ok) return fail(verified.error, 400, verified.locked ? { locked: true } : {});
    const salt = randomHex(16);
    const pinHash = await hashPin(pin, salt);
    await q(db, "UPDATE users SET pin_hash = ?, pin_salt = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?",
      pinHash, salt, now(), user.id).run();
    await endAllSessions(db, user.id); // old PIN stops working; log in again
    await logEvent(db, user.id, user.name, "pin_reset", "");
    return ok({ message: "Your PIN was changed. Please log in with the new PIN." });
  },

  async requestchangepincode(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    const issued = await issueOtp(env, db, a.user.phone, "change_pin", a.user.email || null);
    return ok({
      emailed: issued.emailed,
      note: issued.emailed ? issued.note : "Your code was sent to your email. If it does not arrive, please contact the Admin.",
      ...testCodeFor(env, issued),
    });
  },

  async changepin(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    const pin = String(b.pin || "");
    if (pin.length < 4 || pin.length > 8 || !/^\d+$/.test(pin)) return fail("PIN must be 4 to 8 digits.");
    const verified = await verifyOtp(db, a.user.phone, "change_pin", String(b.code || ""));
    if (!verified.ok) return fail(verified.error, 400, verified.locked ? { locked: true } : {});
    const salt = randomHex(16);
    const pinHash = await hashPin(pin, salt);
    await q(db, "UPDATE users SET pin_hash = ?, pin_salt = ?, updated_at = ? WHERE id = ?",
      pinHash, salt, now(), a.user.id).run();
    await endAllSessions(db, a.user.id); // log in again with the new PIN
    await logEvent(db, a.user.id, a.user.name, "pin_changed", "");
    return ok({ message: "Your PIN was changed. Please log in again." });
  },

  async me(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    return ok({ user: publicUser(a.user) });
  },

  async updateprofile(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    const name = String(b.name || "").trim();
    if (name.length < 2) return fail("Please enter your full name.");
    await q(db,
      `UPDATE users SET name = ?, email = ?, qualification = ?, clinic = ?, timings = ?, bio = ?, updated_at = ? WHERE id = ?`,
      name, String(b.email || "").trim().toLowerCase(), String(b.qualification || ""), String(b.clinic || ""),
      String(b.timings || ""), String(b.bio || ""), now(), a.user.id).run();
    return ok({ user: publicUser({ ...a.user, name }) });
  },

  async updatesettings(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    const language = String(b.language || a.user.language || "en").slice(0, 10);
    const mode = ["light", "dark"].includes(b.mode) ? b.mode : a.user.mode;
    const backupFrequency = ["daily", "weekly", "monthly"].includes(b.backupFrequency)
      ? b.backupFrequency : a.user.backup_frequency;
    await q(db, "UPDATE users SET language = ?, mode = ?, backup_frequency = ?, updated_at = ? WHERE id = ?",
      language, mode, backupFrequency, now(), a.user.id).run();
    return ok({ language, mode, backupFrequency });
  },

  async setmyphoto(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    // Phase 1: the client uploads the picture to the existing blob store and
    // passes its URL here. Pictures only — enforced by the client and by
    // mime-type check below when a data URL is supplied.
    const url = String(b.photoUrl || b.url || "");
    if (!url) return fail("Please choose a picture first.");
    // M5: only https:/blob: (or data:image:) photo URLs are accepted.
    if (!isSafeUrl(url, { allowDataImage: true })) return fail("That picture link is not allowed. Please choose a picture from your device.");
    await q(db, "UPDATE users SET photo_url = ?, updated_at = ? WHERE id = ?", url, now(), a.user.id).run();
    return ok({ photoUrl: url });
  },

  async deletemyphoto(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    await q(db, "UPDATE users SET photo_url = '', updated_at = ? WHERE id = ?", now(), a.user.id).run();
    return ok({});
  },
};

// ========================================================= PATIENT ACTIONS
async function loadPatientForDoctor(db, doctorId, patientId) {
  const p = await q(db, "SELECT * FROM patients WHERE id = ? AND doctor_id = ?", patientId, doctorId).first();
  return p || null;
}
function weekStatus(week) {
  if (!week.start_date) return "not_added"; // "Not added yet" — never "Upcoming"
  const start = new Date(week.start_date + "T00:00:00Z").getTime();
  const end = start + 7 * 24 * 60 * 60 * 1000;
  if (now() < start) return "upcoming";
  if (now() < end) return "current";
  return "completed";
}
async function fullPatientRecord(db, patient, forPatientView, doctorName) {
  const sections = await q(db, "SELECT kind, text FROM record_sections WHERE patient_id = ? ORDER BY kind", patient.id).all();
  const weeks = await q(db, "SELECT * FROM treatment_weeks WHERE patient_id = ? ORDER BY week_number", patient.id).all();
  const media = await q(db, "SELECT * FROM media WHERE patient_id = ? ORDER BY created_at", patient.id).all();
  const sectionMap = { documentation: "", history: "", assessment: "" };
  for (const s of sections.results || []) sectionMap[s.kind] = s.text || "";
  const weekRows = (weeks.results || []).map((w) => ({
    ...w,
    status: weekStatus(w),
    media: (media.results || []).filter((m) => m.target_kind === "week" && m.week_id === w.id),
  }));
  const sectionMedia = (kind) => (media.results || []).filter((m) => m.target_kind === "section" && m.section_kind === kind);
  if (forPatientView) {
    // Patient sees: own record only, current/upcoming weeks only,
    // doctor's name only. Past weeks are hidden from patients.
    const visible = weekRows.filter((w) => w.status === "current" || w.status === "upcoming" || w.status === "not_added");
    return {
      view: "patient",
      patient: {
        id: patient.id, name: patient.name, age: patient.age, gender: patient.gender,
        condition: patient.condition, diagnosis: patient.diagnosis, photo_url: patient.photo_url,
      },
      doctorName,
      sections: sectionMap,
      weeks: visible,
      sectionMedia: {
        documentation: sectionMedia("documentation"),
        history: sectionMedia("history"),
        assessment: sectionMedia("assessment"),
      },
    };
  }
  return {
    view: "doctor",
    patient,
    sections: sectionMap,
    weeks: weekRows,
    sectionMedia: {
      documentation: sectionMedia("documentation"),
      history: sectionMedia("history"),
      assessment: sectionMedia("assessment"),
    },
  };
}

const patientActions = {
  async getdoctorhome(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors have a Home dashboard.", 403);
    const counts = await q(db, "SELECT COUNT(*) AS n FROM patients WHERE doctor_id = ?", a.user.id).first();
    const sess = await q(db, "SELECT COUNT(*) AS n, COALESCE(SUM(1),0) AS s FROM treatment_sessions WHERE doctor_id = ?", a.user.id).first();
    const recent = await q(db, "SELECT * FROM patients WHERE doctor_id = ? ORDER BY created_at DESC LIMIT 5", a.user.id).all();
    return ok({
      patientCount: counts?.n || 0,
      sessionCount: sess?.n || 0,
      recentPatients: recent.results || [],
    });
  },

  async listpatients(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can list patients.", 403);
    const rows = await q(db, "SELECT * FROM patients WHERE doctor_id = ? ORDER BY created_at DESC", a.user.id).all();
    return ok({ patients: rows.results || [] });
  },

  async addpatient(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can add patients.", 403);
    const name = String(b.name || "").trim();
    if (name.length < 2) return fail("Please enter the patient's name.");
    const phone = normalizePhone(b.phone);
    const age = b.age === null || b.age === undefined || b.age === "" ? null : Number(b.age);
    if (age !== null && (Number.isNaN(age) || age < 0 || age > 120)) return fail("Please enter a valid age.");
    const res = await q(db,
      `INSERT INTO patients (doctor_id, name, phone, age, gender, condition, diagnosis, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      a.user.id, name, phone, age, String(b.gender || ""), String(b.condition || ""), String(b.diagnosis || ""),
      now(), now()).run();
    const patientId = res.meta.last_row_id;
    // The three empty record sections are created with the patient.
    await db.batch([
      q(db, "INSERT INTO record_sections (patient_id, kind, text, updated_at) VALUES (?, 'documentation', '', ?)", patientId, now()),
      q(db, "INSERT INTO record_sections (patient_id, kind, text, updated_at) VALUES (?, 'history', '', ?)", patientId, now()),
      q(db, "INSERT INTO record_sections (patient_id, kind, text, updated_at) VALUES (?, 'assessment', '', ?)", patientId, now()),
    ]);
    await logEvent(db, a.user.id, a.user.name, "patient_added", name);
    return ok({ patientId });
  },

  async updatepatient(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can edit patients.", 403);
    const patient = await loadPatientForDoctor(db, a.user.id, Number(b.patientId));
    if (!patient) return fail("Patient not found.", 404);
    const name = String(b.name || patient.name).trim();
    if (name.length < 2) return fail("Please enter the patient's name.");
    const age = b.age === null || b.age === undefined || b.age === "" ? null : Number(b.age);
    await q(db,
      `UPDATE patients SET name = ?, phone = ?, age = ?, gender = ?, condition = ?, diagnosis = ?, updated_at = ? WHERE id = ?`,
      name, normalizePhone(b.phone || patient.phone), age, String(b.gender ?? patient.gender),
      String(b.condition ?? patient.condition), String(b.diagnosis ?? patient.diagnosis), now(), patient.id).run();
    return ok({});
  },

  async setpatientphoto(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can set a patient photo.", 403);
    const patient = await loadPatientForDoctor(db, a.user.id, Number(b.patientId));
    if (!patient) return fail("Patient not found.", 404);
    const url = String(b.photoUrl || b.url || "");
    if (!url) return fail("Please choose a picture first.");
    // M5: only https:/blob: (or data:image:) photo URLs are accepted.
    if (!isSafeUrl(url, { allowDataImage: true })) return fail("That picture link is not allowed. Please choose a picture from your device.");
    await q(db, "UPDATE patients SET photo_url = ?, updated_at = ? WHERE id = ?", url, now(), patient.id).run();
    return ok({ photoUrl: url });
  },

  async deletepatientphoto(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can delete a patient photo.", 403);
    const patient = await loadPatientForDoctor(db, a.user.id, Number(b.patientId));
    if (!patient) return fail("Patient not found.", 404);
    await q(db, "UPDATE patients SET photo_url = '', updated_at = ? WHERE id = ?", now(), patient.id).run();
    return ok({});
  },

  async requestdeletepatientcode(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can delete patients.", 403);
    const patient = await loadPatientForDoctor(db, a.user.id, Number(b.patientId));
    if (!patient) return fail("Patient not found.", 404);
    const issued = await issueOtp(env, db, a.user.phone, "delete_patient", a.user.email || null);
    return ok({
      emailed: issued.emailed,
      note: issued.emailed ? issued.note : "Your code was sent to your email. If it does not arrive, please contact the Admin.",
      ...testCodeFor(env, issued),
    });
  },

  async deletepatient(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can delete patients.", 403);
    const patient = await loadPatientForDoctor(db, a.user.id, Number(b.patientId));
    if (!patient) return fail("Patient not found.", 404);
    const verified = await verifyOtp(db, a.user.phone, "delete_patient", String(b.code || ""));
    if (!verified.ok) return fail(verified.error, 400, verified.locked ? { locked: true } : {});
    // Wrong OTP must NEVER delete: verification above gates everything.
    await db.batch([
      q(db, "DELETE FROM media WHERE patient_id = ?", patient.id),
      q(db, "DELETE FROM treatment_weeks WHERE patient_id = ?", patient.id),
      q(db, "DELETE FROM record_sections WHERE patient_id = ?", patient.id),
      q(db, "DELETE FROM treatment_sessions WHERE patient_id = ?", patient.id),
      q(db, "UPDATE users SET patient_id = NULL WHERE patient_id = ?", patient.id),
      q(db, "DELETE FROM patients WHERE id = ?", patient.id),
    ]);
    await logEvent(db, a.user.id, a.user.name, "patient_deleted", patient.name);
    return ok({});
  },

  async getpatientrecord(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    const patientId = Number(b.patientId);
    if (a.user.role === "patient") {
      if (a.user.patient_id !== patientId) return fail("You can only view your own record.", 403);
      const patient = await q(db, "SELECT * FROM patients WHERE id = ?", patientId).first();
      if (!patient) return fail("Patient not found.", 404);
      const doctor = await getUserById(db, patient.doctor_id);
      return ok(await fullPatientRecord(db, patient, true, doctor?.name || "Doctor"));
    }
    if (a.user.role === "doctor") {
      const patient = await loadPatientForDoctor(db, a.user.id, patientId);
      if (!patient) return fail("Patient not found.", 404);
      return ok(await fullPatientRecord(db, patient, false));
    }
    return fail("Only doctors and patients can view a record.", 403);
  },

  async getmyrecord(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "patient" || !a.user.patient_id) return fail("Only patients have their own record.", 403);
    const patient = await q(db, "SELECT * FROM patients WHERE id = ?", a.user.patient_id).first();
    if (!patient) return fail("Patient not found.", 404);
    const doctor = await getUserById(db, patient.doctor_id);
    return ok(await fullPatientRecord(db, patient, true, doctor?.name || "Doctor"));
  },

  async savesection(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can edit a record.", 403);
    if (!["documentation", "history", "assessment"].includes(b.kind)) return fail("Unknown section.");
    const patient = await loadPatientForDoctor(db, a.user.id, Number(b.patientId));
    if (!patient) return fail("Patient not found.", 404);
    const text = String(b.text || "");
    if (text.length > 20000) return fail("This section is too long.");
    await q(db, "UPDATE record_sections SET text = ?, updated_at = ? WHERE patient_id = ? AND kind = ?",
      text, now(), patient.id, b.kind).run();
    return ok({});
  },

  async addweek(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can add weeks.", 403);
    const patient = await loadPatientForDoctor(db, a.user.id, Number(b.patientId));
    if (!patient) return fail("Patient not found.", 404);
    const existing = await q(db, "SELECT MAX(week_number) AS m FROM treatment_weeks WHERE patient_id = ?", patient.id).first();
    const weekNumber = Number(b.weekNumber) || ((existing?.m || 0) + 1);
    if (weekNumber < 1 || weekNumber > 52) return fail("Week number must be between 1 and 52.");
    const dup = await q(db, "SELECT id FROM treatment_weeks WHERE patient_id = ? AND week_number = ?", patient.id, weekNumber).first();
    if (dup) return fail(`Week ${weekNumber} already exists for this patient.`);
    const res = await q(db,
      `INSERT INTO treatment_weeks (patient_id, week_number, start_date, exercises, outcomes, goals, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      patient.id, weekNumber, String(b.startDate || ""), String(b.exercises || ""),
      String(b.outcomes || ""), String(b.goals || ""), now(), now()).run();
    return ok({ weekId: res.meta.last_row_id, weekNumber });
  },

  async updateweek(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can edit weeks.", 403);
    const week = await q(db, "SELECT * FROM treatment_weeks WHERE id = ?", Number(b.weekId)).first();
    if (!week) return fail("Week not found.", 404);
    const patient = await loadPatientForDoctor(db, a.user.id, week.patient_id);
    if (!patient) return fail("Patient not found.", 404);
    await q(db,
      `UPDATE treatment_weeks SET start_date = ?, exercises = ?, outcomes = ?, goals = ?, updated_at = ? WHERE id = ?`,
      String(b.startDate ?? week.start_date), String(b.exercises ?? week.exercises),
      String(b.outcomes ?? week.outcomes), String(b.goals ?? week.goals), now(), week.id).run();
    return ok({});
  },

  async deleteweek(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can delete weeks.", 403);
    const week = await q(db, "SELECT * FROM treatment_weeks WHERE id = ?", Number(b.weekId)).first();
    if (!week) return fail("Week not found.", 404);
    const patient = await loadPatientForDoctor(db, a.user.id, week.patient_id);
    if (!patient) return fail("Patient not found.", 404);
    await db.batch([
      q(db, "DELETE FROM media WHERE week_id = ?", week.id),
      q(db, "DELETE FROM treatment_weeks WHERE id = ?", week.id),
    ]);
    return ok({});
  },

  async addmedia(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can add media.", 403);
    const patient = await loadPatientForDoctor(db, a.user.id, Number(b.patientId));
    if (!patient) return fail("Patient not found.", 404);
    const targetKind = b.targetKind;
    if (!["section", "week"].includes(targetKind)) return fail("Unknown media target.");
    const sectionKind = b.sectionKind || null;
    const weekId = b.weekId ? Number(b.weekId) : null;
    if (targetKind === "week") {
      const week = await q(db, "SELECT id FROM treatment_weeks WHERE id = ? AND patient_id = ?", weekId, patient.id).first();
      if (!week) return fail("Week not found.", 404);
    }
    if (targetKind === "section" && !["documentation", "history", "assessment"].includes(sectionKind)) {
      return fail("Unknown section.");
    }
    const mediaType = b.mediaType;
    if (!["image", "video"].includes(mediaType)) return fail("Media must be a picture or a video.");
    // No count or file-size limits are enforced (removed 2026-12-07):
    // any number of pictures/videos per section/week, any size.
    // sizeBytes / sha256 / file_name are still recorded as metadata.
    const sizeBytes = Number(b.sizeBytes || 0);
    // Phase 1: bytes stay in existing blob storage; the client passes the URL.
    // Phase 2: use requestmediaupload for a presigned S3 PUT URL first.
    const storageUrl = String(b.storageUrl || b.url || "");
    if (!storageUrl) return fail("The file could not be uploaded. Please try again.");
    // M5: media URLs must be https: (or blob:); data:/javascript: never.
    if (!isSafeUrl(storageUrl)) return fail("That file link is not allowed. Please upload the file again.");
    const res = await q(db,
      `INSERT INTO media (patient_id, target_kind, section_kind, week_id, media_type, file_name, mime_type,
        size_bytes, storage_url, storage_key, sha256, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      patient.id, targetKind, sectionKind, weekId, mediaType, String(b.fileName || ""),
      String(b.mimeType || ""), sizeBytes, storageUrl, String(b.storageKey || ""),
      String(b.sha256 || ""), now()).run();
    return ok({ mediaId: res.meta.last_row_id, storageUrl });
  },

  async requestmediaupload(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can upload media.", 403);
    // Phase 2 file store (S3-compatible, e.g. Neon Object Storage).
    // NOT configured yet: no card, no new vendor chosen. Until the media
    // decision is made, uploads keep using the Phase-1 existing blob URL path
    // (see addmedia). This endpoint fails honestly instead of pretending.
    if (!env.S3_ENDPOINT || !env.S3_ACCESS_KEY || !env.S3_SECRET_KEY || !env.S3_BUCKET) {
      return fail("Direct file upload is not set up yet. Photos and videos still use the current storage.", 400, {
        errorCode: "media_store_not_configured",
      });
    }
    return fail("Direct upload is configured but the presigned-URL signer is not enabled in this build.", 501);
  },

  async deletemedia(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can delete media.", 403);
    const m = await q(db, "SELECT * FROM media WHERE id = ?", Number(b.mediaId)).first();
    if (!m) return fail("Media not found.", 404);
    const patient = await loadPatientForDoctor(db, a.user.id, m.patient_id);
    if (!patient) return fail("Media not found.", 404);
    await q(db, "DELETE FROM media WHERE id = ?", m.id).run();
    return ok({});
  },

  async addsession(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can record sessions.", 403);
    const patient = await loadPatientForDoctor(db, a.user.id, Number(b.patientId));
    if (!patient) return fail("Patient not found.", 404);
    if (!String(b.date || "").trim()) return fail("Please choose a date.");
    const res = await q(db,
      "INSERT INTO treatment_sessions (patient_id, doctor_id, date, note, created_at) VALUES (?, ?, ?, ?, ?)",
      patient.id, a.user.id, String(b.date), String(b.note || ""), now()).run();
    return ok({ sessionId: res.meta.last_row_id });
  },

  async deletesession(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can delete sessions.", 403);
    const s = await q(db, "SELECT * FROM treatment_sessions WHERE id = ? AND doctor_id = ?", Number(b.sessionId), a.user.id).first();
    if (!s) return fail("Session not found.", 404);
    await q(db, "DELETE FROM treatment_sessions WHERE id = ?", s.id).run();
    return ok({});
  },

  async listpatientextras(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can view these details.", 403);
    const patient = await loadPatientForDoctor(db, a.user.id, Number(b.patientId));
    if (!patient) return fail("Patient not found.", 404);
    const sess = await q(db, "SELECT * FROM treatment_sessions WHERE patient_id = ? ORDER BY date DESC", patient.id).all();
    return ok({
      sessions: sess.results || [],
    });
  },
};

// ========================================================== ADMIN ACTIONS
const adminActions = {
  async adminlistusers(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    const roleErr = requireRole(a.user, ["admin"]);
    if (roleErr) return roleErr;
    const rows = await q(db, "SELECT * FROM users ORDER BY created_at DESC").all();
    const users = [];
    for (const u of rows.results || []) {
      const pc = await q(db, "SELECT COUNT(*) AS n FROM patients WHERE doctor_id = ?", u.id).first();
      const ll = await q(db, "SELECT * FROM login_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 5", u.id).all();
      users.push({ ...publicUser(u), patientCount: pc?.n || 0, recentActivity: ll.results || [] });
    }
    return ok({ users });
  },

  async adminlistpatients(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    const roleErr = requireRole(a.user, ["admin"]);
    if (roleErr) return roleErr;
    // Read-only list: patient basics + doctor name. Record CONTENT is never
    // returned here — only via admindoctorrecords on a doctor's detail view.
    const rows = await q(db,
      `SELECT p.*, u.name AS doctor_name FROM patients p
        JOIN users u ON u.id = p.doctor_id ORDER BY p.created_at DESC`).all();
    return ok({ patients: rows.results || [] });
  },

  async admindoctorrecords(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    const roleErr = requireRole(a.user, ["admin"]);
    if (roleErr) return roleErr;
    const doctorId = Number(b.doctorId);
    const doctor = await getUserById(db, doctorId);
    if (!doctor || doctor.role !== "doctor") return fail("Doctor not found.", 404);
    const patients = await q(db, "SELECT * FROM patients WHERE doctor_id = ? ORDER BY created_at DESC", doctorId).all();
    const records = [];
    for (const p of patients.results || []) {
      records.push(await fullPatientRecord(db, p, false));
    }
    // L2: an admin opening a doctor's full patient records is logged.
    await logEvent(db, a.user.id, a.user.name, "admin_viewed_doctor_records", `${doctor.name} (${(patients.results || []).length} patients)`);
    return ok({ doctor: publicUser(doctor), records });
  },

  async adminloginlogs(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    const roleErr = requireRole(a.user, ["admin"]);
    if (roleErr) return roleErr;
    const search = String(b.search || "").trim();
    const filter = String(b.filter || "").trim();
    const limit = Math.min(Math.max(Number(b.limit) || 200, 1), 500);
    let rows;
    if (search) {
      rows = await q(db,
        "SELECT * FROM login_logs WHERE actor_name LIKE ? OR event LIKE ? OR detail LIKE ? ORDER BY created_at DESC LIMIT ?",
        `%${search}%`, `%${search}%`, `%${search}%`, limit).all();
    } else if (filter) {
      rows = await q(db, "SELECT * FROM login_logs WHERE event = ? ORDER BY created_at DESC LIMIT ?",
        filter, limit).all();
    } else {
      rows = await q(db, "SELECT * FROM login_logs ORDER BY created_at DESC LIMIT ?", limit).all();
    }
    return ok({ logs: rows.results || [] });
  },

  async adminsetuserstatus(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    const roleErr = requireRole(a.user, ["admin"]);
    if (roleErr) return roleErr;
    if (!["approve", "reject", "block", "unblock"].includes(b.action)) return fail("Unknown action.");
    const target = await getUserById(db, Number(b.userId));
    if (!target) return fail("Account not found.", 404);
    if (target.id === a.user.id) return fail("You cannot change your own account status.");
    const map = { approve: "active", reject: "rejected", block: "blocked", unblock: "active" };
    const status = map[b.action];
    // Approve: duration starts at approval (never before).
    const endsAt = b.action === "approve" ? durationEndsAt(target.duration_key) : target.duration_ends_at;
    await q(db, "UPDATE users SET status = ?, duration_ends_at = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?",
      status, endsAt, now(), target.id).run();
    await logEvent(db, a.user.id, a.user.name, `admin_${b.action}`, `${target.name} (${target.phone})`);
    return ok({ status });
  },

  async adminsetduration(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    const roleErr = requireRole(a.user, ["admin"]);
    if (roleErr) return roleErr;
    if (!["lifetime", "7days", "1month", "6months"].includes(b.durationKey)) return fail("Unknown duration.");
    const target = await getUserById(db, Number(b.userId));
    if (!target) return fail("Account not found.", 404);
    // L3: same self-check as adminsetuserstatus — the Admin cannot change
    // their own account duration.
    if (target.id === a.user.id) return fail("You cannot change your own account duration.");
    // Duration counts from today when the Admin sets it.
    const endsAt = durationEndsAt(b.durationKey);
    await q(db, "UPDATE users SET duration_key = ?, duration_ends_at = ?, updated_at = ? WHERE id = ?",
      b.durationKey, endsAt, now(), target.id).run();
    await logEvent(db, a.user.id, a.user.name, "admin_set_duration", `${target.name}: ${b.durationKey}`);
    return ok({ durationKey: b.durationKey, durationEndsAt: endsAt });
  },

  // M4 step 1: issue a fresh wipe code to the Admin's email. The code is
  // single-use, 2-minute, and never returned in the response (C1).
  async requestwipecode(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    const roleErr = requireRole(a.user, ["admin"]);
    if (roleErr) return roleErr;
    const issued = await issueOtp(env, db, a.user.phone, "wipe_data", a.user.email || null);
    await logEvent(db, a.user.id, a.user.name, "wipe_code_issued", issued.emailed ? "emailed" : "no_email");
    return ok({
      emailed: issued.emailed,
      note: issued.emailed ? issued.note : "Your code was sent to your email. If it does not arrive, please contact the Admin.",
      ...testCodeFor(env, issued),
    });
  },

  async wipealldata(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    const roleErr = requireRole(a.user, ["admin"]);
    if (roleErr) return roleErr;
    if (String(b.confirm || "") !== "WIPE") return fail("Type WIPE to confirm deleting everything.");
    // M4 step 2: a fresh OTP, issued moments ago, is required IN ADDITION
    // to typing WIPE — a stolen/old admin session alone cannot wipe data.
    const verified = await verifyOtp(db, a.user.phone, "wipe_data", String(b.code || ""));
    if (!verified.ok) return fail(verified.error, 400, verified.locked ? { locked: true } : {});
    await db.batch([
      q(db, "DELETE FROM backup_chunks"), q(db, "DELETE FROM backups"),
      q(db, "DELETE FROM login_logs"), q(db, "DELETE FROM sessions"),
      q(db, "DELETE FROM otps"), q(db, "DELETE FROM signup_requests"),
      q(db, "DELETE FROM media"), q(db, "DELETE FROM treatment_weeks"),
      q(db, "DELETE FROM record_sections"), q(db, "DELETE FROM treatment_sessions"),
      q(db, "DELETE FROM patients"), q(db, "DELETE FROM users"),
    ]);
    // The wipe deletes login_logs too, so this line is best-effort only.
    try { await logEvent(db, a.user.id, a.user.name, "wipe_all_data", "all data wiped after WIPE + OTP"); } catch { /* logs were wiped */ }
    return ok({ wiped: true });
  },
};

// ========================================================= BACKUP ACTIONS
async function buildSnapshot(db, doctorId) {
  const patients = await q(db, "SELECT * FROM patients WHERE doctor_id = ? ORDER BY id", doctorId).all();
  const patientIds = (patients.results || []).map((p) => p.id);
  const snapshot = {
    version: 1,
    app: "Rehab Easy",
    doctorId,
    exportedAt: new Date().toISOString(),
    patients: patients.results || [],
    sections: [], weeks: [], media: [], sessions: [],
  };
  for (const pid of patientIds) {
    const s = await q(db, "SELECT * FROM record_sections WHERE patient_id = ?", pid).all();
    const w = await q(db, "SELECT * FROM treatment_weeks WHERE patient_id = ?", pid).all();
    const m = await q(db, "SELECT * FROM media WHERE patient_id = ?", pid).all();
    const se = await q(db, "SELECT * FROM treatment_sessions WHERE patient_id = ?", pid).all();
    snapshot.sections.push(...(s.results || []));
    snapshot.weeks.push(...(w.results || []));
    snapshot.media.push(...(m.results || []));
    snapshot.sessions.push(...(se.results || []));
  }
  return snapshot;
}
async function storeBackup(db, doctorId, kind) {
  const snapshot = await buildSnapshot(db, doctorId);
  const text = JSON.stringify(snapshot);
  const hash = await sha256(text);
  const chunks = [];
  for (let i = 0; i < text.length; i += CHUNK_CHARS) chunks.push(text.slice(i, i + CHUNK_CHARS));
  const res = await q(db,
    "INSERT INTO backups (doctor_id, kind, created_at, snapshot_sha256, chunk_count, byte_size) VALUES (?, ?, ?, ?, ?, ?)",
    doctorId, kind, now(), hash, chunks.length, text.length).run();
  const backupId = res.meta.last_row_id;
  const stmts = chunks.map((c, i) =>
    q(db, "INSERT INTO backup_chunks (backup_id, chunk_index, chunk_text) VALUES (?, ?, ?)", backupId, i, c));
  // D1 allows max 50 statements per batch call; chunk in groups of 40.
  for (let i = 0; i < stmts.length; i += 40) await db.batch(stmts.slice(i, i + 40));
  await q(db, "UPDATE users SET last_backup_at = ? WHERE id = ?", now(), doctorId).run();
  // Keep only the last 10 backups per doctor. ORDER BY id DESC breaks
  // same-millisecond created_at ties deterministically (newest id wins).
  const old = await q(db, "SELECT id FROM backups WHERE doctor_id = ? ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET ?",
    doctorId, MAX_BACKUPS).all();
  for (const row of old.results || []) {
    await db.batch([
      q(db, "DELETE FROM backup_chunks WHERE backup_id = ?", row.id),
      q(db, "DELETE FROM backups WHERE id = ?", row.id),
    ]);
  }
  return { backupId, sha256: hash, chunkCount: chunks.length, byteSize: text.length };
}

// Structural validation of a parsed snapshot BEFORE any delete runs.
// Returns null when the snapshot is safe to restore, "ownership" when it
// belongs to another doctor, or "damaged" for any structural problem
// (missing arrays, patient rows for another doctor, child rows pointing
// at patients not in the snapshot, duplicate section/week keys that would
// violate the UNIQUE constraints mid-restore).
function validateSnapshot(snapshot, doctorId) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return "damaged";
  if (snapshot.app !== "Rehab Easy" || snapshot.doctorId !== doctorId) return "ownership";
  for (const k of ["patients", "sections", "weeks", "media", "sessions"]) {
    if (!Array.isArray(snapshot[k])) return "damaged";
  }
  const patientIds = new Set();
  for (const p of snapshot.patients) {
    if (p == null || p.id == null || p.doctor_id !== doctorId) return "damaged";
    patientIds.add(p.id);
  }
  const sectionKeys = new Set();
  for (const s of snapshot.sections) {
    if (s == null || s.id == null || !patientIds.has(s.patient_id) || !s.kind) return "damaged";
    const key = `${s.patient_id}:${s.kind}`;
    if (sectionKeys.has(key)) return "damaged";
    sectionKeys.add(key);
  }
  const weekKeys = new Set();
  for (const w of snapshot.weeks) {
    if (w == null || w.id == null || !patientIds.has(w.patient_id) || w.week_number == null) return "damaged";
    const key = `${w.patient_id}:${w.week_number}`;
    if (weekKeys.has(key)) return "damaged";
    weekKeys.add(key);
  }
  for (const m of snapshot.media) {
    if (m == null || m.id == null || !patientIds.has(m.patient_id)) return "damaged";
  }
  for (const se of snapshot.sessions) {
    if (se == null || se.id == null || !patientIds.has(se.patient_id)) return "damaged";
  }
  return null;
}

const backupActions = {
  async backupnow(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can back up their data.", 403);
    const r = await storeBackup(db, a.user.id, "manual");
    await logEvent(db, a.user.id, a.user.name, "backup_created", `manual #${r.backupId}`);
    return ok({ backupId: r.backupId, sha256: r.sha256, byteSize: r.byteSize });
  },

  async listbackups(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can list backups.", 403);
    const rows = await q(db, "SELECT id, kind, created_at, snapshot_sha256, chunk_count, byte_size FROM backups WHERE doctor_id = ? ORDER BY created_at DESC LIMIT 10",
      a.user.id).all();
    return ok({ backups: rows.results || [] });
  },

  async deletebackup(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can delete backups.", 403);
    const row = await q(db, "SELECT id FROM backups WHERE id = ? AND doctor_id = ?", Number(b.backupId), a.user.id).first();
    if (!row) return fail("Backup not found.", 404);
    await db.batch([
      q(db, "DELETE FROM backup_chunks WHERE backup_id = ?", row.id),
      q(db, "DELETE FROM backups WHERE id = ?", row.id),
    ]);
    return ok({});
  },

  async restorebackup(env, db, req, b) {
    const a = await requireAuth(db, req, b);
    if (a.error) return a.error;
    if (a.user.role !== "doctor") return fail("Only doctors can restore backups.", 403);
    if (String(b.confirm || "") !== "RESTORE") return fail("Type RESTORE to confirm the restore.");
    const backup = await q(db, "SELECT * FROM backups WHERE id = ? AND doctor_id = ?", Number(b.backupId), a.user.id).first();
    if (!backup) return fail("Backup not found.", 404);
    const chunks = await q(db, "SELECT chunk_text FROM backup_chunks WHERE backup_id = ? ORDER BY chunk_index", backup.id).all();
    if ((chunks.results || []).length !== backup.chunk_count) return fail("This backup is incomplete and cannot be restored.");
    const text = (chunks.results || []).map((c) => c.chunk_text).join("");
    if ((await sha256(text)) !== backup.snapshot_sha256) return fail("This backup failed its integrity check and was not restored.");
    let snapshot;
    try { snapshot = JSON.parse(text); } catch { return fail("This backup is damaged and cannot be restored."); }
    // EVERYTHING is validated before any delete runs: chunk count, SHA-256
    // and JSON parse above, then structure + ownership here.
    const problem = validateSnapshot(snapshot, a.user.id);
    if (problem === "ownership") return fail("This backup does not belong to your account.");
    if (problem) return fail("This backup is damaged and cannot be restored.");
    // Safety net: snapshot the doctor's CURRENT data first, so a failed
    // restore can be undone by restoring the safety backup. If this
    // fails, abort before any delete runs. Stored with kind "manual"
    // (the schema only allows 'manual'/'auto'); the backup_restored log
    // line records its id as the safety backup. It counts toward the
    // last-10 backups and may prune the oldest one.
    let safety;
    try { safety = await storeBackup(db, a.user.id, "manual"); } catch {
      return fail("The restore could not be started. Your data was not changed.");
    }
    // Replace the doctor's current data. One batch (<= 50 statements) is
    // atomic in D1; larger restores span several batches and are NOT
    // fully atomic — residual risk is documented in DESIGN.md §3, and the
    // pre-restore safety backup above is the recovery path.
    const stmts = [
      q(db, "DELETE FROM media WHERE patient_id IN (SELECT id FROM patients WHERE doctor_id = ?)", a.user.id),
      q(db, "DELETE FROM treatment_weeks WHERE patient_id IN (SELECT id FROM patients WHERE doctor_id = ?)", a.user.id),
      q(db, "DELETE FROM record_sections WHERE patient_id IN (SELECT id FROM patients WHERE doctor_id = ?)", a.user.id),
      q(db, "DELETE FROM treatment_sessions WHERE doctor_id = ?", a.user.id),
      q(db, "DELETE FROM patients WHERE doctor_id = ?", a.user.id),
    ];
    for (const p of snapshot.patients || []) {
      stmts.push(q(db,
        "INSERT INTO patients (id, doctor_id, name, phone, age, gender, condition, diagnosis, photo_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        p.id, p.doctor_id, p.name, p.phone, p.age, p.gender, p.condition, p.diagnosis, p.photo_url, p.created_at, p.updated_at));
    }
    for (const s of snapshot.sections || []) {
      stmts.push(q(db, "INSERT INTO record_sections (id, patient_id, kind, text, updated_at) VALUES (?, ?, ?, ?, ?)",
        s.id, s.patient_id, s.kind, s.text, s.updated_at));
    }
    for (const w of snapshot.weeks || []) {
      stmts.push(q(db, "INSERT INTO treatment_weeks (id, patient_id, week_number, start_date, exercises, outcomes, goals, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        w.id, w.patient_id, w.week_number, w.start_date, w.exercises, w.outcomes, w.goals, w.created_at, w.updated_at));
    }
    for (const m of snapshot.media || []) {
      stmts.push(q(db,
        "INSERT INTO media (id, patient_id, target_kind, section_kind, week_id, media_type, file_name, mime_type, size_bytes, storage_url, storage_key, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        m.id, m.patient_id, m.target_kind, m.section_kind, m.week_id, m.media_type, m.file_name, m.mime_type,
        m.size_bytes, m.storage_url, m.storage_key, m.sha256, m.created_at));
    }
    for (const se of snapshot.sessions || []) {
      stmts.push(q(db, "INSERT INTO treatment_sessions (id, patient_id, doctor_id, date, note, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        se.id, se.patient_id, se.doctor_id, se.date, se.note, se.created_at));
    }
    if (stmts.length <= 50) await db.batch(stmts);
    else for (let i = 0; i < stmts.length; i += 40) await db.batch(stmts.slice(i, i + 40));
    await logEvent(db, a.user.id, a.user.name, "backup_restored", `backup #${backup.id} (safety #${safety.backupId})`);
    return ok({ restoredBackupId: backup.id, safetyBackupId: safety.backupId });
  },

  // Scheduled maintenance — called by the Worker Cron Trigger, not by users.
  async runautobackups(env, db) {
    // L4: prune login_logs older than ~90 days on every daily cron run.
    try { await q(db, "DELETE FROM login_logs WHERE created_at < ?", now() - LOG_RETENTION_MS).run(); } catch { /* pruning must never break backups */ }
    const doctors = await q(db, "SELECT * FROM users WHERE role = 'doctor' AND status = 'active'").all();
    let made = 0;
    for (const d of doctors.results || []) {
      const last = d.last_backup_at || 0;
      // Honor the doctor's chosen frequency: daily >= 24h, weekly >= 7d,
      // monthly >= 30d since the last backup (manual or auto — both set
      // last_backup_at). Unknown/empty values fall back to daily. The old
      // code checked `dueDaily` with no frequency test, so weekly/monthly
      // doctors were auto-backed-up every day.
      const freq = d.backup_frequency || "daily";
      const intervalMs = freq === "weekly" ? 7 * 24 * 60 * 60 * 1000
        : freq === "monthly" ? 30 * 24 * 60 * 60 * 1000
        : 24 * 60 * 60 * 1000;
      if (now() - last >= intervalMs) {
        try { await storeBackup(db, d.id, "auto"); made++; } catch (e) {
          await logEvent(db, d.id, d.name, "auto_backup_failed", String(e?.message || e));
        }
      }
    }
    return ok({ backupsMade: made });
  },
};

// ------------------------------------------------------------------- router
const ACTIONS = { ...authActions, ...patientActions, ...adminActions, ...backupActions };

function corsHeaders(env, req) {
  // H4: CORS is locked to the single live origin. No "*" and no reflecting
  // the request Origin back — a browser only accepts the exact live origin.
  const allowed = env.PUBLIC_ORIGIN || LIVE_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allowed,
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const headers = corsHeaders(env, request);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    try {
      if (url.pathname === "/" && request.method === "GET") {
        return json({ app: "Rehab Easy", backend: "Cloudflare Workers + D1", emailOtpEnabled: !!env.BREVO_API_KEY }, 200, headers);
      }
      if (url.pathname === "/api/health" && request.method === "GET") {
        return json({ ok: true, emailOtpEnabled: !!env.BREVO_API_KEY, time: new Date().toISOString() }, 200, headers);
      }
      const m = url.pathname.match(/^\/api\/([a-z0-9]+)$/);
      if (!m || request.method !== "POST") return fail("Not found.", 404);
      const action = m[1];
      const handler = ACTIONS[action];
      if (!handler) return fail(`Unknown action: ${action}.`, 404);
      let body = {};
      try { body = await request.json(); } catch { body = {}; }
      // H2: per-IP cap on every OTP-issuing action (20/hour). The per-phone
      // cap (5/hour) is enforced inside issueOtp(). Either returns 429.
      const OTP_ACTIONS = new Set(["requestsignupcode", "loginstart", "requestpasswordresetcode", "requestchangepincode", "requestdeletepatientcode", "requestwipecode"]);
      if (OTP_ACTIONS.has(action)) {
        const ip = request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() || "unknown";
        const db0 = env.DB;
        if (db0 && !(await checkRateLimit(db0, `otp:ip:${ip}`, OTP_RATE_PER_IP))) {
          return fail("Too many codes sent. Please wait a while and try again.", 429);
        }
      }
      const db = env.DB;
      if (!db) return fail("Database is not connected. Check the D1 binding.", 500);
      // runautobackups is scheduler-only; it is never a user API call.
      if (action === "runautobackups") return fail("This action runs on a schedule only.", 403);
      const result = await handler(env, db, request, body);
      const out = result instanceof Response ? result : json(result);
      for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
      return out;
    } catch (e) {
      // Rate-limit errors (thrown by issueOtp) keep their 429 status.
      if (e && e.status === 429) return fail(e.message || "Too many requests. Please wait a while and try again.", 429);
      return fail("Something went wrong. Please try again, or contact the Admin.", 500);
    }
  },

  // Cron Trigger: daily auto-backup, 03:19 PKT (22:19 UTC).
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      try { await backupActions.runautobackups(env, env.DB); } catch { /* logged per-doctor */ }
    })());
  },
};
