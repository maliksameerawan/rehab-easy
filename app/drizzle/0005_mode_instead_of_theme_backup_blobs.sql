ALTER TABLE users ADD COLUMN mode TEXT NOT NULL DEFAULT 'light';
--> statement-breakpoint
ALTER TABLE users DROP COLUMN theme;
--> statement-breakpoint
ALTER TABLE backups ADD COLUMN blob_key TEXT;
--> statement-breakpoint
ALTER TABLE backups ADD COLUMN snapshot_hash TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE backups ADD COLUMN patient_count INTEGER NOT NULL DEFAULT 0;
