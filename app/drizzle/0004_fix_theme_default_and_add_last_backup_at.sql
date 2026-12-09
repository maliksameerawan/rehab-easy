CREATE TABLE users_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL DEFAULT '',
  pin_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  duration TEXT NOT NULL DEFAULT 'lifetime',
  expires_at INTEGER,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  qualification TEXT NOT NULL DEFAULT '',
  clinic TEXT NOT NULL DEFAULT '',
  photo_blob_key TEXT,
  language TEXT NOT NULL DEFAULT 'en',
  theme TEXT NOT NULL DEFAULT 'navy',
  backup_frequency TEXT NOT NULL DEFAULT 'weekly',
  created_at INTEGER NOT NULL,
  timings TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  last_backup_at INTEGER
);
--> statement-breakpoint
INSERT INTO users_new (id, role, name, phone, email, pin_hash, status, duration, expires_at, failed_attempts, locked_until, qualification, clinic, photo_blob_key, language, theme, backup_frequency, created_at, timings, bio)
SELECT id, role, name, phone, email, pin_hash, status, duration, expires_at, failed_attempts, locked_until, qualification, clinic, photo_blob_key, language, CASE WHEN theme IN ('navy', 'ocean', 'forest', 'plum', 'sunset', 'slate') THEN theme ELSE 'navy' END, backup_frequency, created_at, timings, bio FROM users;
--> statement-breakpoint
DROP TABLE users;
--> statement-breakpoint
ALTER TABLE users_new RENAME TO users;
