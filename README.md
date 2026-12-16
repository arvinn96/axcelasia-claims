# Axcelasia Claims (Module 1)

## Run it on your computer (Windows)
1. Install Node.js once: open Command Prompt and run `winget install OpenJS.NodeJS.LTS`.
2. Double-click **Set up auto-start.bat** once. From then on the system starts by itself (hidden, no window) whenever you sign in to Windows, and new versions copied into this folder are picked up by themselves.
3. Open it with the **Axcelasia Claims** icon on your desktop (http://localhost:3000). Sign in with a username and password (see **Signing in** below); each person sees what their role allows.
4. **Turn off auto-start.bat** stops it and removes the auto-start. **start.bat** still runs it in a visible window if you prefer.

Messages from the background copy are written to `data/logs/server.log`; errors to `data/logs/errors.log`.

`reset-sample-data.bat` wipes the local test data and recreates the samples.

## What is in this version
- Local database stored in the `data` folder (no installation needed). On Railway it uses Postgres via `DATABASE_URL`.
- Sign-in: each person has a username and password (below). Microsoft 365 sign-in can be switched on later and can run alongside it or replace it.
- Reading receipts, toll statements and policy documents (Google Gemini) and measuring distances (Google Maps) switch on when an administrator adds the keys on **Admin → Integrations**. No file editing needed.

## Signing in (username and password)
Until Microsoft sign-in is set up, everyone signs in with a **username** and **password**. Every page, download and uploaded file needs a signed-in person.

- **Usernames** are set in **Admin → People** (open a person). Existing people were given one automatically: their **first name** in lowercase, e.g. *Aina Abdullah* → `aina`, *Farid Hassan* → `farid`, *Mei Ling Chan* → `mei`. If two people share a first name, the later one gets the first letter of their surname added (`aina.r`), and if that is taken too (or they have no surname) a number (`aina.r2`, `aina2`). Usernames are stored in lowercase and **typing them is not case-sensitive** (`Aina` works). New people added in Admin → People get the same default if the username is left blank. An email address is optional.
- **Starting password** = username + a secret company suffix, e.g. `aina` + `<suffix>` → `aina<suffix>` (always the lowercase username; the password itself is case-sensitive). IT sets the suffix in the server setting `INITIAL_PASSWORD_SUFFIX` (Railway variable, or `.env.local` on a computer; see `.env.example`). It is never stored in the code or database. **If it is not set, people who have not chosen their own password cannot sign in** (the reason is written to the server log).
- **Starting password = real password (default):** nobody is forced to change it. Signing in with the starting password goes straight into the app, every time, until the person chooses to change it. Passwords people choose are stored scrambled (scrypt) and are never shown or logged, not even to administrators.
- **Change password (optional):** the **Change password** button in the top bar opens a page where a person enters their current password (the starting password counts) and a new one (at least 8 characters, not the starting password). It is never forced and can be cancelled.
- **Making a change compulsory later:** set `REQUIRE_PASSWORD_CHANGE=true`. Then, after signing in with a starting password (first time, or after a reset), the person must set their own password before anything else opens. Unset (or anything other than `true`) = no forced change. The switch is read at sign-in time, so changing it needs a restart of the app but no database change.
- **Forgotten password:** an administrator opens the person in **Admin → People** and presses **Reset password**. The person goes back to their starting password and is signed out everywhere; they must choose a new password at next sign-in only when `REQUIRE_PASSWORD_CHANGE=true`. Resets are in the audit log.
- **Wrong passwords:** after 5 wrong passwords in a row the username is locked for 15 minutes (an administrator can press **Unlock**), and an address with 30 failures in 15 minutes is paused. The message is always "Username or password is incorrect", so nobody can find out which usernames exist.
- **With Microsoft sign-in:** once the Microsoft settings below are in place, the sign-in page shows **Sign in with Microsoft** above the username form and both work. Set `PASSWORD_LOGIN=false` to leave only Microsoft.
- **Developers:** `DEV_LOGIN=true` with `npm run dev` shows the old "sign in as a sample person" list. It never appears in a production build (start.bat, Docker, Railway). Sample people: see the table at the end; with `INITIAL_PASSWORD_SUFFIX` set in `.env.local` they sign in as e.g. `aina` + suffix.

## Switching on Microsoft sign-in and emails (IT, about 30 minutes)
Everything goes through one app registration in Microsoft Entra ID (Azure portal → Microsoft Entra ID → App registrations → New registration):
1. Name: *Axcelasia Claims*. Supported accounts: **this organisational directory only**.
   Redirect URI (Web): `http://localhost:3000/auth/callback` (add the live address too, e.g. `https://claims.axcelasia.com/auth/callback`).
2. Certificates & secrets → new client secret. Note the **tenant id, client id and secret**.
3. API permissions → Microsoft Graph → **Application** permission **Mail.Send** → Grant admin consent.
   Then limit it to the shared mailbox only (Exchange Online PowerShell: `New-ApplicationAccessPolicy -AppId <client id> -PolicyScopeGroupId claims@axcelasia.com -AccessRight RestrictAccess`).
4. Create the shared mailbox (e.g. `claims@axcelasia.com`).
5. Put the values in `.env.local` (copy `.env.example`): `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET`, `APP_URL`, `MAIL_SENDER`. Restart.
6. Staff sign in with their Microsoft account; they must exist in **Admin → Users** with the same email. Admin → **Email log** has a "Send me a test email" button.

Until this is done, emails are recorded in the Email log but not sent, and people sign in with their username and password.

## Switching on document reading and distance measuring (Google)
Done in the app by an administrator: **Admin → Integrations**. Keys are stored encrypted; only the last 4 characters are ever shown.

**Gemini (reads receipts, toll statements, unsorted uploads and the staff policy)**
1. Go to Google AI Studio (aistudio.google.com) → *Get API key* → create a key in a Google Cloud project.
2. **Turn on billing for that project.** On the free tier Google may use what you send to improve its products; on the paid tier it does not. Our receipts and project names are confidential, so use the paid tier.
3. Paste the key into **Admin → Integrations → Gemini** and press **Test**. The model can be changed there too (default `gemini-3.6-flash`).

**Google Maps (measures office → client site, and home → site tolls)**
1. In Google Cloud Console, enable the **Routes API** in the same project and create an API key restricted to that API.
2. Paste it into **Admin → Integrations → Google Maps** and press **Test**.

Without these keys everything still works: staff pick categories themselves and distances are typed in.

*Alternative for receipts only:* Google Cloud Document AI (Expense Parser) can be used instead of Gemini by setting `GOOGLE_CLOUD_PROJECT`, `DOCAI_LOCATION`, `DOCAI_EXPENSE_PROCESSOR_ID` and a service account in `.env.local`. Most firms will not need this.

## Hosting on Railway (later)
**Going live with username + password sign-in? Follow the checklist in [docs/DEPLOYING-LOGIN.md](docs/DEPLOYING-LOGIN.md)** (variables, migration, smoke test, rollback).

1. Create a Railway project from this folder (it has a `Dockerfile`), and add a **Postgres** database to the project.
2. Add a **volume** mounted at `/data`. Receipts, policy documents, PDF packs and journal files are kept there; without a volume they are lost every time the app is redeployed.
3. Set these variables: `DATABASE_URL` (from the Postgres service), `SESSION_SECRET` (a long random string), `APP_URL` (the live address), `STORAGE_DIR=/data/storage`, `INITIAL_PASSWORD_SUFFIX` (secret part of the starting passwords, see **Signing in**), plus the Microsoft values above when ready. Leave `DEV_LOGIN` unset.
4. Add the live address to the Entra app's redirect URIs (`https://<address>/auth/callback`).
5. **Backups:** turn on Railway's Postgres backups (daily) and volume backups. Both are needed: the database holds the claims, the volume holds the receipts. Test a restore once before going live.
6. Move existing local data only if you want to keep it; otherwise start fresh and load the real staff, clients and policy.

## Sample people
| Person | Username | Role |
| --- | --- | --- |
| Aina Abdullah | aina | Administrator |
| Farid Hassan | farid | Finance |
| Dina Lim | dina | Director, engagement lead |
| Samuel Wong | samuel | Senior manager, approver |
| Mei Ling Chan | mei | Manager, approver |
| Aisyah Rahman, Ben Tan, Chandra Kumar | aisyah, ben, chandra | Consultants |

Starting password for each = username + `INITIAL_PASSWORD_SUFFIX`.

Sample rates and caps are placeholders until your staff policy is loaded.

## For developers
See `AGENTS.md` for the stack, conventions and module ownership. Server errors are written to `data/logs/errors.log`. Requirements and their status are in `REQUIREMENTS.md`.
