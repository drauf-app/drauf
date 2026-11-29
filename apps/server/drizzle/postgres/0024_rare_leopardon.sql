CREATE TABLE "purchase_events" (
	"id" text PRIMARY KEY NOT NULL,
	"household_id" text NOT NULL,
	"list_id" text,
	"entry_id" text NOT NULL,
	"name_normalized" text NOT NULL,
	"name" text NOT NULL,
	"quantities" text,
	"checked_by_id" text,
	"bought_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "purchase_events" ADD CONSTRAINT "purchase_events_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_events" ADD CONSTRAINT "purchase_events_list_id_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."lists"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_events" ADD CONSTRAINT "purchase_events_checked_by_id_users_id_fk" FOREIGN KEY ("checked_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_events_household_name_idx" ON "purchase_events" USING btree ("household_id","name_normalized");--> statement-breakpoint
CREATE INDEX "purchase_events_household_time_idx" ON "purchase_events" USING btree ("household_id","bought_at");