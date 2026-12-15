CREATE TYPE "public"."advance_status" AS ENUM('pending', 'approved', 'rejected', 'paid', 'settled');--> statement-breakpoint
CREATE TYPE "public"."attachment_status" AS ENUM('unsorted', 'linked', 'set_aside');--> statement-breakpoint
CREATE TYPE "public"."billing_basis" AS ENUM('percent_fee', 'itemised', 'fixed', 'not_billable');--> statement-breakpoint
CREATE TYPE "public"."billing_status" AS ENUM('na', 'ready', 'billed', 'not_recoverable');--> statement-breakpoint
CREATE TYPE "public"."category_kind" AS ENUM('project', 'benefit');--> statement-breakpoint
CREATE TYPE "public"."check_result" AS ENUM('green', 'amber', 'red');--> statement-breakpoint
CREATE TYPE "public"."claim_status" AS ENUM('draft', 'submitted', 'with_approver', 'returned', 'rejected', 'approved', 'processed');--> statement-breakpoint
CREATE TYPE "public"."job_role" AS ENUM('member', 'approver', 'lead');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('draft', 'active');--> statement-breakpoint
CREATE TYPE "public"."line_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."policy_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TYPE "public"."rule_type" AS ENUM('rate_per_unit', 'cap_per_transaction', 'cap_per_day', 'cap_per_month', 'cap_per_year', 'receipt_threshold', 'not_claimable');--> statement-breakpoint
CREATE TYPE "public"."setting_level" AS ENUM('firm', 'client', 'job');--> statement-breakpoint
CREATE TYPE "public"."unit" AS ENUM('amount', 'km', 'days');--> statement-breakpoint
CREATE TABLE "advances" (
	"id" serial PRIMARY KEY NOT NULL,
	"claimant_id" integer NOT NULL,
	"job_code_id" integer,
	"amount" numeric(14, 2) NOT NULL,
	"reason" text NOT NULL,
	"status" "advance_status" DEFAULT 'pending' NOT NULL,
	"approver_id" integer,
	"approver_comment" text,
	"paid_date" date,
	"payment_ref" text,
	"amount_settled" numeric(14, 2) DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" serial PRIMARY KEY NOT NULL,
	"claim_id" integer NOT NULL,
	"claim_line_id" integer,
	"actor_id" integer NOT NULL,
	"action" varchar(24) NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attachments" (
	"id" serial PRIMARY KEY NOT NULL,
	"claim_line_id" integer,
	"claim_id" integer,
	"uploader_id" integer NOT NULL,
	"file_name" text NOT NULL,
	"file_path" text NOT NULL,
	"mime" text,
	"size" integer,
	"sha256" varchar(64) NOT NULL,
	"status" "attachment_status" DEFAULT 'unsorted' NOT NULL,
	"extracted" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"actor_id" integer,
	"entity" varchar(48) NOT NULL,
	"entity_id" integer,
	"action" varchar(48) NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_allocations" (
	"id" serial PRIMARY KEY NOT NULL,
	"billing_entry_id" integer NOT NULL,
	"claim_line_id" integer NOT NULL,
	"amount" numeric(14, 2) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"job_code_id" integer NOT NULL,
	"invoice_no" text NOT NULL,
	"invoice_date" date NOT NULL,
	"proposed_amount" numeric(14, 2),
	"amount_billed" numeric(14, 2) DEFAULT 0 NOT NULL,
	"not_recoverable_amount" numeric(14, 2) DEFAULT 0 NOT NULL,
	"difference_reason" text,
	"notes" text,
	"recorded_by_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_rate_cards" (
	"id" serial PRIMARY KEY NOT NULL,
	"level" "setting_level" DEFAULT 'firm' NOT NULL,
	"scope_id" integer,
	"category_id" integer NOT NULL,
	"rate" numeric(12, 4),
	"markup_percent" numeric(12, 4) DEFAULT 0 NOT NULL,
	"effective_from" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "category_subtypes" (
	"id" serial PRIMARY KEY NOT NULL,
	"category_id" integer NOT NULL,
	"name" text NOT NULL,
	"gl_chargeable_id" integer,
	"gl_non_chargeable_id" integer,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "checks" (
	"id" serial PRIMARY KEY NOT NULL,
	"claim_id" integer NOT NULL,
	"claim_line_id" integer,
	"check_type" varchar(40) NOT NULL,
	"result" "check_result" NOT NULL,
	"message" text NOT NULL,
	"clause_ref" text,
	"source" varchar(8) DEFAULT 'rule' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "claim_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"claim_id" integer NOT NULL,
	"expense_date" date NOT NULL,
	"category_id" integer NOT NULL,
	"subtype_id" integer,
	"description" text,
	"quantity" numeric(12, 4),
	"unit_rate" numeric(12, 4),
	"currency" varchar(3) DEFAULT 'MYR' NOT NULL,
	"fx_rate" numeric(12, 4) DEFAULT 1 NOT NULL,
	"amount_requested" numeric(14, 2) DEFAULT 0 NOT NULL,
	"amount_myr" numeric(14, 2) DEFAULT 0 NOT NULL,
	"amount_claimable" numeric(14, 2) DEFAULT 0 NOT NULL,
	"amount_approved" numeric(14, 2),
	"calc_note" text,
	"chargeable" boolean DEFAULT true NOT NULL,
	"policy_version_id" integer,
	"gl_account_id" integer,
	"client_site_id" integer,
	"site_visit_plan_id" integer,
	"approver_remark" text,
	"line_status" "line_status" DEFAULT 'pending' NOT NULL,
	"billing_status" "billing_status" DEFAULT 'na' NOT NULL,
	"export_batch_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "claims" (
	"id" serial PRIMARY KEY NOT NULL,
	"claim_no" varchar(32) NOT NULL,
	"claimant_id" integer NOT NULL,
	"prepared_by_id" integer,
	"job_code_id" integer,
	"title" text,
	"status" "claim_status" DEFAULT 'draft' NOT NULL,
	"total_requested" numeric(14, 2) DEFAULT 0 NOT NULL,
	"total_claimable" numeric(14, 2) DEFAULT 0 NOT NULL,
	"total_approved" numeric(14, 2),
	"submitted_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"decided_by_id" integer,
	"processed_at" date,
	"payment_ref" text,
	"processed_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "client_sites" (
	"id" serial PRIMARY KEY NOT NULL,
	"job_code_id" integer NOT NULL,
	"label" text NOT NULL,
	"address" text NOT NULL,
	"lat" double precision,
	"lng" double precision,
	"return_km_from_office" numeric(12, 4),
	"measured_by" varchar(16) DEFAULT 'manual' NOT NULL,
	"created_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(32) NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delegations" (
	"id" serial PRIMARY KEY NOT NULL,
	"delegate_id" integer NOT NULL,
	"on_behalf_of_id" integer NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "expense_categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(40) NOT NULL,
	"name" text NOT NULL,
	"kind" "category_kind" NOT NULL,
	"unit" "unit" DEFAULT 'amount' NOT NULL,
	"needs_receipt" boolean DEFAULT true NOT NULL,
	"is_mileage" boolean DEFAULT false NOT NULL,
	"is_toll" boolean DEFAULT false NOT NULL,
	"gl_chargeable_id" integer,
	"gl_non_chargeable_id" integer,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "export_batches" (
	"id" serial PRIMARY KEY NOT NULL,
	"batch_no" varchar(32) NOT NULL,
	"posting_date" date NOT NULL,
	"line_count" integer NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"file_path" text,
	"exported_by_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gl_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(32) NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_code_members" (
	"id" serial PRIMARY KEY NOT NULL,
	"job_code_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"role" "job_role" DEFAULT 'member' NOT NULL,
	"added_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_codes" (
	"id" serial PRIMARY KEY NOT NULL,
	"stream_id" integer NOT NULL,
	"code" varchar(40) NOT NULL,
	"name" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"buffer_days" integer DEFAULT 30 NOT NULL,
	"status" "job_status" DEFAULT 'draft' NOT NULL,
	"billable" boolean DEFAULT true NOT NULL,
	"engagement_fee" numeric(14, 2),
	"billing_basis" "billing_basis" DEFAULT 'percent_fee' NOT NULL,
	"billing_percent" numeric(12, 4),
	"fixed_billing_amount" numeric(14, 2),
	"confidential" boolean DEFAULT false NOT NULL,
	"code_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"message" text NOT NULL,
	"link" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "offices" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"address" text NOT NULL,
	"lat" double precision,
	"lng" double precision,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "policy_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"policy_version_id" integer NOT NULL,
	"category_id" integer NOT NULL,
	"subtype_id" integer,
	"grade" varchar(32),
	"rule_type" "rule_type" NOT NULL,
	"amount" numeric(12, 4),
	"clause_ref" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "policy_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"version_no" integer NOT NULL,
	"title" text NOT NULL,
	"effective_from" date NOT NULL,
	"status" "policy_status" DEFAULT 'draft' NOT NULL,
	"file_path" text,
	"file_name" text,
	"notes" text,
	"published_by_id" integer,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" varchar(64) NOT NULL,
	"value" jsonb NOT NULL,
	"level" "setting_level" DEFAULT 'firm' NOT NULL,
	"scope_id" integer,
	"effective_from" date NOT NULL,
	"changed_by_id" integer,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_visit_days" (
	"id" serial PRIMARY KEY NOT NULL,
	"plan_id" integer NOT NULL,
	"client_site_id" integer NOT NULL,
	"visit_date" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_visit_plans" (
	"id" serial PRIMARY KEY NOT NULL,
	"claimant_id" integer NOT NULL,
	"job_code_id" integer NOT NULL,
	"start_office_id" integer NOT NULL,
	"category_id" integer NOT NULL,
	"claim_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "streams" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_id" integer NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"employee_no" varchar(32),
	"email" text NOT NULL,
	"name" text NOT NULL,
	"title" text,
	"grade" varchar(32),
	"is_admin" boolean DEFAULT false NOT NULL,
	"is_finance" boolean DEFAULT false NOT NULL,
	"reports_to_id" integer,
	"base_office_id" integer,
	"home_address" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "lines_claim_idx" ON "claim_lines" USING btree ("claim_id");--> statement-breakpoint
CREATE UNIQUE INDEX "claims_no_uq" ON "claims" USING btree ("claim_no");--> statement-breakpoint
CREATE INDEX "claims_claimant_idx" ON "claims" USING btree ("claimant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "gl_code_uq" ON "gl_accounts" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "job_members_uq" ON "job_code_members" USING btree ("job_code_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "job_codes_code_uq" ON "job_codes" USING btree ("code");--> statement-breakpoint
CREATE INDEX "settings_key_idx" ON "settings" USING btree ("key");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree ("email");