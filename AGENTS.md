# Axcelasia Claims – rules for everyone building this codebase

Read this file fully before writing code. The plan document is the product spec; this file is how we build it.

## Stack
- Next.js 15 App Router, React 19, TypeScript strict, Tailwind CSS 4.
- Drizzle ORM. Local database is PGlite (Postgres inside Node, stored in `./data/pglite`); production uses real Postgres via `DATABASE_URL`. Same query API.
- No client-side state libraries. Prefer **server components + server actions + plain HTML forms**. Use a `"use client"` component only when interaction truly needs it (e.g. calendar day picker, live recalculation). Keep client components small and in the module's own `_components` folder.

## Running
- `npm run dev` (port 3000). The database is created and seeded on first request. `npm run db:reset` wipes it.
- Set `CLAIMS_TODAY=2026-12-10` to pin "today" (sample data assumes this date).
- `npx tsc --noEmit` must pass. `npm test` runs vitest (`src/**/*.test.ts`).
- Sign in: open `/login` and use a username (first name, e.g. `aina`, `farid`; not case-sensitive) + starting password (username + `INITIAL_PASSWORD_SUFFIX` from `.env.local`; see README "Signing in"), or set `DEV_LOGIN=true` with `npm run dev` to get the sample-person picker. Starting passwords are the real passwords unless `REQUIRE_PASSWORD_CHANGE=true` (then first sign-in and admin reset force /set-password; otherwise /set-password is the optional "Change password" page). Login logic lives in `src/lib/login/`; `src/middleware.ts` blocks anonymous requests. For curl testing send cookie `claims_session=$(node scripts/dev-token.mjs <userId>)` (sessions are signed; the old `claims_uid` cookie no longer works).
  Seed users: 1 Aina (admin), 2 Farid (finance), 3 Dina (director, lead), 4 Samuel (senior manager), 5 Mei Ling (manager), 6 Aisyah, 7 Ben, 8 Chandra (consultants).

## Files you may NOT edit (owned by the architect)
`src/db/schema.ts`, `src/db/index.ts`, `src/db/seed.ts`, `drizzle/**`, `src/lib/{auth,audit,settings,jobcodes,approvers,dates,money,numbering,storage,integrations,organisation,server-secret}.ts`, `src/components/FileDrop.tsx`, `src/instrumentation.ts`, `scripts/**`, `*.bat`, `src/components/ui.tsx`, `src/components/AppShell.tsx`, `src/app/layout.tsx`, `src/app/(app)/layout.tsx`, `src/app/(app)/page.tsx`, `src/app/login/**`, `src/app/api/files/**`, `package.json`.
If you need a schema change or a change to these files, do not make it: work around it and list the request in your final report.

## Module ownership (only write inside your own paths)
| Module | Pages | Library code |
| --- | --- | --- |
| Admin | `src/app/(app)/admin/**` | `src/lib/admin/**` |
| Staff claims | `src/app/(app)/claims/**`, `src/app/(app)/site-visits/**`, `src/app/(app)/advances/**` | `src/lib/claims/**` |
| Approval and finance | `src/app/(app)/approvals/**`, `src/app/(app)/finance/**`, `src/app/(app)/processing/**` | `src/lib/finance/**` |
Navigation links already exist in `AppShell.tsx` for every path above; build the pages they point to.

## Patterns
- Every page and server action starts with `requireUser()` / `requireAdmin()` / `requireFinance()` from `@/lib/auth`, and checks permissions on the server (never trust hidden form fields for who may do what).
- Database: `const db = await getDb()` from `@/db`; tables from `@/db/schema`.
- Every change to job codes, teams, categories, GL, policy, rates, settings, claim status, approvals, billing, payments: call `audit(db, user.id, entity, id, action, before, after)` from `@/lib/audit`. Tell people what happened with `notify(db, userId, message, link)`.
- Money: numbers in RM, always pass results through `round2()`; display with `rm()` from `@/lib/money`. Dates are `"YYYY-MM-DD"` strings; use `today()`, `fmtDate()` from `@/lib/dates`.
- Configurable values come from `getSetting(db, key, { jobCodeId, clientId, onDate })` in `@/lib/settings`. Never hard-code rates, caps, thresholds or tolerances.
- Job code window: `jobPhase()`, `checkJobWindow()`, `closeDate()` from `@/lib/jobcodes`. Approver routing and permissions: `approverIdsForClaim()`, `canApprove()`, `canViewClaim()`, `needsLeadSignoff()` from `@/lib/approvers`.
- Uploads: `saveUpload(file)` from `@/lib/storage`, insert into `attachments`, link with `/api/files/<attachmentId>`.
- Confidential job codes: show `codeName` instead of the client name to anyone who is not a member, finance or admin (`canSeeJob()`).
- UI: use components from `@/components/ui` (PageHeader, Card, Table/Td, Button, LinkButton, Field, Input, Select, Textarea, Badge, ClaimStatusBadge, CheckBadge, Notice, Stat). Plain, readable language on screen: no jargon, no internal ids.
- After a server action changes data: `revalidatePath(...)` then `redirect(...)` where appropriate. Show validation errors with `Notice` (pass an `?error=` search param or return state via `useActionState` in a small client component).
- Server-side form validation with `zod`.

## Added in round 2
- **Uploads**: always use `<FileDrop name="files" />` from `@/components/FileDrop` (client component; works inside a normal form). Never a bare `<input type="file">`.
- **Integrations / API keys**: `getIntegration(db, "GEMINI_API_KEY" | "GEMINI_MODEL" | "GOOGLE_MAPS_API_KEY")`, `integrationStatus`, `saveIntegration` in `@/lib/integrations` (env var wins, else encrypted value saved by an admin). Never log or display a key; show only the last 4 characters (`hint`).
- **Company profile**: `getOrganisation`, `updateOrganisation`, `logoUrl` in `@/lib/organisation`; logo served at `/branding/logo` (uploaded logo, else `public/branding/default-logo.jpg`).
- **Errors** are appended to `data/logs/errors.log` (src/instrumentation.ts); `(app)/error.tsx` shows a friendly page.
- **Running for users**: `start.bat` → `scripts/start.mjs` builds once (production) and runs `next start`. Developers use `start-dev.bat` / `npm run dev`.
- Test in **production mode** before reporting done: `NEXT_DIST_DIR=.next-<you> npx next build && NEXT_DIST_DIR=.next-<you> PGLITE_DIR=... npx next start -p <port>`.

## Added in round 4 (gap closing)
- Tables: `view_log`, `job_runs`, `sent_reminders`, `consumed_tokens`, `public_holidays`, `events`, `advance_settlements`; `policy_rules.proposed` + `policy_rules.sourceText`.
- `logView(db, userId, entity, id)` (`@/lib/views`): call when someone opens a claim, approval review, project summary or pack.
- `emitEvent(db, {type, entity, entityId, actorId, payload})` (`@/lib/events`): call on claim.submitted / approved / returned / rejected / processed, billing.recorded, gl.exported.
- Daily jobs: `src/lib/jobs/scheduler.ts` (`DAILY_JOBS`, `runDueJobs`); reminders in `src/lib/jobs/reminders.ts` (`firstTime(db, key)` de-duplicates any reminder). Finance jobs are stubs in `src/lib/finance/jobs.ts` for the finance module to implement.
- Integration keys now include `ENTRA_ADMIN_GROUP_ID`, `ENTRA_FINANCE_GROUP_ID` (roles from Microsoft groups at sign-in).
- `REQUIREMENTS.md` is the checklist; every item must be visible and usable in the app.

## UI rules (round 3) — buttons, not links
- Anything that performs an action or is the next step in a task is a **button**: `Button` (forms) or `LinkButton` (navigation). Variants: `primary` (the one main action of a page/card), `secondary` (other actions), `danger` / `danger-outline` (destructive), `ghost` (low emphasis in dense lists). `size="sm"` in tables and cards.
- Tables: each row gets an action column with small buttons ("Open", "Review", "Record billing", "Edit"). The record's name/number may stay a link too, but never as the only way in.
- Detail pages: `PageHeader back={{ href, label: "Back to my claims" }}`; main actions in `PageHeader actions`.
- Card headers: actions as `LinkButton size="sm" variant="secondary"`, not text links.
- Empty lists: `EmptyState` with an explanation and a button to start (e.g. "New claim").
- Plain text links only inside a sentence. No underlined action text anywhere.
- Group related buttons with `ButtonRow`. Confirmations for destructive actions say what will happen.

## Domain rules (from the plan)
- Claim statuses: draft → submitted → with_approver → approved / returned / rejected → processed (set by an administrator with date and payment reference). A returned claim goes back to the claimant to edit and resubmit.
- Line billing status: `na` (benefit, non-chargeable or not yet approved) → `ready` (approved + chargeable) → `billed` / `not_recoverable`.
- Project claims have a job code; staff benefit claims (category kind `benefit`) have no job code and are approved by the claimant's line manager.
- Nobody approves their own claim. Claims above `second_signoff_threshold` need the engagement lead.
- Expense date must fall inside the project period; submission allowed until close date (end + buffer). Claims submitted before closing can still be approved and billed after closing.
- Policy version for a line = latest published version with `effective_from <= expense_date`; stamp `policyVersionId` on the line.
- Staff rates (policy rules) and client billing rates (billing_rate_cards) are separate. Mileage: staff RM 0.80/km (policy), client RM 0.90/km (rate card) in seed data.
- GL code for a line: subtype GL if set, else category GL; chargeable vs non-chargeable account.
- Leave and payroll are out of scope.

## UI
All screens follow UI_GUIDE.md and are built from src/components/ui.tsx. Read it before changing any page.
