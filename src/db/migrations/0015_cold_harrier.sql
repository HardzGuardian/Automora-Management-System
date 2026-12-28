ALTER TYPE "public"."employee_payment_type" ADD VALUE 'internship_stipend' BEFORE 'salary_advance';--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "employment_type" text DEFAULT 'Employee' NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "internship_end_date" date;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "internship_mentor" text;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_type_chk" CHECK (employment_type IN ('Employee', 'Internship'));