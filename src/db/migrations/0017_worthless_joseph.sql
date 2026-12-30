CREATE TABLE "calendar_updates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"author_id" text NOT NULL,
	"body" text,
	"file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "calendar_updates_content_chk" CHECK (length(btrim(coalesce("calendar_updates"."body", ''))) > 0 OR "calendar_updates"."file_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "calendar_updates" ADD CONSTRAINT "calendar_updates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_updates" ADD CONSTRAINT "calendar_updates_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_updates" ADD CONSTRAINT "calendar_updates_file_id_company_id_files_id_company_id_fk" FOREIGN KEY ("file_id","company_id") REFERENCES "public"."files"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_updates_company_created_idx" ON "calendar_updates" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "calendar_updates_company_author_idx" ON "calendar_updates" USING btree ("company_id","author_id");