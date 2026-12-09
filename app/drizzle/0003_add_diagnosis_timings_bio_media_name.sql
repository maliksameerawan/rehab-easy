ALTER TABLE `users` ADD COLUMN `timings` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `users` ADD COLUMN `bio` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `patients` ADD COLUMN `diagnosis` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `media` ADD COLUMN `name` text DEFAULT '' NOT NULL;
