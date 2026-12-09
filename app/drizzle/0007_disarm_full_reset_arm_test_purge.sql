DELETE FROM `app_state` WHERE `key` = 'factory_reset_armed';
--> statement-breakpoint
INSERT INTO `app_state` (`key`, `value`) VALUES ('test_purge_armed', 'armed by the owner-ordered selective test-data cleanup (migration 0007); consumed by the purgeTestData action');
