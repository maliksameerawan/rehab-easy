// Rehab Easy schema.
//
// users        — Admin, Doctor and Patient accounts. PIN stored hashed.
// otps         — one-time codes, stored hashed, 2-minute validity, single use.
// sessions     — server-side login sessions, checked on every protected action.
// patients     — patient records owned by exactly one doctor (per-doctor isolation).
// sections     — the three fixed text sections of a record (documentation,
//                history, assessment), one row per patient per kind.
// weeks        — treatment-plan weeks (Week 1, 2, 3, …) of a patient record.
// media        — pictures/videos attached to a section or a week; bytes live in
//                blob storage, only the blob key is kept here.
// backups      — cloud backup snapshots (JSON) of one user's data, last 10 kept.
// login_logs   — every login / OTP / sign-up attempt, for the Admin Panel.
// treatment_sessions — built feature, doctor-managed.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  role: text("role", { enum: ["admin", "doctor", "patient"] }).notNull(),
  name: text("name").notNull(),
  phone: text("phone").notNull().unique(),
  email: text("email").notNull().default(""),
  pinHash: text("pin_hash").notNull(),
  // pending = waiting for Admin approval; active = can log in;
  // blocked = Admin-blocked; rejected = Admin refused the sign-up.
  status: text("status", {
    enum: ["pending", "active", "blocked", "rejected"],
  })
    .notNull()
    .default("pending"),
  // Account duration set by the Admin: "lifetime" or a number of months.
  duration: text("duration").notNull().default("lifetime"),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: integer("locked_until", { mode: "timestamp_ms" }),
  qualification: text("qualification").notNull().default(""),
  clinic: text("clinic").notNull().default(""),
  timings: text("timings").notNull().default(""),
  bio: text("bio").notNull().default(""),
  photoBlobKey: text("photo_blob_key"),
  language: text("language").notNull().default("en"),
  // Appearance is Dark / Light only (no colour themes). Stored on the
  // account so the choice follows the user to any device they sign in on.
  mode: text("mode", { enum: ["light", "dark"] }).notNull().default("light"),
  // When this user's last cloud backup (manual or automatic) was saved.
  // The auto-backup scheduler measures the daily/weekly/monthly interval
  // from here, so a manual Backup Now also resets the clock.
  lastBackupAt: integer("last_backup_at", { mode: "timestamp_ms" }),
  backupFrequency: text("backup_frequency", {
    enum: ["daily", "weekly", "monthly"],
  })
    .notNull()
    .default("weekly"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const otps = sqliteTable("otps", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  phone: text("phone").notNull(),
  purpose: text("purpose", {
    enum: ["signup", "login", "delete_patient", "change_pin", "forgot_pin"],
  }).notNull(),
  codeHash: text("code_hash").notNull(),
  // Pending sign-up details, carried until the code is verified and the PIN set.
  pendingName: text("pending_name"),
  pendingEmail: text("pending_email"),
  pendingRole: text("pending_role", { enum: ["admin", "doctor", "patient"] }),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  attempts: integer("attempts").notNull().default(0),
  used: integer("used", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const sessions = sqliteTable("sessions", {
  token: text("token").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const patients = sqliteTable("patients", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  doctorId: integer("doctor_id")
    .notNull()
    .references(() => users.id),
  name: text("name").notNull(),
  phone: text("phone").notNull().default(""),
  age: integer("age"),
  gender: text("gender").notNull().default(""),
  condition: text("condition").notNull().default(""),
  diagnosis: text("diagnosis").notNull().default(""),
  photoBlobKey: text("photo_blob_key"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const sections = sqliteTable("sections", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  patientId: integer("patient_id")
    .notNull()
    .references(() => patients.id),
  kind: text("kind", { enum: ["documentation", "history", "assessment"] }).notNull(),
  text: text("text").notNull().default(""),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const weeks = sqliteTable("weeks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  patientId: integer("patient_id")
    .notNull()
    .references(() => patients.id),
  weekNumber: integer("week_number").notNull(),
  startDate: text("start_date").notNull().default(""),
  exercises: text("exercises").notNull().default(""),
  outcomes: text("outcomes").notNull().default(""),
  goals: text("goals").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const media = sqliteTable("media", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  patientId: integer("patient_id")
    .notNull()
    .references(() => patients.id),
  targetKind: text("target_kind", { enum: ["section", "week"] }).notNull(),
  sectionKind: text("section_kind", {
    enum: ["documentation", "history", "assessment"],
  }),
  weekId: integer("week_id").references(() => weeks.id),
  mediaType: text("media_type", { enum: ["image", "video"] }).notNull(),
  name: text("name").notNull().default(""),
  blobKey: text("blob_key").notNull(),
  mimeType: text("mime_type").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const backups = sqliteTable("backups", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind", { enum: ["manual", "auto"] }).notNull().default("manual"),
  // The snapshot JSON itself lives in blob storage (blobKey), separate
  // from the live database, so a damaged live database cannot take the
  // backups down with it. The row keeps only metadata plus the SHA-256
  // of the snapshot, which restore verifies before applying anything.
  // `snapshot` is kept only for backups written before this change.
  snapshot: text("snapshot").notNull().default(""),
  blobKey: text("blob_key"),
  snapshotHash: text("snapshot_hash").notNull().default(""),
  patientCount: integer("patient_count").notNull().default(0),
  sizeBytes: integer("size_bytes").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const loginLogs = sqliteTable("login_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  phone: text("phone").notNull().default(""),
  userId: integer("user_id"),
  event: text("event").notNull(),
  success: integer("success", { mode: "boolean" }).notNull().default(false),
  detail: text("detail").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const treatmentSessions = sqliteTable("treatment_sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  doctorId: integer("doctor_id")
    .notNull()
    .references(() => users.id),
  patientId: integer("patient_id")
    .notNull()
    .references(() => patients.id),
  date: text("date").notNull(),
  note: text("note").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// app_state   — tiny key/value store for one-time, self-consuming server
//               operations. A marker row is planted by a migration only
//               when the owner orders that operation; the action runs
//               only while its marker exists and deletes the marker as
//               its last step, so it can never run twice and can never
//               be triggered from the app UI. Markers used so far:
//               "factory_reset_armed" (migration 0006 — the full reset
//               was cancelled by the owner before it ever ran on the
//               real data, and migration 0007 removes the marker) and
//               "test_purge_armed" (migration 0007 — the selective
//               test-data cleanup, purgeTestData).
export const appState = sqliteTable("app_state", {
  key: text("key").primaryKey(),
  value: text("value").notNull().default(""),
});
