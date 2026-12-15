ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "username" varchar(64);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "password_hash" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "password_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "sessions_valid_after" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "failed_logins" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "locked_until" timestamp with time zone;--> statement-breakpoint
-- Backfill a username for every existing person: their FIRST NAME in lowercase ("Aina Abdullah" -> aina,
-- "Farid Hassan" -> farid). People are handled in id order, so the later person gets the clash handling:
-- first name + "." + first letter of the surname ("aina.r"); if that is taken too, or there is no surname, a
-- number is added ("aina.r2", "aina2"). A name with no usable letters gets "user", "user2", ... and a first name
-- shorter than 2 characters is treated as taken (so "J Smith" -> "j.s").
-- Same rule as usernameFromName() in src/lib/login/username.ts.
DO $backfill$
DECLARE
  r record;
  words text[];
  base text;
  initial text;
  stem text;
  cand text;
  n integer;
BEGIN
  FOR r IN SELECT "id", "name" FROM "users" WHERE "username" IS NULL ORDER BY "id" LOOP
    words := regexp_split_to_array(btrim(lower(coalesce(r."name", ''))), '\s+');
    base := left(regexp_replace(regexp_replace(words[1], '[^a-z0-9_-]', '', 'g'), '^[-_]+|[-_]+$', '', 'g'), 50);
    initial := '';
    IF array_length(words, 1) > 1 THEN
      initial := left(regexp_replace(words[array_length(words, 1)], '[^a-z0-9]', '', 'g'), 1);
    END IF;
    cand := NULL;
    IF base = '' THEN
      stem := 'user';
    ELSE
      IF length(base) >= 2 AND NOT EXISTS (SELECT 1 FROM "users" x WHERE x."username" = base) THEN
        cand := base;
      END IF;
      stem := CASE WHEN initial <> '' THEN base || '.' || initial ELSE base END;
    END IF;
    IF cand IS NULL AND length(stem) >= 2 AND (base = '' OR initial <> '' OR length(base) >= 2)
       AND NOT EXISTS (SELECT 1 FROM "users" x WHERE x."username" = stem) THEN
      cand := stem;
    END IF;
    n := 2;
    WHILE cand IS NULL LOOP
      IF NOT EXISTS (SELECT 1 FROM "users" x WHERE x."username" = stem || n) THEN
        cand := stem || n;
      END IF;
      n := n + 1;
    END LOOP;
    UPDATE "users" SET "username" = cand WHERE "id" = r."id";
  END LOOP;
END
$backfill$;--> statement-breakpoint
CREATE UNIQUE INDEX "users_username_uq" ON "users" USING btree ("username");