# Axcelasia Claims (Module 1)

## Run it on your computer (Windows)
1. Install Node.js once: open Command Prompt and run `winget install OpenJS.NodeJS.LTS`.
2. Double-click **Set up auto-start.bat** once. From then on the system starts by itself (hidden, no window) whenever you sign in to Windows, and new versions copied into this folder are picked up by themselves.
3. Open it with the **Axcelasia Claims** icon on your desktop (http://localhost:3000). Pick a person to sign in as; each person sees what their role allows.
4. **Turn off auto-start.bat** stops it and removes the auto-start. **start.bat** still runs it in a visible window if you prefer.

Messages from the background copy are written to `data/logs/server.log`; errors to `data/logs/errors.log`.

`reset-sample-data.bat` wipes the local test data and recreates the samples.

## What is in this version
- Local database stored in the `data` folder (no installation needed). On Railway it uses Postgres via `DATABASE_URL`.
- Sign-in: Microsoft 365 accounts once configured (below); until then pick a sample user.
- Reading receipts, toll statements and policy documents (Google Gemini) and measuring distances (Google Maps) switch on when an administrator adds the keys on **Admin → Integrations**. No file editing needed.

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

Until this is done, emails are recorded in the Email log but not sent, and the local "sign in as" list is used.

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
1. Create a Railway project from this folder (it has a `Dockerfile`), and add a **Postgres** database to the project.
2. Add a **volume** mounted at `/data`. Receipts, policy documents, PDF packs and journal files are kept there; without a volume they are lost every time the app is redeployed.
3. Set these variables: `DATABASE_URL` (from the Postgres service), `SESSION_SECRET` (a long random string), `APP_URL` (the live address), `STORAGE_DIR=/data/storage`, plus the Microsoft values above. Leave `DEV_LOGIN` unset so only Microsoft sign-in is possible.
4. Add the live address to the Entra app's redirect URIs (`https://<address>/auth/callback`).
5. **Backups:** turn on Railway's Postgres backups (daily) and volume backups. Both are needed: the database holds the claims, the volume holds the receipts. Test a restore once before going live.
6. Move existing local data only if you want to keep it; otherwise start fresh and load the real staff, clients and policy.

## Sample people
| Person | Role |
| --- | --- |
| Aina Abdullah | Administrator |
| Farid Hassan | Finance |
| Dina Lim | Director, engagement lead |
| Samuel Wong | Senior manager, approver |
| Mei Ling Chan | Manager, approver |
| Aisyah Rahman, Ben Tan, Chandra Kumar | Consultants |

Sample rates and caps are placeholders until your staff policy is loaded.

## For developers
See `AGENTS.md` for the stack, conventions and module ownership. Server errors are written to `data/logs/errors.log`. Requirements and their status are in `REQUIREMENTS.md`.
