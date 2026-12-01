ALTER TABLE "catalog_usage" ADD COLUMN "store_id" text;--> statement-breakpoint
ALTER TABLE "list_entries" ADD COLUMN "store_id" text;--> statement-breakpoint
ALTER TABLE "purchase_events" ADD COLUMN "store_id" text;--> statement-breakpoint
ALTER TABLE "catalog_usage" ADD CONSTRAINT "catalog_usage_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_entries" ADD CONSTRAINT "list_entries_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE set null ON UPDATE no action;