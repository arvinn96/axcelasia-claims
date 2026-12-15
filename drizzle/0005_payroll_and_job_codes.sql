ALTER TABLE "users" ADD COLUMN "is_payroll" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "job_codes" ADD COLUMN "activated_once" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE "job_codes" AS j SET "activated_once" = true
WHERE j."status" = 'active' OR EXISTS (
  SELECT 1 FROM "audit_log" AS a
  WHERE a."entity" = 'job_code' AND a."entity_id" = j."id"
    AND (a."before"->>'status' = 'active' OR a."after"->>'status' = 'active')
);
--> statement-breakpoint
CREATE TABLE "payroll_runs" (
  "id" serial PRIMARY KEY NOT NULL,
  "created_by_id" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "period_start" date,
  "period_end" date,
  "items" jsonb NOT NULL,
  "downloaded_at" timestamp with time zone,
  "paid_at" timestamp with time zone,
  "paid_by_id" integer,
  "payment_date" date,
  "payment_ref" text,
  "voided_at" timestamp with time zone,
  "voided_on" date,
  "voided_by_id" integer,
  "void_reason" text,
  "export_batch_id" integer,
  "reversal_batch_id" integer,
  "payable_code" text,
  "clearing_code" text
);
--> statement-breakpoint
ALTER TABLE "claims" ADD COLUMN "payroll_run_id" integer;
--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_payroll_run_id_payroll_runs_id_fk" FOREIGN KEY ("payroll_run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;
