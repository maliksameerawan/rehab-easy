// Rehab Easy server actions.
//
// Security model (fixed in the 22 Nov 2026 audit, kept here):
//  - Login creates a server-side session; every protected action checks it.
//  - PINs and one-time codes are stored salted + hashed, never in plain text.
//  - A code is only issued after the first step of its flow succeeds.
//  - Per-doctor isolation is enforced on the server: a doctor can only ever
//    touch their own patients; anything else is refused.
//  - Every login / OTP / sign-up attempt is written to the login activity log.
//
// Delivery note: when the account has an email address and the server can
// reach Brevo (a BREVO_API_KEY environment variable, or the saved Brevo
// connector credential the privileged sender resolves on the host), each
// issued code is emailed to the user
// via the privileged Brevo sender, and the code itself is NOT returned to
// the client — it travels by email only. The code is returned (and shown
// on screen in a clearly marked test box) only when the email could not
// be sent, so a delivery problem never traps the user mid-flow.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { privileged } from "@space/privileged";
import * as schema from "./schema";

type DB = ReturnType<Ctx["db"]>;
type UserRow = typeof schema.users.$inferSelect;

// ---------- hashing / tokens ----------

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

async function hashSecret(secret: string): Promise<string> {
  const salt = randomHex(16);
  return `${salt}:${await sha256Hex(`${salt}:${secret}`)}`;
}

async function verifySecret(secret: string, stored: string): Promise<boolean> {
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  return (await sha256Hex(`${salt}:${secret}`)) === expected;
}

// ---------- phone normalisation ----------

// One person must never end up with two accounts just because the number
// was typed differently ("0339 4126983" vs "03394126983" vs "+92 339
// 4126983"). Every phone is stored and compared in one canonical form:
// the full international number, "+<country code><number>", with spaces,
// dashes and brackets removed. A Pakistan number typed in local form
// (03… or a bare 3…) folds to +92…; the country code the user picks in
// the app's selector is already part of the submitted number, so any
// other country keeps its own +<country> form. All lookups go through
// findUserByPhone / the patients table with the same rule, so an account
// created before this fix (stored in the old 03… local form) is found
// (and its stored number repaired) the first time it is used again.
export function normalizePhone(raw: string): string {
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  // "+92 0300 …" — country code followed by the local trunk 0.
  if (d.startsWith("920") && d.length === 13) return `+92${d.slice(3)}`;
  if (d.startsWith("92") && d.length === 12) return `+92${d.slice(2)}`;
  if (d.length === 10 && d.startsWith("3")) return `+92${d}`;
  if (d.startsWith("0")) return `+92${d.slice(1)}`;
  return d === "" ? "" : `+${d}`;
}

async function findUserByPhone(db: DB, rawPhone: string): Promise<UserRow | undefined> {
  const phone = normalizePhone(rawPhone);
  if (phone === "") return undefined;
  const direct = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.phone, phone))
    .limit(1);
  if (direct[0]) return direct[0];
  const all = await db.select().from(schema.users);
  const legacy = all.find((u) => normalizePhone(u.phone) === phone);
  if (legacy) {
    await db
      .update(schema.users)
      .set({ phone })
      .where(eq(schema.users.id, legacy.id));
    return { ...legacy, phone };
  }
  return undefined;
}

// ---------- logging / lockout ----------

async function logAttempt(
  db: DB,
  entry: { phone: string; userId?: number | null; event: string; success: boolean; detail?: string },
) {
  await db.insert(schema.loginLogs).values({
    phone: entry.phone,
    userId: entry.userId ?? null,
    event: entry.event,
    success: entry.success,
    detail: entry.detail ?? "",
  });
}

const LOCK_MS = 15 * 60 * 1000;

function lockMessage(user: UserRow): string | null {
  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    const mins = Math.max(
      1,
      Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000),
    );
    return `Account locked after too many wrong tries. Try again in ${mins} minute${mins === 1 ? "" : "s"}, or contact the Admin.`;
  }
  return null;
}

// Records one wrong try (PIN or code) against the account's strike
// counter and returns the exact message to show the user: it names what
// was wrong ("PIN incorrect" / "Code incorrect") and how many tries are
// left, or, on the third strike, that the account is now locked.
async function registerFailure(
  db: DB,
  user: UserRow,
  what: "PIN" | "code" = "PIN",
): Promise<string> {
  const attempts = user.failedAttempts + 1;
  if (attempts >= 3) {
    await db
      .update(schema.users)
      .set({ failedAttempts: 0, lockedUntil: new Date(Date.now() + LOCK_MS) })
      .where(eq(schema.users.id, user.id));
    return "Too many wrong tries. Your account is locked for 15 minutes — please contact the Admin.";
  }
  await db
    .update(schema.users)
    .set({ failedAttempts: attempts })
    .where(eq(schema.users.id, user.id));
  return `${what} incorrect — ${3 - attempts} ${3 - attempts === 1 ? "try" : "tries"} left before a 15-minute lock.`;
}

async function resetFailures(db: DB, userId: number) {
  await db
    .update(schema.users)
    .set({ failedAttempts: 0, lockedUntil: null })
    .where(eq(schema.users.id, userId));
}

// ---------- OTP ----------

const OTP_TTL_MS = 2 * 60 * 1000;

type OtpPurpose = "signup" | "login" | "delete_patient" | "change_pin" | "forgot_pin";

// Emails the code via Brevo when the server can reach Brevo (environment
// key or the saved connector credential) and the
// account has an email address. Delivery problems never block the flow —
// the caller falls back to the on-screen test box — but the outcome is
// reported so the caller can say honestly whether an email went out.
async function deliverOtpByEmail(
  ctx: Ctx,
  args: { email: string; code: string; purpose: OtpPurpose },
): Promise<boolean> {
  if (!args.email.includes("@")) return false;
  try {
    const res = await ctx.executePrivileged(privileged.sendOtpEmail, {
      to: args.email,
      code: args.code,
      purpose: args.purpose,
    });
    return res.sent;
  } catch {
    return false;
  }
}

async function issueOtp(
  db: DB,
  args: {
    phone: string;
    purpose: OtpPurpose;
    pendingName?: string;
    pendingEmail?: string;
    pendingRole?: "admin" | "doctor" | "patient";
  },
): Promise<string> {
  // Only the newest code for a phone + purpose stays valid.
  await db
    .update(schema.otps)
    .set({ used: true })
    .where(
      and(
        eq(schema.otps.phone, args.phone),
        eq(schema.otps.purpose, args.purpose),
        eq(schema.otps.used, false),
      ),
    );
  const code = String(Math.floor(100000 + Math.random() * 900000));
  await db.insert(schema.otps).values({
    phone: args.phone,
    purpose: args.purpose,
    codeHash: await hashSecret(code),
    pendingName: args.pendingName ?? null,
    pendingEmail: args.pendingEmail ?? null,
    pendingRole: args.pendingRole ?? null,
    expiresAt: new Date(Date.now() + OTP_TTL_MS),
  });
  return code;
}

async function verifyOtp(
  db: DB,
  phone: string,
  purpose: "signup" | "login" | "delete_patient" | "change_pin" | "forgot_pin",
  code: string,
) {
  const rows = await db
    .select()
    .from(schema.otps)
    .where(
      and(
        eq(schema.otps.phone, phone),
        eq(schema.otps.purpose, purpose),
        eq(schema.otps.used, false),
      ),
    )
    .orderBy(desc(schema.otps.id))
    .limit(1);
  const otp = rows[0];
  if (!otp) throw new Error("No code was requested for this number. Start again.");
  if (otp.expiresAt.getTime() < Date.now()) {
    await db.update(schema.otps).set({ used: true }).where(eq(schema.otps.id, otp.id));
    throw new Error("This code has expired (codes are valid for 2 minutes). Request a new one.");
  }
  if (!(await verifySecret(code, otp.codeHash))) {
    const attempts = otp.attempts + 1;
    await db
      .update(schema.otps)
      .set({ attempts, used: attempts >= 3 })
      .where(eq(schema.otps.id, otp.id));
    throw new Error(
      attempts >= 3
        ? "OTP incorrect three times — this code is cancelled. Request a new one."
        : `OTP incorrect — ${3 - attempts} ${3 - attempts === 1 ? "try" : "tries"} left. Nothing was changed.`,
    );
  }
  await db.update(schema.otps).set({ used: true }).where(eq(schema.otps.id, otp.id));
  return otp;
}

// ---------- sessions / access ----------

// Session timing (owner's rule): a full login (phone + PIN + code) opens
// a PIN-free window of exactly 1 hour. The window start is the session's
// createdAt, stamped at login and re-stamped by every successful PIN
// unlock — ordinary use does NOT slide it. When the app is opened after
// the window has passed, the client shows the PIN-only screen (no phone
// number, no new code) and a correct PIN starts a fresh 1-hour window;
// while the app stays open, nothing interrupts it. A session also has a
// 30-day absolute cap from its window start, after which only a full
// login works again.
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const PIN_WINDOW_MS = 60 * 60 * 1000;

async function sessionWindowExpired(
  db: DB,
  token: string,
): Promise<boolean> {
  const rows = await db
    .select({ createdAt: schema.sessions.createdAt })
    .from(schema.sessions)
    .where(eq(schema.sessions.token, token))
    .limit(1);
  const session = rows[0];
  if (!session) return true;
  return Date.now() - session.createdAt.getTime() > PIN_WINDOW_MS;
}

async function requireUser(ctx: Ctx, token: string): Promise<UserRow> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.token, token))
    .limit(1);
  const session = rows[0];
  if (!session) throw new Error("You are not logged in. Please log in again.");
  const ageMs = Date.now() - session.createdAt.getTime();
  if (ageMs > SESSION_TTL_MS) {
    await db.delete(schema.sessions).where(eq(schema.sessions.token, token));
    throw new Error("Your session has expired. Please log in again.");
  }
  const userRows = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, session.userId))
    .limit(1);
  const user = userRows[0];
  if (!user) throw new Error("This account no longer exists.");
  if (user.status === "blocked") {
    throw new Error("Your account has been blocked. Please contact the Admin.");
  }
  if (user.status === "pending") {
    throw new Error(
      "Your account is still Pending — waiting for Admin approval. You can use the app once the Admin approves it.",
    );
  }
  if (user.status !== "active") {
    throw new Error("Your sign-up was not approved. Please contact the Admin.");
  }
  if (user.expiresAt && user.expiresAt.getTime() < Date.now()) {
    // The account's Admin-set duration has ended: the session dies with it,
    // so an already-logged-in account cannot keep working past its end date.
    await db.delete(schema.sessions).where(eq(schema.sessions.userId, user.id));
    throw new Error("Your account duration has ended. Please contact the Admin.");
  }
  return user;
}

async function requireDoctor(ctx: Ctx, token: string): Promise<UserRow> {
  const user = await requireUser(ctx, token);
  if (user.role !== "doctor") throw new Error("Only doctors can do this.");
  return user;
}

async function requireAdmin(ctx: Ctx, token: string): Promise<UserRow> {
  const user = await requireUser(ctx, token);
  if (user.role !== "admin") throw new Error("Only the Admin can do this.");
  return user;
}

async function ownPatient(db: DB, doctor: UserRow, patientId: number) {
  const rows = await db
    .select()
    .from(schema.patients)
    .where(eq(schema.patients.id, patientId))
    .limit(1);
  const patient = rows[0];
  if (!patient || patient.doctorId !== doctor.id) {
    // Per-doctor isolation: another doctor's patient is refused by the server.
    throw new Error("This patient record is not available to your account.");
  }
  return patient;
}

async function photoUrl(ctx: Ctx, key: string | null): Promise<string | null> {
  if (!key) return null;
  try {
    return await ctx.blobs.getUrl(key);
  } catch {
    return null;
  }
}

function publicUser(user: UserRow, url: string | null) {
  return {
    id: user.id,
    role: user.role,
    name: user.name,
    phone: user.phone,
    email: user.email,
    status: user.status,
    qualification: user.qualification,
    clinic: user.clinic,
    timings: user.timings,
    bio: user.bio,
    photoUrl: url,
    language: user.language,
    mode: user.mode,
    lastBackupAt: user.lastBackupAt ? user.lastBackupAt.toISOString() : null,
    backupFrequency: user.backupFrequency,
    duration: user.duration,
    expiresAt: user.expiresAt ? user.expiresAt.toISOString() : null,
    createdAt: user.createdAt.toISOString(),
  };
}

const userShape = z.object({
  id: z.number(),
  role: z.string(),
  name: z.string(),
  phone: z.string(),
  email: z.string(),
  status: z.string(),
  qualification: z.string(),
  clinic: z.string(),
  timings: z.string(),
  bio: z.string(),
  photoUrl: z.string().nullable(),
  language: z.string(),
  mode: z.string(),
  lastBackupAt: z.string().nullable(),
  backupFrequency: z.string(),
  duration: z.string(),
  expiresAt: z.string().nullable(),
  createdAt: z.string(),
});

// Shared response for every action that issues a code: whether the code
// was emailed, a ready-made line for the UI, and — ONLY when the email
// could not be sent — the code itself for the on-screen test box. When
// the email went out, testCode is empty: the code travels by email only
// and never appears on screen.
const otpIssuedShape = z.object({
  testCode: z.string(),
  emailed: z.boolean(),
  emailNote: z.string(),
});

function emailNoteFor(sent: boolean, email: string): string {
  if (sent) return `Your code was sent to ${email}.`;
  if (email.includes("@")) {
    return "The email could not be sent. Use the code in the test box below, or tap Resend to try again.";
  }
  return "No email address on this account, so use the code in the test box.";
}

function otpIssued(code: string, emailed: boolean, email: string) {
  return {
    testCode: emailed ? "" : code,
    emailed,
    emailNote: emailNoteFor(emailed, email),
  };
}

// Shared request fields carry their own plain-English messages, so a
// value the schema refuses is explained to the user ("PIN must be at
// least 4 digits") instead of surfacing as a raw validation error.
const phoneField = z
  .string()
  .trim()
  .min(7, "Phone number is too short — enter the full number with its country code.")
  .max(20, "Phone number is too long — check the number and try again.");
const pinField = z
  .string()
  .trim()
  .min(4, "PIN must be at least 4 digits.")
  .max(8, "PIN must be at most 8 digits.");
const codeField = z.string().trim().length(6, "Enter the 6-digit code.");
const tokenField = z.string().min(10);

// ---------- record assembly ----------

const mediaShape = z.object({
  id: z.number(),
  mediaType: z.string(),
  name: z.string(),
  url: z.string().nullable(),
  targetKind: z.string(),
  sectionKind: z.string().nullable(),
  weekId: z.number().nullable(),
});

type MediaRow = typeof schema.media.$inferSelect;

async function mediaWithUrls(ctx: Ctx, rows: MediaRow[]) {
  const out = [];
  for (const m of rows) {
    out.push({
      id: m.id,
      mediaType: m.mediaType,
      name: m.name,
      url: await photoUrl(ctx, m.blobKey),
      targetKind: m.targetKind,
      sectionKind: m.sectionKind ?? null,
      weekId: m.weekId ?? null,
    });
  }
  return out;
}

const recordShape = z.object({
  patient: z.object({
    id: z.number(),
    name: z.string(),
    phone: z.string(),
    age: z.number().nullable(),
    gender: z.string(),
    condition: z.string(),
    diagnosis: z.string(),
    photoUrl: z.string().nullable(),
    createdAt: z.string(),
  }),
  doctorName: z.string(),
  sections: z.array(
    z.object({ kind: z.string(), text: z.string(), media: z.array(mediaShape) }),
  ),
  weeks: z.array(
    z.object({
      id: z.number(),
      weekNumber: z.number(),
      startDate: z.string(),
      exercises: z.string(),
      outcomes: z.string(),
      goals: z.string(),
      media: z.array(mediaShape),
    }),
  ),
});

async function buildRecord(
  ctx: Ctx,
  patientRow: typeof schema.patients.$inferSelect,
  doctorName: string,
  patientFacing: boolean,
) {
  const db = ctx.db<typeof schema>();
  const sectionRows = await db
    .select()
    .from(schema.sections)
    .where(eq(schema.sections.patientId, patientRow.id));
  const weekRows = await db
    .select()
    .from(schema.weeks)
    .where(eq(schema.weeks.patientId, patientRow.id))
    .orderBy(asc(schema.weeks.weekNumber));
  const mediaRows = await db
    .select()
    .from(schema.media)
    .where(eq(schema.media.patientId, patientRow.id))
    .orderBy(asc(schema.media.id));
  const mediaUrls = await mediaWithUrls(ctx, mediaRows);
  const kinds = ["documentation", "history", "assessment"] as const;
  const sections = kinds.map((kind) => ({
    kind,
    text: sectionRows.find((s) => s.kind === kind)?.text ?? "",
    media: mediaUrls.filter(
      (m) => m.targetKind === "section" && m.sectionKind === kind,
    ),
  }));
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const weeks = weekRows
    .filter((w) => {
      if (!patientFacing) return true;
      if (!w.startDate) return true; // not scheduled yet counts as upcoming
      const start = new Date(`${w.startDate}T00:00:00`);
      if (Number.isNaN(start.getTime())) return true;
      const end = new Date(start.getTime() + 7 * 24 * 3600 * 1000);
      return end.getTime() > todayStart.getTime(); // current or upcoming only
    })
    .map((w) => ({
      id: w.id,
      weekNumber: w.weekNumber,
      startDate: w.startDate,
      exercises: w.exercises,
      outcomes: w.outcomes,
      goals: w.goals,
      media: mediaUrls.filter((m) => m.targetKind === "week" && m.weekId === w.id),
    }));
  return {
    patient: {
      id: patientRow.id,
      name: patientRow.name,
      phone: patientRow.phone,
      age: patientRow.age ?? null,
      gender: patientRow.gender,
      condition: patientRow.condition,
      diagnosis: patientRow.diagnosis,
      photoUrl: await photoUrl(ctx, patientRow.photoBlobKey),
      createdAt: patientRow.createdAt.toISOString(),
    },
    doctorName,
    sections,
    weeks,
  };
}

// ---------- backup snapshot ----------

async function buildSnapshot(db: DB, doctor: UserRow): Promise<string> {
  const patientRows = await db
    .select()
    .from(schema.patients)
    .where(eq(schema.patients.doctorId, doctor.id))
    .orderBy(asc(schema.patients.id));
  const data = [];
  for (const p of patientRows) {
    const secs = await db
      .select()
      .from(schema.sections)
      .where(eq(schema.sections.patientId, p.id));
    const wks = await db
      .select()
      .from(schema.weeks)
      .where(eq(schema.weeks.patientId, p.id))
      .orderBy(asc(schema.weeks.weekNumber));
    const med = await db
      .select()
      .from(schema.media)
      .where(eq(schema.media.patientId, p.id))
      .orderBy(asc(schema.media.id));
    const sess = await db
      .select()
      .from(schema.treatmentSessions)
      .where(eq(schema.treatmentSessions.patientId, p.id));
    data.push({
      patient: {
        name: p.name, phone: p.phone, age: p.age, gender: p.gender,
        condition: p.condition, diagnosis: p.diagnosis, photoBlobKey: p.photoBlobKey,
      },
      sections: secs.map((s) => ({ kind: s.kind, text: s.text })),
      weeks: wks.map((w) => ({
        weekNumber: w.weekNumber, startDate: w.startDate,
        exercises: w.exercises, outcomes: w.outcomes, goals: w.goals,
      })),
      media: med.map((m) => ({
        targetKind: m.targetKind, sectionKind: m.sectionKind,
        weekNumber:
          m.weekId != null
            ? (wks.find((w) => w.id === m.weekId)?.weekNumber ?? null)
            : null,
        mediaType: m.mediaType, name: m.name, blobKey: m.blobKey, mimeType: m.mimeType,
      })),
      sessions: sess.map((s) => ({ date: s.date, note: s.note })),
    });
  }
  return JSON.stringify({ version: 1, doctorId: doctor.id, patients: data });
}

async function pruneBackups(ctx: Ctx, db: DB, userId: number) {
  const rows = await db
    .select({ id: schema.backups.id, blobKey: schema.backups.blobKey })
    .from(schema.backups)
    .where(eq(schema.backups.userId, userId))
    .orderBy(desc(schema.backups.id));
  const extra = rows.slice(10);
  if (extra.length > 0) {
    for (const row of extra) {
      if (row.blobKey) {
        try {
          await ctx.blobs.delete(row.blobKey);
        } catch {
          // Blob already gone — pruning the row still proceeds.
        }
      }
    }
    await db
      .delete(schema.backups)
      .where(inArray(schema.backups.id, extra.map((r) => r.id)));
  }
}

// The snapshot JSON is stored in blob storage, NOT in the live database:
// the backups row keeps only metadata and the snapshot's SHA-256, so the
// backups survive even if the live database is damaged, and a restore can
// prove the file it is handed is exactly the backup that was saved.
async function createBackup(ctx: Ctx, db: DB, user: UserRow, kind: "manual" | "auto") {
  const snapshot = await buildSnapshot(db, user);
  let patientCount = 0;
  try {
    const parsed = JSON.parse(snapshot) as { patients?: unknown[] };
    patientCount = Array.isArray(parsed.patients) ? parsed.patients.length : 0;
  } catch {
    patientCount = 0;
  }
  const blobKey = `backups/${user.id}/${randomHex(10)}.json`;
  await ctx.blobs.put(blobKey, snapshot, { contentType: "application/json" });
  const inserted = await db
    .insert(schema.backups)
    .values({
      userId: user.id, kind, snapshot: "", blobKey,
      snapshotHash: await sha256Hex(snapshot),
      patientCount, sizeBytes: snapshot.length,
    })
    .returning({ id: schema.backups.id });
  await db
    .update(schema.users)
    .set({ lastBackupAt: new Date() })
    .where(eq(schema.users.id, user.id));
  await pruneBackups(ctx, db, user.id);
  return inserted[0]?.id ?? 0;
}

// ---------- actions ----------

export const Actions = {
  getBootstrap: defineAction({
    description: "Reports whether the Admin account has been set up yet.",
    request: z.object({}),
    response: z.object({ adminExists: z.boolean() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.role, "admin"))
        .limit(1);
      return { adminExists: rows.length > 0 };
    },
  }),

  getEmailOtpStatus: defineAction({
    description:
      "Reports whether email delivery of login codes is switched on (a Brevo API key is set on the server).",
    request: z.object({}),
    response: z.object({ emailOtpEnabled: z.boolean() }),
    privileged: [privileged.emailOtpStatus],
    async handler(ctx) {
      const status = await ctx
        .executePrivileged(privileged.emailOtpStatus, {})
        .catch(() => ({ configured: false, fromEmail: "" }));
      return { emailOtpEnabled: status.configured };
    },
  }),

  requestSignupCode: defineAction({
    description:
      "Step 1 of sign up (Name, Phone, Email): validates the details and issues a 6-digit code — emailed to the user; shown in the on-screen test box only when the email cannot be sent.",
    request: z.object({
      role: z.enum(["admin", "doctor", "patient"]),
      name: z.string().trim().min(2, "Enter the full name.").max(80, "That name is too long."),
      phone: phoneField,
      email: z.string().trim().max(120).default(""),
    }),
    response: otpIssuedShape.extend({ message: z.string() }),
    privileged: [privileged.sendOtpEmail],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const phone = normalizePhone(args.phone);
      if (args.role === "admin") {
        const admins = await db
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(eq(schema.users.role, "admin"))
          .limit(1);
        if (admins.length > 0) {
          await logAttempt(db, {
            phone, event: "signup_code", success: false,
            detail: "Admin sign up refused — Admin account already set up",
          });
          throw new Error("The Admin account is already set up.");
        }
      }
      if (args.role === "doctor" && !args.email.includes("@")) {
        await logAttempt(db, {
          phone, event: "signup_code", success: false,
          detail: "Doctor sign up refused — valid email required",
        });
        throw new Error("Doctors need a valid email address to sign up.");
      }
      const existing = await findUserByPhone(db, phone);
      if (existing) {
        await logAttempt(db, {
          phone, userId: existing.id, event: "signup_code",
          success: false, detail: "Phone number already registered",
        });
        throw new Error(
          "This phone number is already registered. Please log in instead.",
        );
      }
      if (args.role === "patient") {
        // A patient may join only if a doctor has already added them, and
        // BOTH the name and the phone number must match the doctor's
        // record: the phone in canonical form, the name compared without
        // case or extra spaces. The two checks are separate on purpose:
        // the refusal names the exact field that does not match, and the
        // sign-up form shows that message under that field.
        const wantedName = args.name.trim().replace(/\s+/g, " ").toLowerCase();
        const patientRows = await db
          .select({ phone: schema.patients.phone, name: schema.patients.name })
          .from(schema.patients);
        const phoneRows = patientRows.filter(
          (p) => p.phone !== "" && normalizePhone(p.phone) === phone,
        );
        if (phoneRows.length === 0) {
          await logAttempt(db, {
            phone, event: "signup_code", success: false,
            detail: "Patient sign up refused — phone number does not match any doctor's record",
          });
          throw new Error("Your phone number doesn't match.");
        }
        const nameMatched = phoneRows.some(
          (p) => p.name.trim().replace(/\s+/g, " ").toLowerCase() === wantedName,
        );
        if (!nameMatched) {
          await logAttempt(db, {
            phone, event: "signup_code", success: false,
            detail: "Patient sign up refused — name does not match the doctor's record for this phone number",
          });
          throw new Error("Your name doesn't match.");
        }
      }
      const code = await issueOtp(db, {
        phone, purpose: "signup", pendingName: args.name,
        pendingEmail: args.email, pendingRole: args.role,
      });
      const emailed = await deliverOtpByEmail(ctx, {
        email: args.email, code, purpose: "signup",
      });
      await logAttempt(db, {
        phone, event: "signup_code", success: true,
        detail: `Code issued for ${args.role} sign up${emailed ? "; emailed" : ""}`,
      });
      return {
        ...otpIssued(code, emailed, args.email),
        message:
          "Your code is valid for 2 minutes and can be used once.",
      };
    },
  }),

  completeSignup: defineAction({
    description:
      "Final sign-up step: verifies the code and sets the PIN. Doctor accounts start as Pending until the Admin approves them.",
    request: z.object({
      phone: phoneField,
      code: codeField,
      pin: pinField,
    }),
    response: z.object({ status: z.string(), message: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const phone = normalizePhone(args.phone);
      let otp;
      try {
        otp = await verifyOtp(db, phone, "signup", args.code);
      } catch (e) {
        await logAttempt(db, {
          phone, event: "signup_verify", success: false,
          detail: e instanceof Error ? e.message : "Wrong code",
        });
        throw e;
      }
      const duplicate = await findUserByPhone(db, phone);
      if (duplicate) {
        await logAttempt(db, {
          phone, userId: duplicate.id, event: "signup_complete", success: false,
          detail: "Sign up refused at final step — phone already registered",
        });
        throw new Error(
          "This phone number is already registered. Please log in instead.",
        );
      }
      const role = otp.pendingRole ?? "doctor";
      const inserted = await db
        .insert(schema.users)
        .values({
          role,
          name: otp.pendingName ?? "",
          phone,
          email: otp.pendingEmail ?? "",
          pinHash: await hashSecret(args.pin),
          status: role === "doctor" ? "pending" : "active",
          duration: "lifetime",
        })
        .returning({ id: schema.users.id });
      const userId = inserted[0]?.id ?? null;
      await logAttempt(db, {
        phone, userId, event: "signup_complete", success: true,
        detail: role === "doctor"
          ? "Sign up request received — doctor account created (Pending)"
          : `Sign up request received — ${role} account created`,
      });
      if (role === "doctor") {
        return {
          status: "pending",
          message:
            "Account created. It is Pending — the Admin must approve it before you can log in.",
        };
      }
      return {
        status: "active",
        message: "Account created. You can log in now with your phone number and PIN.",
      };
    },
  }),

  loginStart: defineAction({
    description:
      "Login step 1: checks phone + PIN, then issues the 6-digit login code — emailed to the user; shown in the test box only when the email cannot be sent. Three wrong tries lock the account for 15 minutes.",
    request: z.object({ phone: phoneField, pin: pinField }),
    response: otpIssuedShape,
    privileged: [privileged.sendOtpEmail],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const phone = normalizePhone(args.phone);
      const user = await findUserByPhone(db, phone);
      if (!user) {
        await logAttempt(db, {
          phone, event: "login_pin", success: false,
          detail: "No account with this phone number",
        });
        throw new Error(
          "Phone number doesn't match — no account is registered with this number. Check the number, or sign up first.",
        );
      }
      const locked = lockMessage(user);
      if (locked) {
        await logAttempt(db, {
          phone, userId: user.id, event: "login_pin",
          success: false, detail: "Account locked",
        });
        throw new Error(locked);
      }
      if (user.status === "pending") {
        await logAttempt(db, {
          phone, userId: user.id, event: "login_pin", success: false,
          detail: "Login refused — account still Pending",
        });
        throw new Error(
          "Your account is still Pending. The Admin must approve it before you can log in.",
        );
      }
      if (user.status === "blocked") {
        await logAttempt(db, {
          phone, userId: user.id, event: "login_pin", success: false,
          detail: "Login refused — account blocked",
        });
        throw new Error("Your account has been blocked. Please contact the Admin.");
      }
      if (user.status === "rejected") {
        await logAttempt(db, {
          phone, userId: user.id, event: "login_pin", success: false,
          detail: "Login refused — sign up not approved",
        });
        throw new Error("Your sign-up was not approved. Please contact the Admin.");
      }
      if (user.expiresAt && user.expiresAt.getTime() < Date.now()) {
        await logAttempt(db, {
          phone, userId: user.id, event: "login_pin", success: false,
          detail: "Login refused — account duration ended",
        });
        throw new Error("Your account duration has ended. Please contact the Admin.");
      }
      if (!(await verifySecret(args.pin, user.pinHash))) {
        const message = await registerFailure(db, user);
        const nowLocked = message.startsWith("Too many wrong tries");
        await logAttempt(db, {
          phone, userId: user.id,
          event: nowLocked ? "account_locked" : "login_pin",
          success: false, detail: message,
        });
        throw new Error(message);
      }
      await resetFailures(db, user.id);
      const code = await issueOtp(db, { phone, purpose: "login" });
      const emailed = await deliverOtpByEmail(ctx, {
        email: user.email, code, purpose: "login",
      });
      await logAttempt(db, {
        phone, userId: user.id, event: "login_pin",
        success: true,
        detail: `PIN accepted, code issued${emailed ? "; emailed" : ""}`,
      });
      return otpIssued(code, emailed, user.email);
    },
  }),

  loginVerify: defineAction({
    description:
      "Login step 2: verifies the login code and creates the server session, opening a 1-hour PIN-free window. Reopening the app after that hour asks only for the PIN (unlockWithPin), never a new code; the session itself ends after 30 days, on Lock/Logout, or when the account's duration ends.",
    request: z.object({ phone: phoneField, code: codeField }),
    response: z.object({ token: z.string(), user: userShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const phone = normalizePhone(args.phone);
      const user = await findUserByPhone(db, phone);
      if (!user) {
        await logAttempt(db, {
          phone, event: "login_code", success: false,
          detail: "No account with this phone number",
        });
        throw new Error(
          "Phone number doesn't match — no account is registered with this number. Check the number, or sign up first.",
        );
      }
      const locked = lockMessage(user);
      if (locked) {
        await logAttempt(db, {
          phone, userId: user.id, event: "login_code", success: false,
          detail: "Account locked",
        });
        throw new Error(locked);
      }
      if (user.status !== "active") {
        await logAttempt(db, {
          phone, userId: user.id, event: "login_code", success: false,
          detail: `Login refused — account ${user.status}`,
        });
        throw new Error(
          user.status === "pending"
            ? "Your account is still Pending — waiting for Admin approval. You can log in once the Admin approves it."
            : user.status === "blocked"
              ? "Your account has been blocked. Please contact the Admin."
              : "Your sign-up was not approved. Please contact the Admin.",
        );
      }
      if (user.expiresAt && user.expiresAt.getTime() < Date.now()) {
        await logAttempt(db, {
          phone, userId: user.id, event: "login_code", success: false,
          detail: "Login refused — account duration ended",
        });
        throw new Error("Your account duration has ended. Please contact the Admin.");
      }
      try {
        await verifyOtp(db, phone, "login", args.code);
      } catch (e) {
        const message = await registerFailure(db, user);
        const nowLocked = message.startsWith("Too many wrong tries");
        await logAttempt(db, {
          phone, userId: user.id,
          event: nowLocked ? "account_locked" : "login_code",
          success: false,
          detail: nowLocked
            ? message
            : e instanceof Error ? e.message : "Wrong code",
        });
        throw new Error(
          user.failedAttempts + 1 >= 3
            ? message
            : e instanceof Error
              ? e.message
              : "That code is not correct.",
        );
      }
      await resetFailures(db, user.id);
      const token = randomHex(32);
      await db.insert(schema.sessions).values({ token, userId: user.id });
      await logAttempt(db, {
        phone, userId: user.id, event: "login", success: true,
        detail: "Logged in",
      });
      await logAttempt(db, {
        phone, userId: user.id, event: "otp_verified", success: true,
        detail: "Login OTP verified",
      });
      return { token, user: publicUser(user, await photoUrl(ctx, user.photoBlobKey)) };
    },
  }),

  requestPasswordResetCode: defineAction({
    description:
      "Forgot Password step 1: checks the phone number belongs to an active account, then issues a 6-digit reset code — emailed to the user; shown in the test box only when the email cannot be sent. Pending and blocked accounts cannot reset — they must contact the Admin.",
    request: z.object({ phone: phoneField }),
    response: otpIssuedShape,
    privileged: [privileged.sendOtpEmail],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const phone = normalizePhone(args.phone);
      const user = await findUserByPhone(db, phone);
      if (!user) {
        await logAttempt(db, {
          phone, event: "forgot_pin_code", success: false,
          detail: "Forgot PIN — no account with this phone number",
        });
        throw new Error(
          "No account is registered with this phone number. Check the number, or sign up first.",
        );
      }
      const locked = lockMessage(user);
      if (locked) {
        await logAttempt(db, {
          phone, userId: user.id, event: "forgot_pin_code",
          success: false, detail: "Forgot PIN — account locked",
        });
        throw new Error(locked);
      }
      if (user.status === "pending") {
        await logAttempt(db, {
          phone, userId: user.id, event: "forgot_pin_code",
          success: false, detail: "Forgot PIN — account still Pending",
        });
        throw new Error(
          "Your account is still Pending — PIN reset is not available yet. Please contact the Admin.",
        );
      }
      if (user.status === "blocked" || user.status === "rejected") {
        await logAttempt(db, {
          phone, userId: user.id, event: "forgot_pin_code",
          success: false, detail: "Forgot PIN — account blocked",
        });
        throw new Error(
          "Your account has been blocked, so the PIN cannot be reset. Please contact the Admin.",
        );
      }
      if (user.expiresAt && user.expiresAt.getTime() < Date.now()) {
        await logAttempt(db, {
          phone, userId: user.id, event: "forgot_pin_code",
          success: false, detail: "Forgot PIN — account duration ended",
        });
        throw new Error("Your account duration has ended. Please contact the Admin.");
      }
      const code = await issueOtp(db, { phone, purpose: "forgot_pin" });
      const emailed = await deliverOtpByEmail(ctx, {
        email: user.email, code, purpose: "forgot_pin",
      });
      await logAttempt(db, {
        phone, userId: user.id, event: "forgot_pin_code",
        success: true,
        detail: `Forgot PIN code issued${emailed ? "; emailed" : ""}`,
      });
      return otpIssued(code, emailed, user.email);
    },
  }),

  resetPinWithCode: defineAction({
    description:
      "Forgot Password step 2: verifies the reset code and saves the new PIN. Three wrong codes lock the account for 15 minutes. The old PIN keeps working until the new PIN is saved; a successful reset ends all sessions.",
    request: z.object({ phone: phoneField, code: codeField, newPin: pinField }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const phone = normalizePhone(args.phone);
      const user = await findUserByPhone(db, phone);
      if (!user) {
        await logAttempt(db, {
          phone, event: "forgot_pin_verify", success: false,
          detail: "Forgot PIN reset — no account with this phone number",
        });
        throw new Error("No account is registered with this phone number.");
      }
      const locked = lockMessage(user);
      if (locked) {
        await logAttempt(db, {
          phone, userId: user.id, event: "forgot_pin_verify", success: false,
          detail: "Forgot PIN reset — account locked",
        });
        throw new Error(locked);
      }
      if (user.status !== "active") {
        await logAttempt(db, {
          phone, userId: user.id, event: "forgot_pin_verify", success: false,
          detail: `Forgot PIN reset refused — account ${user.status}`,
        });
        throw new Error(
          user.status === "pending"
            ? "Your account is still Pending — waiting for Admin approval. The PIN cannot be reset yet; please contact the Admin."
            : user.status === "blocked"
              ? "Your account has been blocked, so the PIN cannot be reset. Please contact the Admin."
              : "Your sign-up was not approved, so the PIN cannot be reset. Please contact the Admin.",
        );
      }
      try {
        await verifyOtp(db, phone, "forgot_pin", args.code);
      } catch (e) {
        const message = await registerFailure(db, user);
        const nowLocked = message.startsWith("Too many wrong tries");
        await logAttempt(db, {
          phone, userId: user.id,
          event: nowLocked ? "account_locked" : "forgot_pin_verify",
          success: false,
          detail: nowLocked
            ? `Forgot PIN — ${message}`
            : e instanceof Error ? e.message : "Wrong code",
        });
        throw new Error(
          nowLocked ? message : e instanceof Error ? e.message : "That code is not correct.",
        );
      }
      await resetFailures(db, user.id);
      await db
        .update(schema.users)
        .set({ pinHash: await hashSecret(args.newPin) })
        .where(eq(schema.users.id, user.id));
      await db.delete(schema.sessions).where(eq(schema.sessions.userId, user.id));
      await logAttempt(db, {
        phone, userId: user.id, event: "forgot_pin_reset",
        success: true, detail: "PIN reset with code; sessions ended",
      });
      await logAttempt(db, {
        phone, userId: user.id, event: "otp_verified",
        success: true, detail: "Forgot PIN OTP verified",
      });
      return { ok: true };
    },
  }),

  me: defineAction({
    description:
      "Returns the logged-in user's profile and settings for a session token, plus pinRequired: true when the session's 1-hour PIN-free window has passed, so the app can show its PIN-only screen on open. The window is checked only when the app opens — a session already in use is never interrupted.",
    request: z.object({ token: tokenField }),
    response: z.object({ user: userShape, pinRequired: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(ctx, args.token);
      return {
        user: publicUser(user, await photoUrl(ctx, user.photoBlobKey)),
        pinRequired: await sessionWindowExpired(db, args.token),
      };
    },
  }),

  logout: defineAction({
    description: "Logs out: deletes the server session for this token and records the logout in the activity log.",
    request: z.object({ token: tokenField }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const sessionRows = await db
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.token, args.token))
        .limit(1);
      await db.delete(schema.sessions).where(eq(schema.sessions.token, args.token));
      const session = sessionRows[0];
      if (session) {
        const userRows = await db
          .select()
          .from(schema.users)
          .where(eq(schema.users.id, session.userId))
          .limit(1);
        const user = userRows[0];
        if (user) {
          await logAttempt(db, {
            phone: user.phone, userId: user.id, event: "logout",
            success: true, detail: "Logged out",
          });
        }
      }
      return { ok: true };
    },
  }),

  unlockWithPin: defineAction({
    description: "Unlocks the PIN-only screen (manual lock, or the app reopened after the session's 1-hour window) by checking the account PIN — no phone number and no code are asked. A correct PIN re-stamps the session, starting a fresh 1-hour window. Wrong PINs count toward the same 3-strike 15-minute account lock as login.",
    request: z.object({ token: tokenField, pin: pinField }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(ctx, args.token);
      const locked = lockMessage(user);
      if (locked) {
        await logAttempt(db, {
          phone: user.phone, userId: user.id, event: "unlock",
          success: false, detail: "Unlock refused — account locked",
        });
        throw new Error(locked);
      }
      if (!(await verifySecret(args.pin, user.pinHash))) {
        // Lock-screen guesses are real PIN guesses: they share the login
        // strike counter, so three wrong tries lock the account.
        const message = await registerFailure(db, user);
        const nowLocked = message.startsWith("Too many wrong tries");
        await logAttempt(db, {
          phone: user.phone, userId: user.id,
          event: nowLocked ? "account_locked" : "unlock",
          success: false,
          detail: nowLocked ? message : "Wrong PIN on the lock screen",
        });
        throw new Error(message);
      }
      await resetFailures(db, user.id);
      // A correct PIN starts a fresh 1-hour PIN-free window.
      await db
        .update(schema.sessions)
        .set({ createdAt: new Date() })
        .where(eq(schema.sessions.token, args.token));
      await logAttempt(db, {
        phone: user.phone, userId: user.id, event: "unlock",
        success: true, detail: "Screen unlocked",
      });
      return { ok: true };
    },
  }),

  updateProfile: defineAction({
    description: "Updates the logged-in user's name, email and (for doctors) qualification, clinic, timings and bio.",
    request: z.object({
      token: tokenField,
      name: z.string().trim().min(2, "Enter the full name.").max(80, "That name is too long."),
      email: z.string().trim().max(120).default(""),
      qualification: z.string().trim().max(120).default(""),
      clinic: z.string().trim().max(120).default(""),
      timings: z.string().trim().max(120).default(""),
      bio: z.string().trim().max(1000).default(""),
    }),
    response: z.object({ user: userShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(ctx, args.token);
      // Qualification, clinic, timings and bio are doctor-only fields:
      // patients and the Admin keep whatever is already stored (normally
      // nothing) and can never set them through this action.
      const doctorFields =
        user.role === "doctor"
          ? {
              qualification: args.qualification, clinic: args.clinic,
              timings: args.timings, bio: args.bio,
            }
          : {};
      await db
        .update(schema.users)
        .set({ name: args.name, email: args.email, ...doctorFields })
        .where(eq(schema.users.id, user.id));
      const fresh = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, user.id))
        .limit(1);
      const row = fresh[0] ?? user;
      return { user: publicUser(row, await photoUrl(ctx, row.photoBlobKey)) };
    },
  }),

  setMyPhoto: defineAction({
    description: "Sets the logged-in user's profile photo. Pictures only.",
    request: z.object({
      token: tokenField,
      dataBase64: z.string().min(10),
      mimeType: z.string().max(60),
    }),
    response: z.object({ photoUrl: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(ctx, args.token);
      if (!args.mimeType.startsWith("image/")) {
        throw new Error("Profile photos can only be pictures, not videos.");
      }
      const key = `profiles/${user.id}/${randomHex(8)}`;
      await ctx.blobs.put(key, Buffer.from(args.dataBase64, "base64"), {
        contentType: args.mimeType,
      });
      await db
        .update(schema.users)
        .set({ photoBlobKey: key })
        .where(eq(schema.users.id, user.id));
      ctx.invalidateQueries();
      return { photoUrl: await photoUrl(ctx, key) };
    },
  }),

  deleteMyPhoto: defineAction({
    description: "Deletes the logged-in user's own profile photo.",
    request: z.object({ token: tokenField }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(ctx, args.token);
      if (user.photoBlobKey) {
        try {
          await ctx.blobs.delete(user.photoBlobKey);
        } catch {
          // Blob already gone — clearing the reference still proceeds.
        }
      }
      await db
        .update(schema.users)
        .set({ photoBlobKey: null })
        .where(eq(schema.users.id, user.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  updateSettings: defineAction({
    description: "Saves the user's language, Dark/Light appearance mode and automatic backup frequency. The mode is stored on the account so it follows the user to any device.",
    request: z.object({
      token: tokenField,
      language: z.string().min(2).max(10).optional(),
      mode: z.enum(["light", "dark"]).optional(),
      backupFrequency: z.enum(["daily", "weekly", "monthly"]).optional(),
    }),
    response: z.object({ user: userShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(ctx, args.token);
      const patch: Partial<UserRow> = {};
      if (args.language !== undefined) patch.language = args.language;
      if (args.mode !== undefined) patch.mode = args.mode;
      if (args.backupFrequency !== undefined) patch.backupFrequency = args.backupFrequency;
      if (Object.keys(patch).length > 0) {
        await db.update(schema.users).set(patch).where(eq(schema.users.id, user.id));
      }
      const fresh = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, user.id))
        .limit(1);
      const row = fresh[0] ?? user;
      return { user: publicUser(row, await photoUrl(ctx, row.photoBlobKey)) };
    },
  }),

  requestChangePinCode: defineAction({
    description: "Issues a code — emailed when possible, shown in the test box only when the email cannot be sent — so the logged-in user can change their PIN.",
    request: z.object({ token: tokenField }),
    response: otpIssuedShape,
    privileged: [privileged.sendOtpEmail],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(ctx, args.token);
      const code = await issueOtp(db, { phone: user.phone, purpose: "change_pin" });
      const emailed = await deliverOtpByEmail(ctx, {
        email: user.email, code, purpose: "change_pin",
      });
      await logAttempt(db, {
        phone: user.phone, userId: user.id, event: "change_pin_code",
        success: true,
        detail: `Change PIN code issued${emailed ? "; emailed" : ""}`,
      });
      return otpIssued(code, emailed, user.email);
    },
  }),

  changePin: defineAction({
    description: "Changes the PIN after code verification and ends all sessions, so the user logs in again with the new PIN. A wrong code is recorded in the activity log and changes nothing.",
    request: z.object({ token: tokenField, code: codeField, newPin: pinField }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(ctx, args.token);
      try {
        await verifyOtp(db, user.phone, "change_pin", args.code);
      } catch (e) {
        await logAttempt(db, {
          phone: user.phone, userId: user.id, event: "change_pin",
          success: false,
          detail: `Change PIN refused — ${e instanceof Error ? e.message : "Wrong code"}`,
        });
        throw e;
      }
      await db
        .update(schema.users)
        .set({ pinHash: await hashSecret(args.newPin) })
        .where(eq(schema.users.id, user.id));
      await db.delete(schema.sessions).where(eq(schema.sessions.userId, user.id));
      await logAttempt(db, {
        phone: user.phone, userId: user.id, event: "change_pin",
        success: true, detail: "PIN changed; sessions ended",
      });
      return { ok: true };
    },
  }),

  getDoctorHome: defineAction({
    description: "Doctor's Home tab: patient count, session total, recent patients.",
    request: z.object({ token: tokenField }),
    response: z.object({
      patientCount: z.number(),
      recentPatients: z.array(
        z.object({
          id: z.number(), name: z.string(), condition: z.string(),
          photoUrl: z.string().nullable(),
        }),
      ),
      sessionCount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      const patientRows = await db
        .select()
        .from(schema.patients)
        .where(eq(schema.patients.doctorId, doctor.id))
        .orderBy(desc(schema.patients.id));
      const sess = await db
        .select({ id: schema.treatmentSessions.id })
        .from(schema.treatmentSessions)
        .where(eq(schema.treatmentSessions.doctorId, doctor.id));
      const recent = [];
      for (const p of patientRows.slice(0, 5)) {
        recent.push({
          id: p.id, name: p.name, condition: p.condition,
          photoUrl: await photoUrl(ctx, p.photoBlobKey),
        });
      }
      return {
        patientCount: patientRows.length,
        recentPatients: recent,
        sessionCount: sess.length,
      };
    },
  }),

  listPatients: defineAction({
    description: "Lists the logged-in doctor's own patients, newest first.",
    request: z.object({ token: tokenField }),
    response: z.object({
      patients: z.array(
        z.object({
          id: z.number(), name: z.string(), phone: z.string(),
          age: z.number().nullable(), gender: z.string(), condition: z.string(),
          diagnosis: z.string(),
          photoUrl: z.string().nullable(), weekCount: z.number(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      const rows = await db
        .select()
        .from(schema.patients)
        .where(eq(schema.patients.doctorId, doctor.id))
        .orderBy(desc(schema.patients.id));
      const out = [];
      for (const p of rows) {
        const wks = await db
          .select({ id: schema.weeks.id })
          .from(schema.weeks)
          .where(eq(schema.weeks.patientId, p.id));
        out.push({
          id: p.id, name: p.name, phone: p.phone, age: p.age ?? null,
          gender: p.gender, condition: p.condition, diagnosis: p.diagnosis,
          photoUrl: await photoUrl(ctx, p.photoBlobKey),
          weekCount: wks.length, createdAt: p.createdAt.toISOString(),
        });
      }
      return { patients: out };
    },
  }),

  addPatient: defineAction({
    description: "Adds a new patient to the logged-in doctor's list, with the three empty record sections created.",
    request: z.object({
      token: tokenField,
      name: z.string().trim().min(2, "Enter the full name.").max(80, "That name is too long."),
      phone: z.string().trim().max(20).default(""),
      age: z.number().int().min(0).max(120).nullable().default(null),
      gender: z.string().trim().max(20).default(""),
      condition: z.string().trim().max(200).default(""),
      diagnosis: z.string().trim().max(200).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      if (args.phone !== "" && args.phone.replace(/\D/g, "").length < 7) {
        throw new Error(
          "That phone number looks too short — enter the patient's full number, or leave the phone field empty.",
        );
      }
      const inserted = await db
        .insert(schema.patients)
        .values({
          doctorId: doctor.id, name: args.name,
          phone: args.phone === "" ? "" : normalizePhone(args.phone),
          age: args.age, gender: args.gender, condition: args.condition,
          diagnosis: args.diagnosis,
        })
        .returning({ id: schema.patients.id });
      const id = inserted[0]?.id;
      if (!id) throw new Error("Could not add the patient. Please try again — if it keeps happening, contact the Admin.");
      for (const kind of ["documentation", "history", "assessment"] as const) {
        await db.insert(schema.sections).values({ patientId: id, kind, text: "" });
      }
      ctx.invalidateQueries();
      return { id };
    },
  }),

  updatePatient: defineAction({
    description: "Edits a patient's basic details (doctor's own patients only).",
    request: z.object({
      token: tokenField,
      patientId: z.number().int().positive(),
      name: z.string().trim().min(2, "Enter the full name.").max(80, "That name is too long."),
      phone: z.string().trim().max(20).default(""),
      age: z.number().int().min(0).max(120).nullable().default(null),
      gender: z.string().trim().max(20).default(""),
      condition: z.string().trim().max(200).default(""),
      diagnosis: z.string().trim().max(200).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      await ownPatient(db, doctor, args.patientId);
      if (args.phone !== "" && args.phone.replace(/\D/g, "").length < 7) {
        throw new Error(
          "That phone number looks too short — enter the patient's full number, or leave the phone field empty.",
        );
      }
      await db
        .update(schema.patients)
        .set({
          name: args.name,
          phone: args.phone === "" ? "" : normalizePhone(args.phone),
          age: args.age,
          gender: args.gender, condition: args.condition,
          diagnosis: args.diagnosis,
        })
        .where(eq(schema.patients.id, args.patientId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setPatientPhoto: defineAction({
    description: "Sets a patient's photo (doctor's own patients only). Pictures only.",
    request: z.object({
      token: tokenField,
      patientId: z.number().int().positive(),
      dataBase64: z.string().min(10),
      mimeType: z.string().max(60),
    }),
    response: z.object({ photoUrl: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      await ownPatient(db, doctor, args.patientId);
      if (!args.mimeType.startsWith("image/")) {
        throw new Error("Patient photos can only be pictures, not videos.");
      }
      const key = `patients/${args.patientId}/${randomHex(8)}`;
      await ctx.blobs.put(key, Buffer.from(args.dataBase64, "base64"), {
        contentType: args.mimeType,
      });
      await db
        .update(schema.patients)
        .set({ photoBlobKey: key })
        .where(eq(schema.patients.id, args.patientId));
      ctx.invalidateQueries();
      return { photoUrl: await photoUrl(ctx, key) };
    },
  }),

  deletePatientPhoto: defineAction({
    description: "Deletes a patient's photo (doctor's own patients only).",
    request: z.object({
      token: tokenField,
      patientId: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      const patient = await ownPatient(db, doctor, args.patientId);
      if (patient.photoBlobKey) {
        try {
          await ctx.blobs.delete(patient.photoBlobKey);
        } catch {
          // Blob already gone — clearing the reference still proceeds.
        }
      }
      await db
        .update(schema.patients)
        .set({ photoBlobKey: null })
        .where(eq(schema.patients.id, args.patientId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  requestDeletePatientCode: defineAction({
    description: "Issues a code — emailed when possible, shown in the test box only when the email cannot be sent — that must be entered before a patient record can be deleted, so one mistaken tap cannot remove it.",
    request: z.object({ token: tokenField, patientId: z.number().int().positive() }),
    response: otpIssuedShape,
    privileged: [privileged.sendOtpEmail],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      await ownPatient(db, doctor, args.patientId);
      const code = await issueOtp(db, { phone: doctor.phone, purpose: "delete_patient" });
      const emailed = await deliverOtpByEmail(ctx, {
        email: doctor.email, code, purpose: "delete_patient",
      });
      return otpIssued(code, emailed, doctor.email);
    },
  }),

  deletePatient: defineAction({
    description: "Deletes a patient and their whole record after the delete code is verified.",
    request: z.object({
      token: tokenField,
      patientId: z.number().int().positive(),
      code: codeField,
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      await ownPatient(db, doctor, args.patientId);
      try {
        await verifyOtp(db, doctor.phone, "delete_patient", args.code);
      } catch (e) {
        await logAttempt(db, {
          phone: doctor.phone, userId: doctor.id, event: "delete_patient_otp",
          success: false,
          detail: `Delete OTP wrong — patient NOT deleted. ${e instanceof Error ? e.message : ""}`,
        });
        throw e;
      }
      const med = await db
        .select()
        .from(schema.media)
        .where(eq(schema.media.patientId, args.patientId));
      for (const m of med) {
        try {
          await ctx.blobs.delete(m.blobKey);
        } catch {
          // Blob already gone — the record delete still proceeds.
        }
      }
      await db.delete(schema.media).where(eq(schema.media.patientId, args.patientId));
      await db.delete(schema.weeks).where(eq(schema.weeks.patientId, args.patientId));
      await db.delete(schema.sections).where(eq(schema.sections.patientId, args.patientId));
      await db.delete(schema.treatmentSessions).where(eq(schema.treatmentSessions.patientId, args.patientId));
      await db.delete(schema.patients).where(eq(schema.patients.id, args.patientId));
      await logAttempt(db, {
        phone: doctor.phone, userId: doctor.id, event: "delete_patient",
        success: true,
        detail: `Patient record #${args.patientId} deleted after OTP confirmation`,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getPatientRecord: defineAction({
    description:
      "Returns one full patient record in the fixed order (Documentation, History, Assessment Plan, Treatment Plan weeks). Doctors see their own patients only; patients see their own record with current/upcoming weeks and only the doctor's name.",
    request: z.object({ token: tokenField, patientId: z.number().int().positive() }),
    response: recordShape,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(ctx, args.token);
      if (user.role === "doctor") {
        const patient = await ownPatient(db, user, args.patientId);
        return buildRecord(ctx, patient, user.name, false);
      }
      if (user.role === "patient") {
        const rows = await db
          .select()
          .from(schema.patients)
          .where(eq(schema.patients.id, args.patientId))
          .limit(1);
        const patient = rows[0];
        if (
          !patient ||
          patient.phone === "" ||
          normalizePhone(patient.phone) !== normalizePhone(user.phone)
        ) {
          throw new Error("You can only open your own record.");
        }
        const doctorRows = await db
          .select()
          .from(schema.users)
          .where(eq(schema.users.id, patient.doctorId))
          .limit(1);
        return buildRecord(ctx, patient, doctorRows[0]?.name ?? "Your doctor", true);
      }
      throw new Error("The Admin does not open patient records.");
    },
  }),

  getMyRecord: defineAction({
    description: "Returns the logged-in patient's own record (current and upcoming weeks only, doctor's name only).",
    request: z.object({ token: tokenField }),
    response: z.object({ record: recordShape.nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(ctx, args.token);
      if (user.role !== "patient") throw new Error("Only patients have a personal record view.");
      const allRows = await db
        .select()
        .from(schema.patients)
        .orderBy(desc(schema.patients.id));
      const patient = allRows.find(
        (p) => p.phone !== "" && normalizePhone(p.phone) === normalizePhone(user.phone),
      );
      if (!patient) return { record: null };
      const doctorRows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, patient.doctorId))
        .limit(1);
      const record = await buildRecord(
        ctx, patient, doctorRows[0]?.name ?? "Your doctor", true,
      );
      return { record };
    },
  }),

  saveSection: defineAction({
    description: "Saves the text of one record section (Documentation, History or Assessment Plan).",
    request: z.object({
      token: tokenField,
      patientId: z.number().int().positive(),
      kind: z.enum(["documentation", "history", "assessment"]),
      text: z.string().max(20000),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      await ownPatient(db, doctor, args.patientId);
      const existing = await db
        .select()
        .from(schema.sections)
        .where(
          and(
            eq(schema.sections.patientId, args.patientId),
            eq(schema.sections.kind, args.kind),
          ),
        )
        .limit(1);
      if (existing[0]) {
        await db
          .update(schema.sections)
          .set({ text: args.text, updatedAt: new Date() })
          .where(eq(schema.sections.id, existing[0].id));
      } else {
        await db.insert(schema.sections).values({
          patientId: args.patientId, kind: args.kind, text: args.text,
        });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addWeek: defineAction({
    description: "Adds the next treatment-plan week (Week 1, 2, 3, …) to a patient record.",
    request: z.object({
      token: tokenField,
      patientId: z.number().int().positive(),
      startDate: z.string().max(10).default(""),
      weekNumber: z.number().int().min(1).max(52).optional(),
      exercises: z.string().max(10000).default(""),
      outcomes: z.string().max(10000).default(""),
      goals: z.string().max(10000).default(""),
    }),
    response: z.object({ id: z.number(), weekNumber: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      await ownPatient(db, doctor, args.patientId);
      const existing = await db
        .select({ weekNumber: schema.weeks.weekNumber })
        .from(schema.weeks)
        .where(eq(schema.weeks.patientId, args.patientId));
      // Weeks are strictly sequential — the new week is always the next
      // number after the highest existing one, so the plan can never end
      // up with a gap (Week 1, Week 3, …) whatever the client sends.
      const weekNumber =
        existing.reduce((max, w) => Math.max(max, w.weekNumber), 0) + 1;
      const inserted = await db
        .insert(schema.weeks)
        .values({
          patientId: args.patientId, weekNumber, startDate: args.startDate,
          exercises: args.exercises, outcomes: args.outcomes, goals: args.goals,
        })
        .returning({ id: schema.weeks.id });
      const id = inserted[0]?.id;
      if (!id) throw new Error("Could not add the week. Please try again — if it keeps happening, contact the Admin.");
      ctx.invalidateQueries();
      return { id, weekNumber };
    },
  }),

  updateWeek: defineAction({
    description: "Saves a treatment week's start date, exercises, outcomes and goals.",
    request: z.object({
      token: tokenField,
      patientId: z.number().int().positive(),
      weekId: z.number().int().positive(),
      weekNumber: z.number().int().min(1).max(52).optional(),
      startDate: z.string().max(10),
      exercises: z.string().max(10000),
      outcomes: z.string().max(10000),
      goals: z.string().max(10000),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      await ownPatient(db, doctor, args.patientId);
      const wk = await db
        .select()
        .from(schema.weeks)
        .where(
          and(eq(schema.weeks.id, args.weekId), eq(schema.weeks.patientId, args.patientId)),
        )
        .limit(1);
      if (!wk[0]) throw new Error("That week does not belong to this patient.");
      // The week number never changes on edit: renumbering could open a
      // gap in the sequence, and weeks are kept strictly 1, 2, 3, …
      await db
        .update(schema.weeks)
        .set({
          startDate: args.startDate, exercises: args.exercises,
          outcomes: args.outcomes, goals: args.goals,
        })
        .where(eq(schema.weeks.id, args.weekId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteWeek: defineAction({
    description: "Removes one treatment week and its media from a patient record.",
    request: z.object({
      token: tokenField,
      patientId: z.number().int().positive(),
      weekId: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      await ownPatient(db, doctor, args.patientId);
      const med = await db
        .select()
        .from(schema.media)
        .where(eq(schema.media.weekId, args.weekId));
      for (const m of med) {
        try {
          await ctx.blobs.delete(m.blobKey);
        } catch {
          // ignore missing blobs
        }
      }
      await db.delete(schema.media).where(eq(schema.media.weekId, args.weekId));
      await db.delete(schema.weeks).where(eq(schema.weeks.id, args.weekId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addMedia: defineAction({
    description:
      "Adds one picture or video to a record section or treatment week. There is no limit on how many pictures or videos a section or week can hold, and no file-size limit.",
    request: z.object({
      token: tokenField,
      patientId: z.number().int().positive(),
      targetKind: z.enum(["section", "week"]),
      sectionKind: z.enum(["documentation", "history", "assessment"]).nullable().default(null),
      weekId: z.number().int().positive().nullable().default(null),
      mediaType: z.enum(["image", "video"]),
      fileName: z.string().trim().max(120).default(""),
      dataBase64: z.string().min(10),
      mimeType: z.string().max(60),
    }),
    response: z.object({ id: z.number(), url: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      await ownPatient(db, doctor, args.patientId);
      if (args.mediaType === "image" && !args.mimeType.startsWith("image/")) {
        throw new Error("That file is not a picture.");
      }
      if (args.mediaType === "video" && !args.mimeType.startsWith("video/")) {
        throw new Error("That file is not a video.");
      }
      const key = `media/${args.patientId}/${randomHex(10)}`;
      await ctx.blobs.put(key, Buffer.from(args.dataBase64, "base64"), {
        contentType: args.mimeType,
      });
      const inserted = await db
        .insert(schema.media)
        .values({
          patientId: args.patientId, targetKind: args.targetKind,
          sectionKind: args.targetKind === "section" ? args.sectionKind : null,
          weekId: args.targetKind === "week" ? args.weekId : null,
          mediaType: args.mediaType, name: args.fileName,
          blobKey: key, mimeType: args.mimeType,
        })
        .returning({ id: schema.media.id });
      const id = inserted[0]?.id;
      if (!id) throw new Error("Could not save the file. Please try again — if it keeps happening, contact the Admin.");
      ctx.invalidateQueries();
      return { id, url: await photoUrl(ctx, key) };
    },
  }),

  deleteMedia: defineAction({
    description: "Deletes one picture or video from a patient record.",
    request: z.object({
      token: tokenField,
      patientId: z.number().int().positive(),
      mediaId: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      await ownPatient(db, doctor, args.patientId);
      const rows = await db
        .select()
        .from(schema.media)
        .where(
          and(
            eq(schema.media.id, args.mediaId),
            eq(schema.media.patientId, args.patientId),
          ),
        )
        .limit(1);
      const m = rows[0];
      if (!m) throw new Error("That file is not part of this record.");
      try {
        await ctx.blobs.delete(m.blobKey);
      } catch {
        // ignore missing blobs
      }
      await db.delete(schema.media).where(eq(schema.media.id, args.mediaId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listPatientExtras: defineAction({
    description: "Lists a patient's treatment sessions for the owning doctor.",
    request: z.object({ token: tokenField, patientId: z.number().int().positive() }),
    response: z.object({
      sessions: z.array(z.object({ id: z.number(), date: z.string(), note: z.string() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      await ownPatient(db, doctor, args.patientId);
      const sess = await db
        .select()
        .from(schema.treatmentSessions)
        .where(eq(schema.treatmentSessions.patientId, args.patientId))
        .orderBy(desc(schema.treatmentSessions.date));
      return {
        sessions: sess.map((x) => ({ id: x.id, date: x.date, note: x.note })),
      };
    },
  }),

  addSession: defineAction({
    description: "Records one treatment session for a patient.",
    request: z.object({
      token: tokenField,
      patientId: z.number().int().positive(),
      date: z.string().min(10).max(10),
      note: z.string().trim().max(500).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      await ownPatient(db, doctor, args.patientId);
      const inserted = await db
        .insert(schema.treatmentSessions)
        .values({ doctorId: doctor.id, patientId: args.patientId, date: args.date, note: args.note })
        .returning({ id: schema.treatmentSessions.id });
      const id = inserted[0]?.id;
      if (!id) throw new Error("Could not save the session. Please try again — if it keeps happening, contact the Admin.");
      ctx.invalidateQueries();
      return { id };
    },
  }),

  deleteSession: defineAction({
    description: "Deletes one treatment session record.",
    request: z.object({
      token: tokenField, patientId: z.number().int().positive(),
      sessionId: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      await ownPatient(db, doctor, args.patientId);
      await db
        .delete(schema.treatmentSessions)
        .where(
          and(
            eq(schema.treatmentSessions.id, args.sessionId),
            eq(schema.treatmentSessions.doctorId, doctor.id),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  backupNow: defineAction({
    description: "Saves a full snapshot of the doctor's data to the cloud now. Only the last 10 backups are kept.",
    request: z.object({ token: tokenField }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      const id = await createBackup(ctx, db, doctor, "manual");
      ctx.invalidateQueries();
      return { id };
    },
  }),

  listBackups: defineAction({
    description: "Lists the doctor's cloud backups, newest first (at most 10 are kept). Snapshot files live in blob storage; the list carries each file's URL so the client can fetch it for a restore.",
    request: z.object({ token: tokenField }),
    response: z.object({
      backups: z.array(
        z.object({
          id: z.number(), kind: z.string(), sizeBytes: z.number(),
          patientCount: z.number(),
          snapshotUrl: z.string().nullable(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(ctx, args.token);
      const rows = await db
        .select({
          id: schema.backups.id, kind: schema.backups.kind,
          sizeBytes: schema.backups.sizeBytes, createdAt: schema.backups.createdAt,
          snapshot: schema.backups.snapshot, blobKey: schema.backups.blobKey,
          patientCount: schema.backups.patientCount,
        })
        .from(schema.backups)
        .where(eq(schema.backups.userId, user.id))
        .orderBy(desc(schema.backups.id));
      const backups = [];
      for (const b of rows) {
        let patientCount = b.patientCount;
        if (patientCount === 0 && b.snapshot !== "") {
          // Legacy row written before patient counts were stored.
          try {
            const parsed = JSON.parse(b.snapshot) as { patients?: unknown[] };
            patientCount = Array.isArray(parsed.patients) ? parsed.patients.length : 0;
          } catch {
            patientCount = 0;
          }
        }
        backups.push({
          id: b.id, kind: b.kind, sizeBytes: b.sizeBytes, patientCount,
          snapshotUrl: b.blobKey ? await photoUrl(ctx, b.blobKey) : null,
          createdAt: b.createdAt.toISOString(),
        });
      }
      return { backups };
    },
  }),

  restoreBackup: defineAction({
    description:
      "Restores a backup snapshot, replacing the doctor's current patients and records. The snapshot file lives in blob storage; the client fetches it and sends it here, and the server applies it only if its SHA-256 matches the hash recorded when the backup was made. The whole replace runs as one database batch, so it either completes or changes nothing. The confirmation text must be exactly RESTORE.",
    request: z.object({
      token: tokenField,
      backupId: z.number().int().positive(),
      confirm: z.string(),
      snapshotJson: z.string().max(25_000_000).optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const doctor = await requireDoctor(ctx, args.token);
      if (args.confirm !== "RESTORE") {
        throw new Error('Type RESTORE (in capitals) to confirm the restore.');
      }
      const rows = await db
        .select()
        .from(schema.backups)
        .where(
          and(eq(schema.backups.id, args.backupId), eq(schema.backups.userId, doctor.id)),
        )
        .limit(1);
      const backup = rows[0];
      if (!backup) throw new Error("That backup does not exist.");
      // Resolve the snapshot text: new backups live in blob storage and
      // arrive from the client, verified against the recorded hash;
      // legacy backups still carry their text in the row itself.
      let snapshotText = backup.snapshot;
      if (backup.blobKey) {
        if (!args.snapshotJson) {
          throw new Error("The backup file could not be loaded. Please try again — if it keeps happening, contact the Admin.");
        }
        if ((await sha256Hex(args.snapshotJson)) !== backup.snapshotHash) {
          throw new Error("That file is not this backup — nothing was restored.");
        }
        snapshotText = args.snapshotJson;
      }
      let parsed: {
        patients: Array<{
          patient: {
            name: string; phone: string; age: number | null; gender: string;
            condition: string; diagnosis?: string; photoBlobKey: string | null;
          };
          sections: Array<{ kind: string; text: string }>;
          weeks: Array<{
            weekNumber: number; startDate: string; exercises: string;
            outcomes: string; goals: string;
          }>;
          media: Array<{
            targetKind: string; sectionKind: string | null;
            weekNumber: number | null; mediaType: string; name?: string; blobKey: string;
            mimeType: string;
          }>;
          sessions: Array<{ date: string; note: string }>;
        }>;
      };
      try {
        parsed = JSON.parse(snapshotText) as typeof parsed;
      } catch {
        throw new Error("This backup is damaged and cannot be restored.");
      }
      if ((parsed as { doctorId?: number }).doctorId !== doctor.id) {
        throw new Error("That backup belongs to a different account — nothing was restored.");
      }
      // Replace current data with the snapshot, as ONE batch: the batch
      // is the transaction this database offers, so the restore either
      // lands completely or not at all. New patient/week ids are assigned
      // explicitly (above today's maximum) so every statement — deletes
      // and inserts alike — can be built before the batch runs.
      const current = await db
        .select({ id: schema.patients.id })
        .from(schema.patients)
        .where(eq(schema.patients.doctorId, doctor.id));
      const currentIds = current.map((p) => p.id);
      const maxPatient = await db
        .select({ id: schema.patients.id })
        .from(schema.patients)
        .orderBy(desc(schema.patients.id))
        .limit(1);
      const maxWeek = await db
        .select({ id: schema.weeks.id })
        .from(schema.weeks)
        .orderBy(desc(schema.weeks.id))
        .limit(1);
      let nextPatientId = (maxPatient[0]?.id ?? 0) + 1;
      let nextWeekId = (maxWeek[0]?.id ?? 0) + 1;
      const statements: BatchItem<"sqlite">[] = [];
      if (currentIds.length > 0) {
        statements.push(
          db.delete(schema.media).where(inArray(schema.media.patientId, currentIds)),
          db.delete(schema.weeks).where(inArray(schema.weeks.patientId, currentIds)),
          db.delete(schema.sections).where(inArray(schema.sections.patientId, currentIds)),
          db.delete(schema.treatmentSessions).where(inArray(schema.treatmentSessions.patientId, currentIds)),
          db.delete(schema.patients).where(inArray(schema.patients.id, currentIds)),
        );
      }
      for (const entry of parsed.patients) {
        const pid = nextPatientId++;
        statements.push(
          db.insert(schema.patients).values({
            id: pid,
            doctorId: doctor.id, name: entry.patient.name,
            phone: entry.patient.phone === "" ? "" : normalizePhone(entry.patient.phone),
            age: entry.patient.age, gender: entry.patient.gender,
            condition: entry.patient.condition, diagnosis: entry.patient.diagnosis ?? "",
            photoBlobKey: entry.patient.photoBlobKey,
          }),
        );
        for (const s of entry.sections) {
          if (s.kind === "documentation" || s.kind === "history" || s.kind === "assessment") {
            statements.push(
              db.insert(schema.sections).values({ patientId: pid, kind: s.kind, text: s.text }),
            );
          }
        }
        const weekIdByNumber = new Map<number, number>();
        for (const w of entry.weeks) {
          const wid = nextWeekId++;
          weekIdByNumber.set(w.weekNumber, wid);
          statements.push(
            db.insert(schema.weeks).values({
              id: wid,
              patientId: pid, weekNumber: w.weekNumber, startDate: w.startDate,
              exercises: w.exercises, outcomes: w.outcomes, goals: w.goals,
            }),
          );
        }
        for (const m of entry.media) {
          statements.push(
            db.insert(schema.media).values({
              patientId: pid,
              targetKind: m.targetKind === "week" ? "week" : "section",
              sectionKind:
                m.targetKind === "section" &&
                (m.sectionKind === "documentation" || m.sectionKind === "history" || m.sectionKind === "assessment")
                  ? m.sectionKind
                  : null,
              weekId:
                m.targetKind === "week" && m.weekNumber != null
                  ? (weekIdByNumber.get(m.weekNumber) ?? null)
                  : null,
              mediaType: m.mediaType === "video" ? "video" : "image",
              name: m.name ?? "",
              blobKey: m.blobKey, mimeType: m.mimeType,
            }),
          );
        }
        for (const s of entry.sessions) {
          statements.push(
            db.insert(schema.treatmentSessions).values({
              doctorId: doctor.id, patientId: pid, date: s.date, note: s.note,
            }),
          );
        }
      }
      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteBackup: defineAction({
    description: "Deletes one of the doctor's cloud backups, including its snapshot file in blob storage. Fails honestly when no such backup exists.",
    request: z.object({ token: tokenField, backupId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(ctx, args.token);
      const rows = await db
        .select({ id: schema.backups.id, blobKey: schema.backups.blobKey })
        .from(schema.backups)
        .where(
          and(eq(schema.backups.id, args.backupId), eq(schema.backups.userId, user.id)),
        )
        .limit(1);
      const backup = rows[0];
      if (!backup) throw new Error("That backup does not exist.");
      if (backup.blobKey) {
        try {
          await ctx.blobs.delete(backup.blobKey);
        } catch {
          // Blob already gone — deleting the row still proceeds.
        }
      }
      await db.delete(schema.backups).where(eq(schema.backups.id, backup.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  runAutoBackups: defineAction({
    description:
      "Scheduled maintenance: creates an automatic backup for every active doctor whose backup frequency (daily, weekly or monthly) is due, measured from the doctor's last backup of any kind. Keeps the last 10 per doctor.",
    request: z.object({}),
    response: z.object({ created: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const doctors = await db
        .select()
        .from(schema.users)
        .where(and(eq(schema.users.role, "doctor"), eq(schema.users.status, "active")));
      const intervalMs: Record<string, number> = {
        daily: 24 * 3600 * 1000,
        weekly: 7 * 24 * 3600 * 1000,
        monthly: 30 * 24 * 3600 * 1000,
      };
      let created = 0;
      for (const doctor of doctors) {
        // The clock is the doctor's own lastBackupAt, which every backup
        // (manual or automatic) refreshes. The newest backup row is only a
        // fallback for accounts created before lastBackupAt existed.
        let lastMs = doctor.lastBackupAt?.getTime() ?? 0;
        if (lastMs === 0) {
          const last = await db
            .select({ createdAt: schema.backups.createdAt })
            .from(schema.backups)
            .where(eq(schema.backups.userId, doctor.id))
            .orderBy(desc(schema.backups.id))
            .limit(1);
          lastMs = last[0]?.createdAt.getTime() ?? 0;
        }
        const due =
          Date.now() - lastMs >=
          (intervalMs[doctor.backupFrequency] ?? 7 * 24 * 3600 * 1000);
        if (due) {
          await createBackup(ctx, db, doctor, "auto");
          created += 1;
        }
      }
      // A visible record of every scheduler run, readable in the Admin
      // Panel's activity log, so the owner can see the daily job ran.
      await logAttempt(db, {
        phone: "", userId: null, event: "auto_backup_run", success: true,
        detail: `Automatic backup check ran — ${created} new backup${created === 1 ? "" : "s"} created`,
      });
      return { created };
    },
  }),

  purgeTestData: defineAction({
    description:
      "One-time selective cleanup ordered by the owner: deletes ONLY the role-testing accounts (the test admin, test doctors and test patients created during testing) and everything that belongs to them — their patient records, sections, weeks, media files, sessions, backups, login sessions, one-time codes and login-log rows. The real Owner/Admin account — the one registered on the owner's own phone number +92 339 4126983 — and everything belonging to it is kept untouched. Runs only while the one-time marker planted by migration 0007 exists in app_state, and deletes that marker as its last step, so it can never run twice and no app screen can trigger it.",
    request: z.object({ confirm: z.literal("DELETE_TEST_DATA") }),
    response: z.object({
      ok: z.literal(true),
      ownerKept: z.boolean(),
      ownerName: z.string(),
      deletedUsers: z.array(
        z.object({ name: z.string(), role: z.string(), phone: z.string() }),
      ),
      deletedPatients: z.number(),
      deletedBackups: z.number(),
      deletedSessions: z.number(),
      deletedOtps: z.number(),
      deletedLogs: z.number(),
    }),
    async handler(ctx, args) {
      if (args.confirm !== "DELETE_TEST_DATA") {
        throw new Error("Confirmation missing.");
      }
      const db = ctx.db<typeof schema>();
      // The gate that matters: this cleanup runs only while the one-time
      // marker planted by migration 0007 is present. The marker is
      // deleted as the last step below, so the cleanup can never run a
      // second time, and nothing in the app can plant the marker again.
      const armed = await db
        .select({ key: schema.appState.key })
        .from(schema.appState)
        .where(eq(schema.appState.key, "test_purge_armed"))
        .limit(1);
      if (armed.length === 0) {
        throw new Error(
          "This cleanup is not armed. It has already been used or was never ordered.",
        );
      }
      // The one account that is NEVER deleted: the real Owner/Admin, on
      // the owner's own number. Every other account in the database at
      // this point is a role-testing account created during testing.
      const OWNER_PHONE = normalizePhone("+92 339 4126983");
      const allUsers = await db.select().from(schema.users);
      const kept = allUsers.filter(
        (u) => normalizePhone(u.phone) === OWNER_PHONE,
      );
      const testUsers = allUsers.filter(
        (u) => normalizePhone(u.phone) !== OWNER_PHONE,
      );
      const testIds = testUsers.map((u) => u.id);
      // Patient records owned by the test doctors go with them; records
      // owned by any kept account stay.
      const testPatients =
        testIds.length === 0
          ? []
          : await db
              .select()
              .from(schema.patients)
              .where(inArray(schema.patients.doctorId, testIds));
      const testPatientIds = testPatients.map((p) => p.id);

      const testBackups =
        testIds.length === 0
          ? []
          : await db
              .select()
              .from(schema.backups)
              .where(inArray(schema.backups.userId, testIds));
      const testMedia =
        testPatientIds.length === 0
          ? []
          : await db
              .select()
              .from(schema.media)
              .where(inArray(schema.media.patientId, testPatientIds));

      // Delete the test accounts' stored files (profile photos, patient
      // photos, record media, backup snapshots) — only theirs.
      const blobKeys = [
        ...testUsers.map((u) => u.photoBlobKey),
        ...testPatients.map((p) => p.photoBlobKey),
        ...testMedia.map((m) => m.blobKey),
        ...testBackups.map((b) => b.blobKey),
      ].filter((k): k is string => typeof k === "string" && k !== "");
      for (const key of blobKeys) {
        try {
          await ctx.blobs.delete(key);
        } catch {
          // Blob already gone — the cleanup still proceeds.
        }
      }

      // Count the test codes, sessions and log rows before deleting
      // them, for the report. A code or log row counts as test data when
      // it belongs to a deleted account (by user id) or carries any
      // phone number other than the owner's — that also sweeps up the
      // testers' half-finished sign-up attempts, which never became
      // accounts. The owner's rows and the system's own rows (empty
      // phone, e.g. the daily auto-backup check) are kept.
      const allOtps = await db
        .select({ phone: schema.otps.phone })
        .from(schema.otps);
      const testOtpCount = allOtps.filter(
        (o) => normalizePhone(o.phone) !== OWNER_PHONE,
      ).length;
      const allLogs = await db
        .select({ phone: schema.loginLogs.phone, userId: schema.loginLogs.userId })
        .from(schema.loginLogs);
      const testLogCount = allLogs.filter(
        (l) =>
          (l.userId !== null && testIds.includes(l.userId)) ||
          (l.phone !== "" && normalizePhone(l.phone) !== OWNER_PHONE),
      ).length;
      const testSessionRows =
        testIds.length === 0
          ? []
          : await db
              .select({ token: schema.sessions.token })
              .from(schema.sessions)
              .where(inArray(schema.sessions.userId, testIds));

      if (testPatientIds.length > 0) {
        await db
          .delete(schema.media)
          .where(inArray(schema.media.patientId, testPatientIds));
        await db
          .delete(schema.weeks)
          .where(inArray(schema.weeks.patientId, testPatientIds));
        await db
          .delete(schema.sections)
          .where(inArray(schema.sections.patientId, testPatientIds));
        await db
          .delete(schema.treatmentSessions)
          .where(inArray(schema.treatmentSessions.patientId, testPatientIds));
        await db
          .delete(schema.patients)
          .where(inArray(schema.patients.id, testPatientIds));
      }
      if (testIds.length > 0) {
        await db
          .delete(schema.backups)
          .where(inArray(schema.backups.userId, testIds));
        await db
          .delete(schema.sessions)
          .where(inArray(schema.sessions.userId, testIds));
        await db
          .delete(schema.users)
          .where(inArray(schema.users.id, testIds));
      }
      // Codes and log rows are keyed by phone number: remove every row
      // that belongs to a test account or carries a non-owner number,
      // keep the owner's and the system's rows.
      const allOtpRows = await db.select().from(schema.otps);
      const testOtpIds = allOtpRows
        .filter((o) => normalizePhone(o.phone) !== OWNER_PHONE)
        .map((o) => o.id);
      if (testOtpIds.length > 0) {
        await db
          .delete(schema.otps)
          .where(inArray(schema.otps.id, testOtpIds));
      }
      const allLogRows = await db.select().from(schema.loginLogs);
      const testLogIds = allLogRows
        .filter(
          (l) =>
            (l.userId !== null && testIds.includes(l.userId)) ||
            (l.phone !== "" && normalizePhone(l.phone) !== OWNER_PHONE),
        )
        .map((l) => l.id);
      if (testLogIds.length > 0) {
        await db
          .delete(schema.loginLogs)
          .where(inArray(schema.loginLogs.id, testLogIds));
      }
      // Consume the one-time marker last: from here on this cleanup can
      // never run again.
      await db
        .delete(schema.appState)
        .where(eq(schema.appState.key, "test_purge_armed"));
      ctx.invalidateQueries();
      return {
        ok: true as const,
        ownerKept: kept.length > 0,
        ownerName: kept[0]?.name ?? "",
        deletedUsers: testUsers.map((u) => ({
          name: u.name,
          role: u.role,
          phone: u.phone,
        })),
        deletedPatients: testPatients.length,
        deletedBackups: testBackups.length,
        deletedSessions: testSessionRows.length,
        deletedOtps: testOtpCount,
        deletedLogs: testLogCount,
      };
    },
  }),

  adminListUsers: defineAction({
    description: "Admin Panel: lists every account with its full detail — name, phone, email, photo, qualification, clinic, timings, bio, status, duration, patient count and login activity — so the owner can see exactly who each doctor is. The PIN is never included: it is stored hashed and is never shown anywhere.",
    request: z.object({ token: tokenField }),
    response: z.object({
      users: z.array(
        z.object({
          id: z.number(),
          role: z.enum(["admin", "doctor", "patient"]),
          name: z.string(),
          phone: z.string(),
          email: z.string(),
          status: z.enum(["pending", "active", "blocked", "rejected"]),
          duration: z.string(),
          expiresAt: z.string().nullable(),
          qualification: z.string(),
          clinic: z.string(),
          timings: z.string(),
          bio: z.string(),
          photoUrl: z.string().nullable(),
          patientCount: z.number(),
          loginCount: z.number(),
          lastLoginAt: z.string().nullable(),
          lastBackupAt: z.string().nullable(),
          backupFrequency: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireAdmin(ctx, args.token);
      const rows = await db
        .select()
        .from(schema.users)
        .orderBy(desc(schema.users.id));
      const patientRows = await db
        .select({ doctorId: schema.patients.doctorId })
        .from(schema.patients);
      const countByDoctor = new Map<number, number>();
      for (const p of patientRows) {
        countByDoctor.set(p.doctorId, (countByDoctor.get(p.doctorId) ?? 0) + 1);
      }
      const loginRows = await db
        .select({
          userId: schema.loginLogs.userId,
          event: schema.loginLogs.event,
          success: schema.loginLogs.success,
          createdAt: schema.loginLogs.createdAt,
        })
        .from(schema.loginLogs)
        .orderBy(desc(schema.loginLogs.id));
      const loginCountByUser = new Map<number, number>();
      const lastLoginByUser = new Map<number, Date>();
      for (const l of loginRows) {
        if (l.userId == null) continue;
        if (l.event === "login" && l.success) {
          loginCountByUser.set(l.userId, (loginCountByUser.get(l.userId) ?? 0) + 1);
          if (!lastLoginByUser.has(l.userId)) {
            lastLoginByUser.set(l.userId, l.createdAt);
          }
        }
      }
      const users = [];
      for (const u of rows) {
        users.push({
          id: u.id,
          role: u.role,
          name: u.name,
          phone: u.phone,
          email: u.email,
          status: u.status,
          duration: u.duration,
          expiresAt: u.expiresAt ? u.expiresAt.toISOString() : null,
          qualification: u.qualification,
          clinic: u.clinic,
          timings: u.timings,
          bio: u.bio,
          photoUrl: await photoUrl(ctx, u.photoBlobKey),
          patientCount: countByDoctor.get(u.id) ?? 0,
          loginCount: loginCountByUser.get(u.id) ?? 0,
          lastLoginAt: lastLoginByUser.get(u.id)?.toISOString() ?? null,
          lastBackupAt: u.lastBackupAt ? u.lastBackupAt.toISOString() : null,
          backupFrequency: u.backupFrequency,
          createdAt: u.createdAt.toISOString(),
        });
      }
      return { users };
    },
  }),

  adminListPatients: defineAction({
    description: "Admin Panel: lists every patient in the system with the name of the doctor who owns the record, plus the patient's condition and diagnosis so the owner can see each doctor's patient list in the doctor detail view. The record's content — Documentation, History, Assessment, weeks and media — is never included: only the patient's own doctor can open that.",
    request: z.object({ token: tokenField }),
    response: z.object({
      patients: z.array(
        z.object({
          id: z.number(), name: z.string(), phone: z.string(),
          age: z.number().nullable(), gender: z.string(),
          condition: z.string(), diagnosis: z.string(),
          doctorId: z.number(), doctorName: z.string(),
          photoUrl: z.string().nullable(), createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireAdmin(ctx, args.token);
      const rows = await db
        .select()
        .from(schema.patients)
        .orderBy(desc(schema.patients.id));
      const out = [];
      for (const p of rows) {
        const doc = await db
          .select({ name: schema.users.name })
          .from(schema.users)
          .where(eq(schema.users.id, p.doctorId))
          .limit(1);
        out.push({
          id: p.id, name: p.name, phone: p.phone, age: p.age ?? null,
          gender: p.gender,
          condition: p.condition, diagnosis: p.diagnosis,
          doctorId: p.doctorId,
          doctorName: doc[0]?.name ?? "",
          photoUrl: await photoUrl(ctx, p.photoBlobKey),
          createdAt: p.createdAt.toISOString(),
        });
      }
      return { patients: out };
    },
  }),

  adminDoctorRecords: defineAction({
    description: "Admin Panel: the FULL patient records of ONE doctor — Documentation, History, Assessment Plan, treatment weeks and media for every patient of that doctor, and no one else's. Opened only when the owner taps 'View Records of Patient' on that doctor's detail view; nothing is returned for any other doctor.",
    request: z.object({ token: tokenField, doctorId: z.number().int().positive() }),
    response: z.object({ records: z.array(recordShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireAdmin(ctx, args.token);
      const docRows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, args.doctorId))
        .limit(1);
      const doc = docRows[0];
      if (!doc || doc.role !== "doctor") {
        throw new Error("That doctor account does not exist.");
      }
      const patientRows = await db
        .select()
        .from(schema.patients)
        .where(eq(schema.patients.doctorId, doc.id))
        .orderBy(desc(schema.patients.id));
      const records = [];
      for (const p of patientRows) {
        records.push(await buildRecord(ctx, p, doc.name, false));
      }
      return { records };
    },
  }),

  adminSetUserStatus: defineAction({
    description: "Admin Panel: approve, reject, block or unblock an account.",
    request: z.object({
      token: tokenField,
      userId: z.number().int().positive(),
      action: z.enum(["approve", "reject", "block", "unblock"]),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const admin = await requireAdmin(ctx, args.token);
      if (args.userId === admin.id) {
        throw new Error("The Admin cannot change their own account status.");
      }
      const targetRows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, args.userId))
        .limit(1);
      const target = targetRows[0];
      if (!target) {
        throw new Error("That account does not exist — nothing was changed.");
      }
      const status =
        args.action === "approve" || args.action === "unblock"
          ? "active"
          : args.action === "reject"
            ? "rejected"
            : "blocked";
      const patch: Partial<UserRow> = { status };
      if (status === "active" && target.status === "pending") {
        // The account's duration clock starts at approval, not when the
        // duration was picked: a timed duration set while the account was
        // still Pending gets its end date from today.
        if (target.duration === "7 days") {
          patch.expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
        } else if (target.duration === "1 month" || target.duration === "6 months") {
          const months = target.duration === "1 month" ? 1 : 6;
          const expires = new Date();
          expires.setMonth(expires.getMonth() + months);
          patch.expiresAt = expires;
        } else {
          patch.expiresAt = null;
        }
      }
      await db
        .update(schema.users)
        .set(patch)
        .where(eq(schema.users.id, args.userId));
      if (status === "blocked" || status === "rejected") {
        await db.delete(schema.sessions).where(eq(schema.sessions.userId, args.userId));
      }
      await logAttempt(db, {
        phone: target.phone, userId: target.id, event: `admin_${args.action}`,
        success: true,
        detail: `${target.name} — ${args.action} by Admin ${admin.name}`,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  adminSetDuration: defineAction({
    description: "Admin Panel: sets an account's duration — Lifetime, 7 Days, 1 Month or 6 Months from today.",
    request: z.object({
      token: tokenField,
      userId: z.number().int().positive(),
      durationKey: z.enum(["lifetime", "7days", "1month", "6months"]),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const admin = await requireAdmin(ctx, args.token);
      if (args.userId === admin.id) {
        throw new Error("The Admin cannot set a duration on their own account.");
      }
      const targetRows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, args.userId))
        .limit(1);
      const target = targetRows[0];
      if (!target) {
        throw new Error("That account does not exist — nothing was changed.");
      }
      const label =
        args.durationKey === "lifetime"
          ? "Lifetime"
          : args.durationKey === "7days"
            ? "7 days"
            : args.durationKey === "1month"
              ? "1 month"
              : "6 months";
      const durationValue =
        args.durationKey === "lifetime"
          ? "lifetime"
          : args.durationKey === "7days"
            ? "7 days"
            : args.durationKey === "1month"
              ? "1 month"
              : "6 months";
      // For a still-Pending account the end date is NOT set now — the
      // clock starts when the Admin approves the account (see
      // adminSetUserStatus), so approval day is day one of the duration.
      let expiresAt: Date | null = null;
      if (target.status !== "pending" && args.durationKey !== "lifetime") {
        if (args.durationKey === "7days") {
          expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
        } else {
          const months = args.durationKey === "1month" ? 1 : 6;
          expiresAt = new Date();
          expiresAt.setMonth(expiresAt.getMonth() + months);
        }
      }
      await db
        .update(schema.users)
        .set({ duration: durationValue, expiresAt })
        .where(eq(schema.users.id, args.userId));
      await logAttempt(db, {
        phone: target.phone, userId: target.id, event: "admin_set_duration",
        success: true,
        detail: `${target.name} — duration set to ${label} by Admin ${admin.name}`,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  adminLoginLogs: defineAction({
    description: "Admin Panel: the login activity log — every login, code and sign-up attempt, newest first, labelled with the name of the account each event is about.",
    request: z.object({
      token: tokenField,
      limit: z.number().int().positive().max(200).default(100),
    }),
    response: z.object({
      logs: z.array(
        z.object({
          id: z.number(), phone: z.string(), userName: z.string(), event: z.string(),
          success: z.boolean(), detail: z.string(), createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireAdmin(ctx, args.token);
      const rows = await db
        .select()
        .from(schema.loginLogs)
        .orderBy(desc(schema.loginLogs.id))
        .limit(args.limit);
      const userRows = await db
        .select({ id: schema.users.id, phone: schema.users.phone, name: schema.users.name })
        .from(schema.users);
      const nameByPhone = new Map(userRows.map((u) => [u.phone, u.name]));
      const nameById = new Map(userRows.map((u) => [u.id, u.name]));
      return {
        logs: rows.map((l) => ({
          id: l.id, phone: l.phone,
          // Prefer the account the event is ABOUT (userId): Admin actions
          // are logged against their target, so the label names the
          // doctor/patient affected, not the Admin who acted.
          userName:
            (l.userId != null ? nameById.get(l.userId) : undefined) ??
            nameByPhone.get(l.phone) ??
            "",
          event: l.event, success: l.success,
          detail: l.detail, createdAt: l.createdAt.toISOString(),
        })),
      };
    },
  }),
} satisfies ActionsModule;
