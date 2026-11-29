CREATE TABLE `purchase_events` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`list_id` text,
	`entry_id` text NOT NULL,
	`name_normalized` text NOT NULL,
	`name` text NOT NULL,
	`quantities` text,
	`checked_by_id` text,
	`bought_at` integer NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`list_id`) REFERENCES `lists`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`checked_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `purchase_events_household_name_idx` ON `purchase_events` (`household_id`,`name_normalized`);--> statement-breakpoint
CREATE INDEX `purchase_events_household_time_idx` ON `purchase_events` (`household_id`,`bought_at`);