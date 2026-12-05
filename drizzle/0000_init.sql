CREATE TABLE `applications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`opening_id` integer NOT NULL,
	`candidate_id` integer NOT NULL,
	`stage` text NOT NULL,
	`is_active` integer NOT NULL,
	`applied_at` text NOT NULL,
	`stage_entered_at` text NOT NULL,
	`rejection_reason` text,
	`close_note` text,
	`start_date` text,
	`closed_at` text,
	FOREIGN KEY (`opening_id`) REFERENCES `openings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`candidate_id`) REFERENCES `candidates`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_applications_active` ON `applications` (`opening_id`,`candidate_id`) WHERE is_active = 1;--> statement-breakpoint
CREATE INDEX `ix_applications_opening` ON `applications` (`opening_id`,`stage`);--> statement-breakpoint
CREATE INDEX `ix_applications_candidate` ON `applications` (`candidate_id`);--> statement-breakpoint
CREATE TABLE `audit_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`summary` text NOT NULL,
	`changes` text NOT NULL,
	`actor` text NOT NULL,
	`occurred_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_audit_entries_entity` ON `audit_entries` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `ix_audit_entries_occurred_at` ON `audit_entries` (`occurred_at`);--> statement-breakpoint
CREATE TABLE `candidates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`added_on` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_candidates_code` ON `candidates` (`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `ux_candidates_email` ON `candidates` (`email`);--> statement-breakpoint
CREATE TABLE `openings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`title` text NOT NULL,
	`department` text NOT NULL,
	`headcount` integer NOT NULL,
	`required_stages` text NOT NULL,
	`criteria` text NOT NULL,
	`min_scorecards` integer NOT NULL,
	`min_average_score` real NOT NULL,
	`status` text NOT NULL,
	`hired` integer NOT NULL,
	`offers_out` integer NOT NULL,
	`opened_on` text NOT NULL,
	`filled_on` text,
	`closed_on` text,
	`close_reason` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_openings_code` ON `openings` (`code`);--> statement-breakpoint
CREATE INDEX `ix_openings_status` ON `openings` (`status`);--> statement-breakpoint
CREATE TABLE `scorecards` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`application_id` integer NOT NULL,
	`opening_id` integer NOT NULL,
	`interviewer` text NOT NULL,
	`scores` text NOT NULL,
	`weighted_score` real NOT NULL,
	`recommendation` text NOT NULL,
	`comment` text,
	`submitted_at` text NOT NULL,
	`revised_at` text,
	FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`opening_id`) REFERENCES `openings`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_scorecards_interviewer` ON `scorecards` (`application_id`,`interviewer`);--> statement-breakpoint
CREATE INDEX `ix_scorecards_opening` ON `scorecards` (`opening_id`);--> statement-breakpoint
CREATE TABLE `stage_moves` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`application_id` integer NOT NULL,
	`from_stage` text,
	`to_stage` text NOT NULL,
	`moved_at` text NOT NULL,
	`actor` text NOT NULL,
	`note` text,
	FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_stage_moves_application` ON `stage_moves` (`application_id`);