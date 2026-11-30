CREATE TYPE "public"."expense_funding_source" AS ENUM('company_account', 'partner_personal', 'employee_advance');--> statement-breakpoint
CREATE TYPE "public"."finance_approval_status" AS ENUM('not_required', 'pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."financial_account_type" AS ENUM('bank', 'cash', 'upi_wallet', 'credit_card', 'petty_cash', 'other');--> statement-breakpoint
CREATE TYPE "public"."payee_type" AS ENUM('vendor', 'contractor', 'partner', 'utility', 'subscription', 'government', 'other');--> statement-breakpoint
CREATE TYPE "public"."account_reconciliation_status" AS ENUM('in_progress', 'completed');--> statement-breakpoint
CREATE TYPE "public"."account_transaction_category" AS ENUM('invoice_receipt', 'client_advance', 'expense_payment', 'partner_reimbursement', 'employee_payment', 'client_refund', 'payee_refund', 'transfer_in', 'transfer_out', 'opening_balance', 'adjustment');--> statement-breakpoint
CREATE TYPE "public"."account_transaction_direction" AS ENUM('inflow', 'outflow');--> statement-breakpoint
CREATE TYPE "public"."account_transaction_status" AS ENUM('posted', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."account_transfer_status" AS ENUM('completed', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."approval_entity_type" AS ENUM('expense', 'partner_claim', 'employee_payment', 'refund', 'transfer');--> statement-breakpoint
CREATE TYPE "public"."employee_payment_status" AS ENUM('pending_approval', 'approved', 'partially_paid', 'paid', 'cancelled', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."employee_payment_type" AS ENUM('monthly_salary', 'salary_advance', 'bonus', 'incentive', 'reimbursement', 'allowance', 'freelance_fee', 'other');--> statement-breakpoint
CREATE TYPE "public"."partner_claim_status" AS ENUM('submitted', 'approved', 'rejected', 'queried', 'partially_reimbursed', 'reimbursed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."reconciliation_line_match_status" AS ENUM('unmatched', 'matched', 'excluded');--> statement-breakpoint
CREATE TYPE "public"."refund_direction" AS ENUM('client_refund', 'payee_refund');--> statement-breakpoint
CREATE TYPE "public"."refund_status" AS ENUM('pending', 'confirmed', 'reversed');--> statement-breakpoint
CREATE TABLE "financial_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code" text,
	"type" "financial_account_type" DEFAULT 'bank' NOT NULL,
	"currency" text DEFAULT 'INR' NOT NULL,
	"opening_balance" numeric(14, 2) DEFAULT '0' NOT NULL,
	"opening_balance_date" date,
	"institution_name" text,
	"account_number_last4" text,
	"upi_id" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text,
	CONSTRAINT "financial_accounts_id_company_unique" UNIQUE("id","company_id")
);
--> statement-breakpoint
CREATE TABLE "payees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" "payee_type" DEFAULT 'vendor' NOT NULL,
	"email" text,
	"phone" text,
	"tax_id" text,
	"default_category_id" uuid,
	"default_payment_method" "finance_payment_method",
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text,
	CONSTRAINT "payees_id_company_unique" UNIQUE("id","company_id")
);
--> statement-breakpoint
CREATE TABLE "account_reconciliation_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"reconciliation_id" uuid NOT NULL,
	"line_date" date NOT NULL,
	"description" text NOT NULL,
	"reference" text,
	"amount" numeric(14, 2) NOT NULL,
	"direction" "account_transaction_direction" NOT NULL,
	"matched_transaction_id" uuid,
	"match_status" "reconciliation_line_match_status" DEFAULT 'unmatched' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reconciliation_lines_amount_positive" CHECK ("account_reconciliation_lines"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "account_reconciliations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"statement_start_date" date NOT NULL,
	"statement_end_date" date NOT NULL,
	"statement_opening_balance" numeric(14, 2) NOT NULL,
	"statement_closing_balance" numeric(14, 2) NOT NULL,
	"book_balance_snapshot" numeric(14, 2) NOT NULL,
	"matched_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"unreconciled_difference" numeric(14, 2) DEFAULT '0' NOT NULL,
	"status" "account_reconciliation_status" DEFAULT 'in_progress' NOT NULL,
	"completed_at" timestamp with time zone,
	"completed_by" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text,
	CONSTRAINT "account_reconciliations_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "account_reconciliations_date_order" CHECK ("account_reconciliations"."statement_end_date" >= "account_reconciliations"."statement_start_date")
);
--> statement-breakpoint
CREATE TABLE "account_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"transaction_code" text NOT NULL,
	"account_id" uuid NOT NULL,
	"direction" "account_transaction_direction" NOT NULL,
	"category" "account_transaction_category" NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" text DEFAULT 'INR' NOT NULL,
	"transaction_date" date NOT NULL,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"method" "finance_payment_method",
	"reference" text,
	"counterparty_name" text,
	"description" text NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"client_id" uuid,
	"project_id" uuid,
	"payee_id" uuid,
	"employee_id" uuid,
	"category_id" uuid,
	"status" "account_transaction_status" DEFAULT 'posted' NOT NULL,
	"reversal_of_id" uuid,
	"reversed_at" timestamp with time zone,
	"reversed_by" text,
	"reverse_reason" text,
	"is_reconciled" boolean DEFAULT false NOT NULL,
	"reconciled_at" timestamp with time zone,
	"reconciliation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text,
	CONSTRAINT "account_transactions_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "account_transactions_amount_positive" CHECK ("account_transactions"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "account_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"transfer_code" text NOT NULL,
	"from_account_id" uuid NOT NULL,
	"to_account_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"transfer_date" date NOT NULL,
	"method" "finance_payment_method" DEFAULT 'bank_transfer' NOT NULL,
	"reference" text,
	"notes" text,
	"status" "account_transfer_status" DEFAULT 'completed' NOT NULL,
	"reversed_at" timestamp with time zone,
	"reversed_by" text,
	"reverse_reason" text,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text,
	CONSTRAINT "account_transfers_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "account_transfers_distinct_accounts" CHECK ("account_transfers"."from_account_id" <> "account_transfers"."to_account_id"),
	CONSTRAINT "account_transfers_amount_positive" CHECK ("account_transfers"."amount" > 0),
	CONSTRAINT "account_transfers_reversal_metadata" CHECK ("account_transfers"."status" <> 'reversed' OR ("account_transfers"."reversed_at" IS NOT NULL AND "account_transfers"."reversed_by" IS NOT NULL AND "account_transfers"."reverse_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "employee_payment_disbursements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_payment_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"payment_date" date NOT NULL,
	"method" "finance_payment_method" NOT NULL,
	"reference" text,
	"notes" text,
	"status" "finance_payment_status" DEFAULT 'confirmed' NOT NULL,
	"account_transaction_id" uuid,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	"reversed_at" timestamp with time zone,
	"reversed_by" text,
	"reverse_reason" text,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text,
	CONSTRAINT "emp_disbursements_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "emp_disbursements_amount_positive" CHECK ("employee_payment_disbursements"."amount" > 0),
	CONSTRAINT "emp_disbursements_reference_required_for_non_cash" CHECK ("employee_payment_disbursements"."method" = 'cash' OR "employee_payment_disbursements"."reference" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "employee_payment_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"payment_code" text NOT NULL,
	"payment_type" "employee_payment_type" NOT NULL,
	"pay_period_start" date,
	"pay_period_end" date,
	"currency" text DEFAULT 'INR' NOT NULL,
	"gross_amount" numeric(14, 2) NOT NULL,
	"deduction_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"advance_recovery_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"net_amount" numeric(14, 2) NOT NULL,
	"paid_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"status" "employee_payment_status" DEFAULT 'pending_approval' NOT NULL,
	"approval_status" "finance_approval_status" DEFAULT 'pending' NOT NULL,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"rejection_reason" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text,
	CONSTRAINT "employee_payment_records_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "employee_payments_gross_positive" CHECK ("employee_payment_records"."gross_amount" > 0),
	CONSTRAINT "employee_payments_deduction_nonnegative" CHECK ("employee_payment_records"."deduction_amount" >= 0),
	CONSTRAINT "employee_payments_recovery_nonnegative" CHECK ("employee_payment_records"."advance_recovery_amount" >= 0),
	CONSTRAINT "employee_payments_net_nonnegative" CHECK ("employee_payment_records"."net_amount" >= 0),
	CONSTRAINT "employee_payments_net_reconciles" CHECK ("employee_payment_records"."net_amount" = "employee_payment_records"."gross_amount" - "employee_payment_records"."deduction_amount" - "employee_payment_records"."advance_recovery_amount"),
	CONSTRAINT "employee_payments_paid_bounds" CHECK ("employee_payment_records"."paid_amount" >= 0 AND "employee_payment_records"."paid_amount" <= "employee_payment_records"."net_amount")
);
--> statement-breakpoint
CREATE TABLE "expense_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"expense_id" uuid NOT NULL,
	"project_id" uuid,
	"department" text,
	"allocation_percent" numeric(7, 4),
	"allocation_amount" numeric(14, 2) NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	CONSTRAINT "expense_allocations_amount_positive" CHECK ("expense_allocations"."allocation_amount" > 0),
	CONSTRAINT "expense_allocations_target_present" CHECK ("expense_allocations"."project_id" IS NOT NULL OR "expense_allocations"."department" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "finance_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"direction" "refund_direction" NOT NULL,
	"client_id" uuid,
	"invoice_id" uuid,
	"payment_id" uuid,
	"payee_id" uuid,
	"expense_id" uuid,
	"account_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"refund_date" date NOT NULL,
	"method" "finance_payment_method" NOT NULL,
	"reference" text,
	"reason" text NOT NULL,
	"status" "refund_status" DEFAULT 'pending' NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	"reversed_at" timestamp with time zone,
	"reversed_by" text,
	"reverse_reason" text,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text,
	CONSTRAINT "finance_refunds_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "finance_refunds_amount_positive" CHECK ("finance_refunds"."amount" > 0),
	CONSTRAINT "finance_refunds_client_required" CHECK ("finance_refunds"."direction" <> 'client_refund' OR "finance_refunds"."client_id" IS NOT NULL),
	CONSTRAINT "finance_refunds_payee_required" CHECK ("finance_refunds"."direction" <> 'payee_refund' OR ("finance_refunds"."payee_id" IS NOT NULL OR "finance_refunds"."expense_id" IS NOT NULL)),
	CONSTRAINT "finance_refunds_reference_required_for_non_cash" CHECK ("finance_refunds"."method" = 'cash' OR "finance_refunds"."reference" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "financial_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"entity_type" "approval_entity_type" NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"actor_user_id" text NOT NULL,
	"comments" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "financial_approvals_action_chk" CHECK ("financial_approvals"."action" IN ('approved', 'rejected', 'queried', 'submitted', 'resubmitted'))
);
--> statement-breakpoint
CREATE TABLE "partner_expense_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"claim_code" text NOT NULL,
	"partner_employee_id" uuid NOT NULL,
	"expense_id" uuid,
	"project_id" uuid,
	"category_id" uuid,
	"payee_name" text NOT NULL,
	"description" text NOT NULL,
	"expense_date" date NOT NULL,
	"currency" text DEFAULT 'INR' NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"reimbursed_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"status" "partner_claim_status" DEFAULT 'submitted' NOT NULL,
	"receipt_file_id" uuid,
	"submitted_by" text,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"review_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text,
	CONSTRAINT "partner_claims_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "partner_claims_amount_positive" CHECK ("partner_expense_claims"."amount" > 0),
	CONSTRAINT "partner_claims_reimbursed_bounds" CHECK ("partner_expense_claims"."reimbursed_amount" >= 0 AND "partner_expense_claims"."reimbursed_amount" <= "partner_expense_claims"."amount")
);
--> statement-breakpoint
CREATE TABLE "reimbursements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"reimbursement_date" date NOT NULL,
	"method" "finance_payment_method" NOT NULL,
	"reference" text,
	"notes" text,
	"status" "finance_payment_status" DEFAULT 'confirmed' NOT NULL,
	"account_transaction_id" uuid,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	"reversed_at" timestamp with time zone,
	"reversed_by" text,
	"reverse_reason" text,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text,
	CONSTRAINT "reimbursements_id_company_unique" UNIQUE("id","company_id"),
	CONSTRAINT "reimbursements_amount_positive" CHECK ("reimbursements"."amount" > 0),
	CONSTRAINT "reimbursements_reference_required_for_non_cash" CHECK ("reimbursements"."method" = 'cash' OR "reimbursements"."reference" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "salary_advance_recoveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"advance_payment_id" uuid NOT NULL,
	"recovery_payment_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"recovered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	CONSTRAINT "advance_recoveries_amount_positive" CHECK ("salary_advance_recoveries"."amount" > 0),
	CONSTRAINT "advance_recoveries_distinct_records" CHECK ("salary_advance_recoveries"."advance_payment_id" <> "salary_advance_recoveries"."recovery_payment_id")
);
--> statement-breakpoint
ALTER TABLE "payment_allocations" DROP CONSTRAINT "payment_allocations_payment_invoice_company_fk";--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_id_company_invoice_unique";
--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "invoice_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "expense_payments" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "expense_payments" ADD COLUMN "payee_id" uuid;--> statement-breakpoint
ALTER TABLE "expense_payments" ADD COLUMN "partner_claim_id" uuid;--> statement-breakpoint
ALTER TABLE "expense_payments" ADD COLUMN "employee_payment_id" uuid;--> statement-breakpoint
ALTER TABLE "expense_payments" ADD COLUMN "initiated_by" text;--> statement-breakpoint
ALTER TABLE "expense_payments" ADD COLUMN "approved_by" text;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "payee_id" uuid;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "currency" text DEFAULT 'INR' NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "funding_source" "expense_funding_source" DEFAULT 'company_account' NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "partner_employee_id" uuid;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "approval_status" "finance_approval_status" DEFAULT 'not_required' NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "approved_by" text;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "rejection_reason" text;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD COLUMN "service_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD COLUMN "service_name_snapshot" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "client_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "is_advance" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "initiated_by" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "approved_by" text;--> statement-breakpoint
ALTER TABLE "financial_accounts" ADD CONSTRAINT "financial_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_accounts" ADD CONSTRAINT "financial_accounts_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_accounts" ADD CONSTRAINT "financial_accounts_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payees" ADD CONSTRAINT "payees_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payees" ADD CONSTRAINT "payees_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payees" ADD CONSTRAINT "payees_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payees" ADD CONSTRAINT "payees_default_category_company_fk" FOREIGN KEY ("default_category_id","company_id") REFERENCES "public"."expense_categories"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_reconciliation_lines" ADD CONSTRAINT "account_reconciliation_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_reconciliation_lines" ADD CONSTRAINT "reconciliation_lines_reconciliation_fk" FOREIGN KEY ("reconciliation_id","company_id") REFERENCES "public"."account_reconciliations"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_reconciliation_lines" ADD CONSTRAINT "reconciliation_lines_transaction_fk" FOREIGN KEY ("matched_transaction_id","company_id") REFERENCES "public"."account_transactions"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_reconciliations" ADD CONSTRAINT "account_reconciliations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_reconciliations" ADD CONSTRAINT "account_reconciliations_completed_by_user_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_reconciliations" ADD CONSTRAINT "account_reconciliations_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_reconciliations" ADD CONSTRAINT "account_reconciliations_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_reconciliations" ADD CONSTRAINT "account_reconciliations_account_fk" FOREIGN KEY ("account_id","company_id") REFERENCES "public"."financial_accounts"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_reversed_by_user_id_fk" FOREIGN KEY ("reversed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_account_fk" FOREIGN KEY ("account_id","company_id") REFERENCES "public"."financial_accounts"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_client_fk" FOREIGN KEY ("client_id","company_id") REFERENCES "public"."clients"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_project_fk" FOREIGN KEY ("project_id","company_id") REFERENCES "public"."projects"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_payee_fk" FOREIGN KEY ("payee_id","company_id") REFERENCES "public"."payees"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_employee_fk" FOREIGN KEY ("employee_id","company_id") REFERENCES "public"."employees"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_category_fk" FOREIGN KEY ("category_id","company_id") REFERENCES "public"."expense_categories"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_reconciliation_fk" FOREIGN KEY ("reconciliation_id","company_id") REFERENCES "public"."account_reconciliations"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_reversed_by_user_id_fk" FOREIGN KEY ("reversed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_from_account_fk" FOREIGN KEY ("from_account_id","company_id") REFERENCES "public"."financial_accounts"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_to_account_fk" FOREIGN KEY ("to_account_id","company_id") REFERENCES "public"."financial_accounts"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_payment_disbursements" ADD CONSTRAINT "employee_payment_disbursements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_payment_disbursements" ADD CONSTRAINT "employee_payment_disbursements_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_payment_disbursements" ADD CONSTRAINT "employee_payment_disbursements_reversed_by_user_id_fk" FOREIGN KEY ("reversed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_payment_disbursements" ADD CONSTRAINT "employee_payment_disbursements_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_payment_disbursements" ADD CONSTRAINT "employee_payment_disbursements_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_payment_disbursements" ADD CONSTRAINT "emp_disbursements_record_fk" FOREIGN KEY ("employee_payment_id","company_id") REFERENCES "public"."employee_payment_records"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_payment_disbursements" ADD CONSTRAINT "emp_disbursements_account_fk" FOREIGN KEY ("account_id","company_id") REFERENCES "public"."financial_accounts"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_payment_disbursements" ADD CONSTRAINT "emp_disbursements_account_txn_fk" FOREIGN KEY ("account_transaction_id","company_id") REFERENCES "public"."account_transactions"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_payment_records" ADD CONSTRAINT "employee_payment_records_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_payment_records" ADD CONSTRAINT "employee_payment_records_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_payment_records" ADD CONSTRAINT "employee_payment_records_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_payment_records" ADD CONSTRAINT "employee_payment_records_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_payment_records" ADD CONSTRAINT "employee_payment_records_employee_fk" FOREIGN KEY ("employee_id","company_id") REFERENCES "public"."employees"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_allocations" ADD CONSTRAINT "expense_allocations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_allocations" ADD CONSTRAINT "expense_allocations_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_allocations" ADD CONSTRAINT "expense_allocations_expense_fk" FOREIGN KEY ("expense_id","company_id") REFERENCES "public"."expenses"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_allocations" ADD CONSTRAINT "expense_allocations_project_fk" FOREIGN KEY ("project_id","company_id") REFERENCES "public"."projects"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_refunds" ADD CONSTRAINT "finance_refunds_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_refunds" ADD CONSTRAINT "finance_refunds_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_refunds" ADD CONSTRAINT "finance_refunds_reversed_by_user_id_fk" FOREIGN KEY ("reversed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_refunds" ADD CONSTRAINT "finance_refunds_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_refunds" ADD CONSTRAINT "finance_refunds_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_refunds" ADD CONSTRAINT "finance_refunds_client_fk" FOREIGN KEY ("client_id","company_id") REFERENCES "public"."clients"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_refunds" ADD CONSTRAINT "finance_refunds_invoice_fk" FOREIGN KEY ("invoice_id","company_id") REFERENCES "public"."invoices"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_refunds" ADD CONSTRAINT "finance_refunds_payment_fk" FOREIGN KEY ("payment_id","company_id") REFERENCES "public"."payments"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_refunds" ADD CONSTRAINT "finance_refunds_payee_fk" FOREIGN KEY ("payee_id","company_id") REFERENCES "public"."payees"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_refunds" ADD CONSTRAINT "finance_refunds_expense_fk" FOREIGN KEY ("expense_id","company_id") REFERENCES "public"."expenses"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_refunds" ADD CONSTRAINT "finance_refunds_account_fk" FOREIGN KEY ("account_id","company_id") REFERENCES "public"."financial_accounts"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_approvals" ADD CONSTRAINT "financial_approvals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_approvals" ADD CONSTRAINT "financial_approvals_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_expense_claims" ADD CONSTRAINT "partner_expense_claims_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_expense_claims" ADD CONSTRAINT "partner_expense_claims_submitted_by_user_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_expense_claims" ADD CONSTRAINT "partner_expense_claims_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_expense_claims" ADD CONSTRAINT "partner_expense_claims_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_expense_claims" ADD CONSTRAINT "partner_expense_claims_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_expense_claims" ADD CONSTRAINT "partner_claims_employee_fk" FOREIGN KEY ("partner_employee_id","company_id") REFERENCES "public"."employees"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_expense_claims" ADD CONSTRAINT "partner_claims_expense_fk" FOREIGN KEY ("expense_id","company_id") REFERENCES "public"."expenses"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_expense_claims" ADD CONSTRAINT "partner_claims_project_fk" FOREIGN KEY ("project_id","company_id") REFERENCES "public"."projects"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_expense_claims" ADD CONSTRAINT "partner_claims_category_fk" FOREIGN KEY ("category_id","company_id") REFERENCES "public"."expense_categories"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_expense_claims" ADD CONSTRAINT "partner_claims_file_fk" FOREIGN KEY ("receipt_file_id","company_id") REFERENCES "public"."files"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_reversed_by_user_id_fk" FOREIGN KEY ("reversed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_claim_fk" FOREIGN KEY ("claim_id","company_id") REFERENCES "public"."partner_expense_claims"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_account_fk" FOREIGN KEY ("account_id","company_id") REFERENCES "public"."financial_accounts"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_account_txn_fk" FOREIGN KEY ("account_transaction_id","company_id") REFERENCES "public"."account_transactions"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_advance_recoveries" ADD CONSTRAINT "salary_advance_recoveries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_advance_recoveries" ADD CONSTRAINT "salary_advance_recoveries_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_advance_recoveries" ADD CONSTRAINT "advance_recoveries_advance_fk" FOREIGN KEY ("advance_payment_id","company_id") REFERENCES "public"."employee_payment_records"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_advance_recoveries" ADD CONSTRAINT "advance_recoveries_recovery_fk" FOREIGN KEY ("recovery_payment_id","company_id") REFERENCES "public"."employee_payment_records"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "financial_accounts_company_name_unique" ON "financial_accounts" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "financial_accounts_company_active_idx" ON "financial_accounts" USING btree ("company_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "payees_company_name_unique" ON "payees" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "payees_company_active_idx" ON "payees" USING btree ("company_id","is_active");--> statement-breakpoint
CREATE INDEX "payees_company_type_idx" ON "payees" USING btree ("company_id","type");--> statement-breakpoint
CREATE INDEX "reconciliation_lines_reconciliation_idx" ON "account_reconciliation_lines" USING btree ("company_id","reconciliation_id");--> statement-breakpoint
CREATE INDEX "reconciliation_lines_matched_txn_idx" ON "account_reconciliation_lines" USING btree ("matched_transaction_id");--> statement-breakpoint
CREATE INDEX "account_reconciliations_company_account_idx" ON "account_reconciliations" USING btree ("company_id","account_id","statement_end_date");--> statement-breakpoint
CREATE UNIQUE INDEX "account_transactions_company_code_unique" ON "account_transactions" USING btree ("company_id","transaction_code");--> statement-breakpoint
CREATE UNIQUE INDEX "account_transactions_source_unique" ON "account_transactions" USING btree ("company_id","source_type","source_id","direction") WHERE "account_transactions"."reversal_of_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "account_transactions_reversal_unique" ON "account_transactions" USING btree ("company_id","reversal_of_id") WHERE "account_transactions"."reversal_of_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "account_transactions_company_date_idx" ON "account_transactions" USING btree ("company_id","transaction_date");--> statement-breakpoint
CREATE INDEX "account_transactions_company_account_date_idx" ON "account_transactions" USING btree ("company_id","account_id","transaction_date");--> statement-breakpoint
CREATE INDEX "account_transactions_company_category_idx" ON "account_transactions" USING btree ("company_id","category","status");--> statement-breakpoint
CREATE INDEX "account_transactions_source_idx" ON "account_transactions" USING btree ("company_id","source_type","source_id");--> statement-breakpoint
CREATE INDEX "account_transactions_client_idx" ON "account_transactions" USING btree ("company_id","client_id");--> statement-breakpoint
CREATE INDEX "account_transactions_project_idx" ON "account_transactions" USING btree ("company_id","project_id");--> statement-breakpoint
CREATE INDEX "account_transactions_payee_idx" ON "account_transactions" USING btree ("company_id","payee_id");--> statement-breakpoint
CREATE INDEX "account_transactions_employee_idx" ON "account_transactions" USING btree ("company_id","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_transfers_company_code_unique" ON "account_transfers" USING btree ("company_id","transfer_code");--> statement-breakpoint
CREATE INDEX "account_transfers_company_date_idx" ON "account_transfers" USING btree ("company_id","transfer_date");--> statement-breakpoint
CREATE INDEX "account_transfers_from_account_idx" ON "account_transfers" USING btree ("from_account_id");--> statement-breakpoint
CREATE INDEX "account_transfers_to_account_idx" ON "account_transfers" USING btree ("to_account_id");--> statement-breakpoint
CREATE INDEX "emp_disbursements_company_record_idx" ON "employee_payment_disbursements" USING btree ("company_id","employee_payment_id");--> statement-breakpoint
CREATE INDEX "emp_disbursements_company_date_idx" ON "employee_payment_disbursements" USING btree ("company_id","payment_date");--> statement-breakpoint
CREATE UNIQUE INDEX "employee_payment_records_company_code_unique" ON "employee_payment_records" USING btree ("company_id","payment_code");--> statement-breakpoint
CREATE INDEX "employee_payment_records_company_status_idx" ON "employee_payment_records" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "employee_payment_records_employee_idx" ON "employee_payment_records" USING btree ("company_id","employee_id");--> statement-breakpoint
CREATE INDEX "employee_payment_records_type_idx" ON "employee_payment_records" USING btree ("company_id","payment_type");--> statement-breakpoint
CREATE INDEX "expense_allocations_company_expense_idx" ON "expense_allocations" USING btree ("company_id","expense_id");--> statement-breakpoint
CREATE INDEX "expense_allocations_company_project_idx" ON "expense_allocations" USING btree ("company_id","project_id");--> statement-breakpoint
CREATE INDEX "finance_refunds_company_status_idx" ON "finance_refunds" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "finance_refunds_company_date_idx" ON "finance_refunds" USING btree ("company_id","refund_date");--> statement-breakpoint
CREATE INDEX "financial_approvals_company_entity_idx" ON "financial_approvals" USING btree ("company_id","entity_type","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "partner_claims_company_code_unique" ON "partner_expense_claims" USING btree ("company_id","claim_code");--> statement-breakpoint
CREATE INDEX "partner_claims_company_status_idx" ON "partner_expense_claims" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "partner_claims_partner_idx" ON "partner_expense_claims" USING btree ("company_id","partner_employee_id");--> statement-breakpoint
CREATE INDEX "partner_claims_expense_idx" ON "partner_expense_claims" USING btree ("expense_id");--> statement-breakpoint
CREATE INDEX "reimbursements_company_claim_idx" ON "reimbursements" USING btree ("company_id","claim_id");--> statement-breakpoint
CREATE INDEX "reimbursements_company_date_idx" ON "reimbursements" USING btree ("company_id","reimbursement_date");--> statement-breakpoint
CREATE INDEX "advance_recoveries_company_advance_idx" ON "salary_advance_recoveries" USING btree ("company_id","advance_payment_id");--> statement-breakpoint
CREATE INDEX "advance_recoveries_company_recovery_idx" ON "salary_advance_recoveries" USING btree ("company_id","recovery_payment_id");--> statement-breakpoint
ALTER TABLE "expense_payments" ADD CONSTRAINT "expense_payments_initiated_by_user_id_fk" FOREIGN KEY ("initiated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_payments" ADD CONSTRAINT "expense_payments_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_payments" ADD CONSTRAINT "expense_payments_account_company_fk" FOREIGN KEY ("account_id","company_id") REFERENCES "public"."financial_accounts"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_payments" ADD CONSTRAINT "expense_payments_payee_company_fk" FOREIGN KEY ("payee_id","company_id") REFERENCES "public"."payees"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_payee_company_fk" FOREIGN KEY ("payee_id","company_id") REFERENCES "public"."payees"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_partner_employee_company_fk" FOREIGN KEY ("partner_employee_id","company_id") REFERENCES "public"."employees"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_project_company_fk" FOREIGN KEY ("project_id","company_id") REFERENCES "public"."projects"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_service_company_fk" FOREIGN KEY ("service_id","company_id") REFERENCES "public"."services"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_company_fk" FOREIGN KEY ("payment_id","company_id") REFERENCES "public"."payments"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_initiated_by_user_id_fk" FOREIGN KEY ("initiated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_client_company_fk" FOREIGN KEY ("client_id","company_id") REFERENCES "public"."clients"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_account_company_fk" FOREIGN KEY ("account_id","company_id") REFERENCES "public"."financial_accounts"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expense_payments_account_idx" ON "expense_payments" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "expenses_company_approval_idx" ON "expenses" USING btree ("company_id","approval_status");--> statement-breakpoint
CREATE INDEX "expenses_company_funding_idx" ON "expenses" USING btree ("company_id","funding_source");--> statement-breakpoint
CREATE INDEX "expenses_payee_idx" ON "expenses" USING btree ("payee_id");--> statement-breakpoint
CREATE INDEX "invoice_items_company_service_idx" ON "invoice_items" USING btree ("company_id","service_id");--> statement-breakpoint
CREATE INDEX "payment_allocations_company_payment_idx" ON "payment_allocations" USING btree ("company_id","payment_id");--> statement-breakpoint
CREATE INDEX "payments_company_client_idx" ON "payments" USING btree ("company_id","client_id");--> statement-breakpoint
CREATE INDEX "payments_account_idx" ON "payments" USING btree ("account_id");--> statement-breakpoint
UPDATE "payments" p SET "client_id" = i."client_id" FROM "invoices" i WHERE i."id" = p."invoice_id" AND p."client_id" IS NULL;--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "client_id" SET NOT NULL;--> statement-breakpoint
UPDATE "expenses" e SET "currency" = c."currency" FROM "companies" c WHERE c."id" = e."company_id";--> statement-breakpoint
INSERT INTO "financial_accounts" ("company_id", "name", "type", "currency", "opening_balance", "is_default", "is_active")
SELECT c."id", 'Primary Account', 'bank', c."currency", 0, true, true
FROM "companies" c
WHERE NOT EXISTS (
  SELECT 1 FROM "financial_accounts" fa WHERE fa."company_id" = c."id"
);--> statement-breakpoint
UPDATE "payments" p
SET "account_id" = fa."id"
FROM "financial_accounts" fa
WHERE fa."company_id" = p."company_id" AND fa."is_default" = true AND p."account_id" IS NULL;--> statement-breakpoint
UPDATE "expense_payments" ep
SET "account_id" = fa."id"
FROM "financial_accounts" fa
WHERE fa."company_id" = ep."company_id" AND fa."is_default" = true AND ep."account_id" IS NULL;--> statement-breakpoint
WITH existing_movements AS (
  SELECT
    p."company_id",
    p."account_id",
    'inflow'::"account_transaction_direction" AS "direction",
    (CASE WHEN p."is_advance" THEN 'client_advance' ELSE 'invoice_receipt' END)::"account_transaction_category" AS "category",
    p."amount",
    c."currency",
    p."payment_date" AS "transaction_date",
    COALESCE(p."confirmed_at", p."created_at") AS "posted_at",
    p."method",
    p."reference",
    cl."name" AS "counterparty_name",
    COALESCE(i."invoice_number", 'Client Receipt') AS "description",
    'payment' AS "source_type",
    p."id" AS "source_id",
    p."client_id",
    i."project_id",
    NULL::uuid AS "payee_id",
    NULL::uuid AS "category_id",
    p."created_at",
    p."updated_at",
    p."created_by",
    p."updated_by"
  FROM "payments" p
  JOIN "companies" c ON c."id" = p."company_id"
  JOIN "clients" cl ON cl."id" = p."client_id"
  LEFT JOIN "invoices" i ON i."id" = p."invoice_id"
  WHERE p."status" = 'confirmed' AND p."account_id" IS NOT NULL
  UNION ALL
  SELECT
    ep."company_id",
    ep."account_id",
    'outflow'::"account_transaction_direction" AS "direction",
    'expense_payment'::"account_transaction_category" AS "category",
    ep."amount",
    e."currency",
    ep."payment_date" AS "transaction_date",
    COALESCE(ep."confirmed_at", ep."created_at") AS "posted_at",
    ep."method",
    ep."reference",
    e."payee" AS "counterparty_name",
    e."expense_code" || ' — ' || e."description" AS "description",
    'expense_payment' AS "source_type",
    ep."id" AS "source_id",
    NULL::uuid AS "client_id",
    e."project_id",
    ep."payee_id",
    e."category_id",
    ep."created_at",
    ep."updated_at",
    ep."created_by",
    ep."updated_by"
  FROM "expense_payments" ep
  JOIN "expenses" e ON e."id" = ep."expense_id"
  WHERE ep."status" = 'confirmed' AND ep."account_id" IS NOT NULL
),
numbered AS (
  SELECT
    *,
    ROW_NUMBER() OVER (PARTITION BY "company_id" ORDER BY "posted_at", "source_id") AS rn
  FROM existing_movements em
  WHERE NOT EXISTS (
    SELECT 1 FROM "account_transactions" atxn
    WHERE atxn."company_id" = em."company_id"
      AND atxn."source_type" = em."source_type"
      AND atxn."source_id" = em."source_id"
      AND atxn."reversal_of_id" IS NULL
  )
)
INSERT INTO "account_transactions" (
  "company_id", "transaction_code", "account_id", "direction", "category", "amount", "currency",
  "transaction_date", "posted_at", "method", "reference", "counterparty_name", "description",
  "source_type", "source_id", "client_id", "project_id", "payee_id", "category_id",
  "status", "created_at", "updated_at", "created_by", "updated_by"
)
SELECT
  "company_id",
  'TXN-' || LPAD(rn::text, 4, '0'),
  "account_id",
  "direction",
  "category",
  "amount",
  "currency",
  "transaction_date",
  "posted_at",
  "method",
  "reference",
  "counterparty_name",
  "description",
  "source_type",
  "source_id",
  "client_id",
  "project_id",
  "payee_id",
  "category_id",
  'posted',
  "created_at",
  "updated_at",
  "created_by",
  "updated_by"
FROM numbered;--> statement-breakpoint
INSERT INTO "code_sequences" ("company_id", "kind", "next_value")
SELECT atxn."company_id", 'TXN', COUNT(*)::int + 1
FROM "account_transactions" atxn
GROUP BY atxn."company_id"
ON CONFLICT ("company_id", "kind")
DO UPDATE SET "next_value" = GREATEST("code_sequences"."next_value", EXCLUDED."next_value");