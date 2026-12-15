ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "username" varchar(64);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "password_hash" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "password_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "sessions_valid_after" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "failed_logins" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "locked_until" timestamp with time zone;--> statement-breakpoint
-- Backfill a username for every existing person: their name in lowercase, words joined by dots
-- ("Aina Abdullah" -> aina.abdullah, "Mei Ling Chan" -> mei.ling.chan). Names with no usable letters
-- get user<id>. If two people would get the same username, the later ones get ".<id>" added.
-- Same rule as usernameFromName() in src/lib/login/username.ts.
WITH base AS (
  SELECT "id",
    COALESCE(NULLIF(trim(both '.' from left(regexp_replace(lower("name"), '[^a-z0-9]+', '.', 'g'), 50)), ''), 'user' || "id") AS b
  FROM "users"
  WHERE "username" IS NULL
), ranked AS (
  SELECT "id", b, row_number() OVER (PARTITION BY b ORDER BY "id") AS rn FROM base
)
UPDATE "users" AS u
SET "username" = CASE WHEN r.rn = 1 AND NOT EXISTS (SELECT 1 FROM "users" x WHERE x."username" = r.b) THEN r.b ELSE r.b || '.' || u."id" END
FROM ranked AS r
WHERE u."id" = r."id";--> statement-breakpoint
CREATE UNIQUE INDEX "users_username_uq" ON "users" USING btree ("username");