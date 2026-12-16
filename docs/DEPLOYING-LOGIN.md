# After merging: putting username + password sign-in live on Railway

For whoever merges this pull request and runs Railway (a person, or their coding assistant). Plain steps, in order. Do them **before** you point staff at the site, because the moment this code is live, nobody can use anything without signing in.

**The starting-password secret is never written in this repository.** Iain shares the real `INITIAL_PASSWORD_SUFFIX` value with you privately. Do not paste it into a commit, an issue, a pull request, a chat that is saved in the repo, or a screenshot.

## 1. Set the Railway variables first
In Railway: your project → the app service → **Variables**. Set these **before** the deploy, so the new version never starts half-configured.

| Variable | Value | Notes |
| --- | --- | --- |
| `INITIAL_PASSWORD_SUFFIX` | the secret Iain sent you | Everyone's starting password is their **username + this value**. If it is missing, anyone who has not chosen their own password **cannot sign in** (the server log says why). Do not set it to something short or guessable. |
| `SESSION_SECRET` | a long random string (at least 32 random characters) | Signs the sign-in cookies and encrypts saved API keys. Generate one, for example with `openssl rand -hex 32`. **Never change it later** unless you accept that everyone is signed out and the saved API keys must be typed in again. |
| `APP_URL` | the live address, e.g. `https://claims.example.com` | Must start with `https://` so the sign-in cookie is marked secure. |
| `DATABASE_URL` | the Railway Postgres connection string | Usually a reference to the Postgres service's `DATABASE_URL`. |
| `STORAGE_DIR` | `/data/storage` | Needs a Railway **volume mounted at `/data`**, or uploaded receipts are lost on every redeploy. |

Leave these **unset**:
- `REQUIRE_PASSWORD_CHANGE`: unset means nobody is forced to change their starting password (the current decision). Set it to `true` only if you later want everyone to choose their own at first sign-in.
- `DEV_LOGIN`: the "sign in as a sample person" list. It is ignored in production anyway; leave it unset.

Optional: `PASSWORD_LOGIN=false` switches username + password sign-in **off** (Microsoft sign-in only). Only use it once Microsoft sign-in is set up and tested; otherwise nobody can get in.

## 2. Deploy and the database migration

### How migrations actually run (checked in the code)
- This pull request adds one migration: `drizzle/0006_username_password_login.sql` (with `drizzle/meta/0006_snapshot.json` and an entry in `drizzle/meta/_journal.json`).
- **They run automatically, on the first request after the app starts, not at build time.** Railway builds with the `Dockerfile` (`npm run build`) and starts with `npm start` (`next start`). Nothing runs migrations at start-up. The first page that touches the database (opening the sign-in page is enough) calls `getDb()` in `src/db/index.ts`, which runs drizzle's `migrate()` against `DATABASE_URL` and then seeds sample data **only if the database is completely empty**.
- There is no `railway.json`, no pre-deploy command and no `db:migrate` script in the repo, so Railway does not run anything extra. The `npm run db:generate` script only creates migration files, and `npm run db:reset` only wipes the **local** built-in database. Never run `db:reset` against production.
- drizzle applies the whole migration in one transaction and records it in the `drizzle.__drizzle_migrations` table. If it fails, nothing is half-applied; the first request returns an error and the next request tries again. Read the deploy logs if the sign-in page shows an error after a deploy.

### Do this
1. **Back up first.** In Railway, take a Postgres backup (and a volume backup if you have not got a recent one) before the new version runs for the first time. The migration only adds columns and one index and relaxes `email NOT NULL`, but a backup makes rollback simple.
2. Merge, let Railway deploy, then **open the sign-in page once** (`https://<your address>/login`). That first request applies the migration.
3. Confirm it ran. In the Railway Postgres **Data** tab or with `psql`:
   ```sql
   SELECT id, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at;   -- should end with a 7th row (0006)
   SELECT id, name, username FROM users ORDER BY id;                              -- every row should have a username
   ```

### If you would rather run the migration by hand (or it did not run)
From a copy of the repo with `npm ci` done, pointing at the production database (use the **public** connection string when running from your own computer):
```bash
DATABASE_URL='postgres://...' node -e '
const { Pool } = require("pg");
const { drizzle } = require("drizzle-orm/node-postgres");
const { migrate } = require("drizzle-orm/node-postgres/migrator");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
migrate(drizzle(pool), { migrationsFolder: "drizzle" })
  .then(() => { console.log("Migrations done"); return pool.end(); })
  .catch((e) => { console.error("Migration failed:", e.code || e.message); process.exit(1); });
'
```
This is the same call the app makes. (We checked that this command loads and reaches the database step; it has not been run against a real Postgres server. Running it twice is harmless: applied migrations are skipped.)

### If `main` has gained its own migration since this branch was made
- At the time of writing, `main` has migrations 0000 to 0005 only, and this branch adds 0006. **If `main` now also has a `0006_...` file, this one must be renumbered or regenerated** before merging. Do not leave two files with the same number.
- Order matters, not just numbers. drizzle only runs a migration whose `"when"` timestamp in `drizzle/meta/_journal.json` is **later than the newest one already applied** to that database. If `main` has an applied migration with a later timestamp than this one, **this migration would be silently skipped** and sign-in would then fail because the `username` column is missing. After merging, make sure this migration's entry is last in `_journal.json` with the latest timestamp (regenerate it with `npm run db:generate` if unsure), and use step 3 above to confirm it was applied.
- Never edit a migration that has already been applied to a real database; add a new one instead.

### How existing people get usernames
The migration fills in a username for **every existing person** (active or not) who has none, in order of their id: their **first name in lowercase**, so *Aina Abdullah* becomes `aina` and *Farid Hassan* becomes `farid`. If the first name is already taken, the first letter of the surname is added (`aina.r`); if that is taken too, or there is no surname, a number is added (`aina.r2`, `aina2`). A name with no usable letters becomes `user`, `user2`, and a one-letter first name is treated as taken (*J Smith* becomes `j.s`). Accents and non-Latin letters are dropped (*Zoë* becomes `zo`), so check those by hand. The person who comes first (lowest id) gets the plain first name.
Their **starting password** is the username (lowercase) + `INITIAL_PASSWORD_SUFFIX`. Typing the username is not case-sensitive; the password is. Nobody has a stored password yet, so everyone can sign in with the starting password as soon as the deploy is done.

## 3. Check that everyone has a username
1. Sign in as an administrator (the real one, not the sample "Aina").
2. **Admin → People**: every person should show a username in the Username column and a **Starting password** badge. A **No username** badge means that person cannot sign in yet.
3. Open a person to change their username (they must be unique). Changing a username also changes their starting password, because it is built from the username.
4. On the same page, the **Sign-in** card has:
   - **Reset password**: puts the person back on their starting password, signs them out everywhere and unlocks them. (They are only forced to choose a new password if `REQUIRE_PASSWORD_CHANGE=true`.)
   - **Unlock**: clears a lockout (5 wrong passwords in a row lock a username for 15 minutes) without changing the password.
5. Give each person their username and tell them their starting password pattern privately. Anyone can change their own password with **Change password** at the top of the screen.

## 4. Smoke test (five minutes)
Do this in a private/incognito window.
1. **Anonymous redirects:** open `https://<address>/`, `/claims` and `/admin/users` without signing in. Each must send you to `/login`. Opening `/api/files/1` must answer **401**, not a file.
2. **Wrong password is rejected:** sign in as a real username with a wrong password. You must see "Username or password is incorrect." and stay on the sign-in page.
3. **Correct sign-in works:** sign in with username + starting password. You land on the home page (no forced password screen) and the top bar shows your name and **Change password**.
4. **Sign out** works and `/claims` afterwards sends you back to `/login`.
5. The old "pick a person" list must **not** appear on the sign-in page.
If step 3 fails for everyone, check `INITIAL_PASSWORD_SUFFIX` is set on the service (Railway logs show `[auth] Password sign-in refused ... INITIAL_PASSWORD_SUFFIX is not set`).

## 5. Only then, add the Google keys
Sign in as an administrator → **Admin → Integrations**:
- **Google Gemini** (reads receipts, toll statements and policy documents): paste the key and press **Test**.
- **Google Maps** (distances and tolls): paste a key that is restricted to the **Routes API** and press **Test**.
Keys are stored encrypted (using `SESSION_SECRET`) and never shown again. Doing this **after** sign-in works means nobody can reach the pages that spend money on those keys without an account. Without the keys everything else still works.

## 6. Rollback
- **Code:** revert this pull request's merge commit (or redeploy the previous Railway deployment).
- ⚠️ **The old version has no sign-in.** Going back to the old code brings back the "pick a person" list for anyone who can reach the site. If you roll back, take the site offline or limit access (for example remove the public domain) until a fixed version is deployed.
- **Database:** nothing needs undoing. The migration only **adds** columns (`username`, `password_hash`, `must_change_password`, `password_changed_at`, `sessions_valid_after`, `failed_logins`, `locked_until`) and one unique index, and makes `email` optional. The old code ignores them. If you really want them gone, after reverting the code run:
  ```sql
  ALTER TABLE users DROP COLUMN username, DROP COLUMN password_hash, DROP COLUMN must_change_password,
    DROP COLUMN password_changed_at, DROP COLUMN sessions_valid_after, DROP COLUMN failed_logins, DROP COLUMN locked_until;
  DELETE FROM drizzle.__drizzle_migrations WHERE id = (SELECT max(id) FROM drizzle.__drizzle_migrations);  -- only the 0006 row
  ```
  Do **not** put `NOT NULL` back on `email` if people without an email were added meanwhile. The index goes with the `username` column.
- **If you only need to stop a problem quickly:** `PASSWORD_LOGIN=false` switches password sign-in off, but only helps if Microsoft sign-in is set up. A single person who is stuck is fixed with **Reset password** or **Unlock** in Admin → People.
