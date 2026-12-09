CREATE TABLE `app_state` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
INSERT INTO `app_state` (`key`, `value`) VALUES ('factory_reset_armed', 'armed by the owner-ordered full reset (migration 0006); consumed by the wipeAllData action');
