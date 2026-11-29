CREATE TABLE "quotation_communications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"quotation_id" uuid NOT NULL,
	"quotation_version_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"recipient" text NOT NULL,
	"subject_or_template" text DEFAULT '' NOT NULL,
	"message_preview" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"provider_message_id" text,
	"error_message" text,
	"retried_from_id" uuid,
	"sent_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotation_comms_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "qc_channel_chk" CHECK (channel IN ('email', 'whatsapp')),
	CONSTRAINT "qc_status_chk" CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "quotation_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"quotation_id" uuid NOT NULL,
	"quotation_version_id" uuid NOT NULL,
	"selected_option_id" uuid,
	"decision" text NOT NULL,
	"comment" text,
	"actor_type" text DEFAULT 'client_link' NOT NULL,
	"evidence_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotation_decisions_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "qd_decision_chk" CHECK (decision IN ('accepted', 'rejected')),
	CONSTRAINT "qd_actor_type_chk" CHECK (actor_type IN ('client_link', 'internal'))
);
--> statement-breakpoint
CREATE TABLE "quotation_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"quotation_version_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"service_id" uuid,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"scope_snapshot" text DEFAULT '' NOT NULL,
	"deliverables_snapshot" text DEFAULT '' NOT NULL,
	"quantity" numeric(14, 4) NOT NULL,
	"unit_price" numeric(14, 2) NOT NULL,
	"cost_price" numeric(14, 2),
	"discount_type" text DEFAULT 'none' NOT NULL,
	"discount_value" numeric(14, 2) DEFAULT '0' NOT NULL,
	"tax_rate" numeric(7, 4) DEFAULT '0' NOT NULL,
	"subtotal" numeric(14, 2) NOT NULL,
	"discount_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"tax_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"line_total" numeric(14, 2) NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotation_items_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "qi_title_chk" CHECK (length(btrim("quotation_items"."title")) > 0),
	CONSTRAINT "qi_quantity_pos_chk" CHECK ("quotation_items"."quantity" > 0),
	CONSTRAINT "qi_unit_price_nonneg_chk" CHECK ("quotation_items"."unit_price" >= 0),
	CONSTRAINT "qi_cost_price_nonneg_chk" CHECK ("quotation_items"."cost_price" IS NULL OR "quotation_items"."cost_price" >= 0),
	CONSTRAINT "qi_discount_type_chk" CHECK (discount_type IN ('none', 'percent', 'fixed')),
	CONSTRAINT "qi_discount_value_nonneg_chk" CHECK ("quotation_items"."discount_value" >= 0),
	CONSTRAINT "qi_tax_rate_nonneg_chk" CHECK ("quotation_items"."tax_rate" >= 0),
	CONSTRAINT "qi_subtotal_nonneg_chk" CHECK ("quotation_items"."subtotal" >= 0),
	CONSTRAINT "qi_discount_amount_nonneg_chk" CHECK ("quotation_items"."discount_amount" >= 0),
	CONSTRAINT "qi_discount_within_subtotal_chk" CHECK ("quotation_items"."discount_amount" <= "quotation_items"."subtotal"),
	CONSTRAINT "qi_tax_amount_nonneg_chk" CHECK ("quotation_items"."tax_amount" >= 0),
	CONSTRAINT "qi_line_total_nonneg_chk" CHECK ("quotation_items"."line_total" >= 0)
);
--> statement-breakpoint
CREATE TABLE "quotation_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"quotation_version_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"scope_of_work" text DEFAULT '' NOT NULL,
	"deliverables" text DEFAULT '' NOT NULL,
	"inclusions" text DEFAULT '' NOT NULL,
	"exclusions" text DEFAULT '' NOT NULL,
	"delivery_timeline" text DEFAULT '' NOT NULL,
	"payment_terms" text DEFAULT '' NOT NULL,
	"is_recommended" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"subtotal" numeric(14, 2) DEFAULT '0' NOT NULL,
	"discount_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"tax_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"adjustment_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"grand_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotation_options_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "qo_title_chk" CHECK (length(btrim("quotation_options"."title")) > 0),
	CONSTRAINT "qo_subtotal_nonneg_chk" CHECK ("quotation_options"."subtotal" >= 0),
	CONSTRAINT "qo_discount_nonneg_chk" CHECK ("quotation_options"."discount_total" >= 0),
	CONSTRAINT "qo_tax_nonneg_chk" CHECK ("quotation_options"."tax_total" >= 0),
	CONSTRAINT "qo_grand_total_nonneg_chk" CHECK ("quotation_options"."grand_total" >= 0)
);
--> statement-breakpoint
CREATE TABLE "quotation_project_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"quotation_id" uuid NOT NULL,
	"quotation_version_id" uuid NOT NULL,
	"selected_option_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"invoice_id" uuid,
	"converted_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "qpl_company_quotation_unique" UNIQUE("company_id","quotation_id")
);
--> statement-breakpoint
CREATE TABLE "quotation_template_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"html_content" text NOT NULL,
	"css_content" text DEFAULT '' NOT NULL,
	"header_html" text DEFAULT '' NOT NULL,
	"footer_html" text DEFAULT '' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotation_template_versions_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "quotation_template_versions_number_unique" UNIQUE("template_id","version_number"),
	CONSTRAINT "qtv_version_positive_chk" CHECK ("quotation_template_versions"."version_number" > 0)
);
--> statement-breakpoint
CREATE TABLE "quotation_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"service_family" text,
	"description" text,
	"current_version_id" uuid,
	"status" text DEFAULT 'Active' NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotation_templates_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "quotation_templates_name_chk" CHECK (length(btrim("quotation_templates"."name")) > 0),
	CONSTRAINT "quotation_templates_status_chk" CHECK (status IN ('Active', 'Archived'))
);
--> statement-breakpoint
CREATE TABLE "quotation_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"quotation_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"template_version_id" uuid,
	"client_snapshot_json" jsonb NOT NULL,
	"company_snapshot_json" jsonb NOT NULL,
	"proposal_overview" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"internal_notes" text DEFAULT '' NOT NULL,
	"payment_terms" text DEFAULT '' NOT NULL,
	"terms_and_conditions" text DEFAULT '' NOT NULL,
	"exclusions" text DEFAULT '' NOT NULL,
	"rendered_html" text DEFAULT '' NOT NULL,
	"pdf_file_id" uuid,
	"created_by" text,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotation_versions_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "quotation_versions_number_unique" UNIQUE("quotation_id","version_number"),
	CONSTRAINT "qv_version_positive_chk" CHECK ("quotation_versions"."version_number" > 0)
);
--> statement-breakpoint
CREATE TABLE "quotations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"quotation_number" text NOT NULL,
	"title" text NOT NULL,
	"client_id" uuid NOT NULL,
	"owner_employee_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"current_version_id" uuid,
	"currency" text DEFAULT 'INR' NOT NULL,
	"issue_date" date NOT NULL,
	"valid_until" date NOT NULL,
	"tax_mode" text DEFAULT 'exclusive' NOT NULL,
	"selected_option_id" uuid,
	"public_token_hash" text,
	"public_token_expires_at" timestamp with time zone,
	"public_token_revoked_at" timestamp with time zone,
	"cancel_reason" text,
	"cancelled_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotations_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "quotations_company_number_unique" UNIQUE("company_id","quotation_number"),
	CONSTRAINT "quotations_title_chk" CHECK (length(btrim("quotations"."title")) > 0),
	CONSTRAINT "quotations_status_chk" CHECK (status IN ('draft', 'pending_approval', 'sent', 'viewed', 'accepted', 'rejected', 'expired', 'converted', 'cancelled')),
	CONSTRAINT "quotations_tax_mode_chk" CHECK (tax_mode IN ('exclusive', 'inclusive')),
	CONSTRAINT "quotations_dates_chk" CHECK ("quotations"."issue_date" <= "quotations"."valid_until")
);
--> statement-breakpoint
CREATE TABLE "service_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_categories_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "service_categories_name_chk" CHECK (length(btrim("service_categories"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"category_id" uuid,
	"service_code" text NOT NULL,
	"name" text NOT NULL,
	"short_description" text,
	"full_description" text,
	"pricing_type" text DEFAULT 'fixed' NOT NULL,
	"default_price" numeric(14, 2) DEFAULT '0' NOT NULL,
	"currency" text DEFAULT 'INR' NOT NULL,
	"default_discount_type" text DEFAULT 'none' NOT NULL,
	"default_discount_value" numeric(14, 2) DEFAULT '0' NOT NULL,
	"default_tax_rate" numeric(7, 4) DEFAULT '0' NOT NULL,
	"default_duration" text,
	"scope_summary" text,
	"deliverables" text,
	"inclusions" text,
	"exclusions" text,
	"commercial_terms" text,
	"template_id" uuid,
	"status" text DEFAULT 'Active' NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "services_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "services_company_code_unique" UNIQUE("company_id","service_code"),
	CONSTRAINT "services_name_chk" CHECK (length(btrim("services"."name")) > 0),
	CONSTRAINT "services_pricing_type_chk" CHECK (pricing_type IN ('fixed', 'starting_from', 'hourly', 'monthly', 'custom')),
	CONSTRAINT "services_discount_type_chk" CHECK (default_discount_type IN ('none', 'percent', 'fixed')),
	CONSTRAINT "services_status_chk" CHECK (status IN ('Active', 'Archived')),
	CONSTRAINT "services_default_price_chk" CHECK ("services"."default_price" >= 0),
	CONSTRAINT "services_default_discount_chk" CHECK ("services"."default_discount_value" >= 0),
	CONSTRAINT "services_default_tax_chk" CHECK ("services"."default_tax_rate" >= 0)
);
--> statement-breakpoint
ALTER TABLE "quotation_communications" ADD CONSTRAINT "quotation_communications_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_communications" ADD CONSTRAINT "quotation_communications_sent_by_user_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_communications" ADD CONSTRAINT "qc_quotation_company_fk" FOREIGN KEY ("quotation_id","company_id") REFERENCES "public"."quotations"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_communications" ADD CONSTRAINT "qc_version_company_fk" FOREIGN KEY ("quotation_version_id","company_id") REFERENCES "public"."quotation_versions"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_decisions" ADD CONSTRAINT "quotation_decisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_decisions" ADD CONSTRAINT "qd_quotation_company_fk" FOREIGN KEY ("quotation_id","company_id") REFERENCES "public"."quotations"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_decisions" ADD CONSTRAINT "qd_version_company_fk" FOREIGN KEY ("quotation_version_id","company_id") REFERENCES "public"."quotation_versions"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_decisions" ADD CONSTRAINT "qd_option_company_fk" FOREIGN KEY ("selected_option_id","company_id") REFERENCES "public"."quotation_options"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD CONSTRAINT "quotation_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD CONSTRAINT "qi_version_company_fk" FOREIGN KEY ("quotation_version_id","company_id") REFERENCES "public"."quotation_versions"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD CONSTRAINT "qi_option_company_fk" FOREIGN KEY ("option_id","company_id") REFERENCES "public"."quotation_options"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD CONSTRAINT "qi_service_company_fk" FOREIGN KEY ("service_id","company_id") REFERENCES "public"."services"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_options" ADD CONSTRAINT "quotation_options_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_options" ADD CONSTRAINT "qo_version_company_fk" FOREIGN KEY ("quotation_version_id","company_id") REFERENCES "public"."quotation_versions"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_project_links" ADD CONSTRAINT "quotation_project_links_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_project_links" ADD CONSTRAINT "quotation_project_links_converted_by_user_id_fk" FOREIGN KEY ("converted_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_project_links" ADD CONSTRAINT "qpl_quotation_company_fk" FOREIGN KEY ("quotation_id","company_id") REFERENCES "public"."quotations"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_project_links" ADD CONSTRAINT "qpl_version_company_fk" FOREIGN KEY ("quotation_version_id","company_id") REFERENCES "public"."quotation_versions"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_project_links" ADD CONSTRAINT "qpl_option_company_fk" FOREIGN KEY ("selected_option_id","company_id") REFERENCES "public"."quotation_options"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_project_links" ADD CONSTRAINT "qpl_project_company_fk" FOREIGN KEY ("project_id","company_id") REFERENCES "public"."projects"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_project_links" ADD CONSTRAINT "qpl_invoice_company_fk" FOREIGN KEY ("invoice_id","company_id") REFERENCES "public"."invoices"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_template_versions" ADD CONSTRAINT "quotation_template_versions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_template_versions" ADD CONSTRAINT "quotation_template_versions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_template_versions" ADD CONSTRAINT "qtv_template_company_fk" FOREIGN KEY ("template_id","company_id") REFERENCES "public"."quotation_templates"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_templates" ADD CONSTRAINT "quotation_templates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_versions" ADD CONSTRAINT "quotation_versions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_versions" ADD CONSTRAINT "quotation_versions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_versions" ADD CONSTRAINT "quotation_versions_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_versions" ADD CONSTRAINT "qv_quotation_company_fk" FOREIGN KEY ("quotation_id","company_id") REFERENCES "public"."quotations"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_versions" ADD CONSTRAINT "qv_template_version_company_fk" FOREIGN KEY ("template_version_id","company_id") REFERENCES "public"."quotation_template_versions"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_versions" ADD CONSTRAINT "qv_pdf_file_company_fk" FOREIGN KEY ("pdf_file_id","company_id") REFERENCES "public"."files"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_client_company_fk" FOREIGN KEY ("client_id","company_id") REFERENCES "public"."clients"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_owner_company_fk" FOREIGN KEY ("owner_employee_id","company_id") REFERENCES "public"."employees"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_categories" ADD CONSTRAINT "service_categories_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_category_company_fk" FOREIGN KEY ("category_id","company_id") REFERENCES "public"."service_categories"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_template_company_fk" FOREIGN KEY ("template_id","company_id") REFERENCES "public"."quotation_templates"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "qc_quotation_idx" ON "quotation_communications" USING btree ("quotation_id","created_at");--> statement-breakpoint
CREATE INDEX "qc_provider_msg_idx" ON "quotation_communications" USING btree ("provider_message_id");--> statement-breakpoint
CREATE INDEX "qd_quotation_idx" ON "quotation_decisions" USING btree ("quotation_id","created_at");--> statement-breakpoint
CREATE INDEX "qi_option_idx" ON "quotation_items" USING btree ("option_id","position");--> statement-breakpoint
CREATE INDEX "qi_version_idx" ON "quotation_items" USING btree ("quotation_version_id");--> statement-breakpoint
CREATE INDEX "qo_version_idx" ON "quotation_options" USING btree ("quotation_version_id","position");--> statement-breakpoint
CREATE INDEX "qpl_project_idx" ON "quotation_project_links" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "qtv_template_idx" ON "quotation_template_versions" USING btree ("template_id","version_number");--> statement-breakpoint
CREATE INDEX "quotation_templates_company_status_idx" ON "quotation_templates" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "qv_quotation_idx" ON "quotation_versions" USING btree ("quotation_id","version_number");--> statement-breakpoint
CREATE UNIQUE INDEX "quotations_public_token_hash_idx" ON "quotations" USING btree ("public_token_hash") WHERE "quotations"."public_token_hash" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "quotations_company_status_idx" ON "quotations" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "quotations_company_client_idx" ON "quotations" USING btree ("company_id","client_id");--> statement-breakpoint
CREATE INDEX "quotations_company_valid_until_idx" ON "quotations" USING btree ("company_id","valid_until");--> statement-breakpoint
CREATE INDEX "service_categories_company_idx" ON "service_categories" USING btree ("company_id","sort_order");--> statement-breakpoint
CREATE INDEX "services_company_status_idx" ON "services" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "services_category_idx" ON "services" USING btree ("category_id");