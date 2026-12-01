ALTER TABLE `catalog_usage` ADD `store_id` text REFERENCES stores(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `list_entries` ADD `store_id` text REFERENCES stores(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `purchase_events` ADD `store_id` text;