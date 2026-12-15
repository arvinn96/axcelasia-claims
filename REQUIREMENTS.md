# Requirements checklist (traceability)

Every requirement the client (Axcelasia) has stated, plus what the agreed plan promises. Each item must be **built and visible in the app**, not just possible in the data model. IDs are stable; status is filled in by the audit.

## A. From the client's own words
| ID | Requirement |
| --- | --- |
| A1 | Over 100 clients; each client can have multiple streams; each stream multiple job codes running at different times. |
| A2 | Administrator admits senior managers / directors / team into a job code. |
| A3 | Each job code is valid for the period selected at start, plus a buffer (e.g. 3-month project + 1-month buffer). After the job code closes, nothing can be claimed against it. |
| A4 | Upload the staff policy; it can change during the year and the system uses the latest version (applied by expense date). Policy rules can also be **typed in** manually; everything flexible. |
| A5 | When staff claim, the claim is calculated per policy. |
| A6 | AI verifies claims against the policy and for accuracy, including a **mileage reasonableness test**. |
| A7 | Approver = manager / senior manager (or director) assigned to the job code. |
| A8 | Once approved, **finance is notified by email** to carry out billing. |
| A9 | Finance records the amount billed; it is deducted from total claims; shows whether cost incurred was passed back to the client (recovery). |
| A10 | ~60 users; suitable database; hostable on Railway. |
| A11 | Built as the starter module; future modules (staff assignment, document management) plug in later. |
| A12 | Projects are sensitive: **sign-in with Microsoft accounts**. |
| A13 | Every claim line is assigned a **GL code**; export so the accountant imports it and the GL is updated. GL code per expense type maintained **from the back end**. |
| A14 | Staff upload all information / supporting documents **unstructured**; the system **categorises** them. |
| A15 | Mon–Fri travel to the same client: mileage from the Axcelasia office (Phileo Damansara) to the client office; staff **select once** and the system creates lines for the dates chosen; the client office address is **measured**. |
| A16 | Client location can differ: staff select the days they went to location 1, 2, 3…; each location may have different tolls from home. No automatic skipping of weekends / holidays / leave (staff may travel during leave). |
| A17 | Toll amounts come from statements / uploaded supporting documents; the system must **read unstructured documents**. |
| A18 | Billing to client differs from cost: default **4% of total engagement fee**; mileage billed at **RM 0.90/km** while staff are paid **RM 0.80/km**; the rest at actual. All parameters configurable. |
| A19 | Finance can get an **overall summary of each project**: everything totalled, with the **breakdown of supporting**. |
| A20 | When billing, finance can **pull out all records and supporting documents and produce a PDF for the client's review**. |
| A21 | Claim **categories can be added** (starting list from the client's screenshots: accommodation, airfare, bereavement, entertainment, medical, mileage car/motorcycle, mobile phone, optical & dental, others, parking & toll, professional certification, public transport, subscription/membership, subsistence allowance by 6 zones; chargeable / non-chargeable). |
| A22 | Nothing missed versus the current iPayroll claims process (limits and balances, unit × rate, advances, apply on behalf, approver adjusts amount with remark, approve from email, team view, benefit claims to line manager, notifications). **Leave and payroll are out of scope.** |
| A23 | Once a claim is processed (paid), a **status** shows; set by an administrator. |
| A24 | Run on the client's own computer so they can see progress. |
| A25 | Document reading uses **Google APIs**; the client must know **where to add the API key**. |
| A26 | **Email for all approvals** etc. |
| A27 | A place in settings to add the **company logo**, preset with the Axcelasia logo. |
| A28 | All admin buttons work; the app is **fast**. |
| A29 | Upload areas are clean. |
| A30 | Inbox "attach to" list is never empty. |
| A31 | Actions are **buttons, not hyperlinks**; easy to follow. |
| A32 | "Reason for difference" in billing only appears when there is a difference. |

## B. Promised in the agreed plan (decisions and defaults)
| ID | Promise |
| --- | --- |
| B1 | Expense date must be inside the project period; buffer is for late submission only. Claims submitted before close can still be approved and billed after close. Extensions by admin with a reason (audited). |
| B2 | **Reminder to staff 7 days before** a job code they belong to closes. |
| B3 | **Approver reminder** after N working days (setting). |
| B4 | Policy upload → **AI proposes a structured rules table** linked to clauses → admin reviews → publish. |
| B5 | Calculation by rules engine (rates, caps per transaction/day/month/year, FX), with plain-English calculation notes. |
| B6 | AI checks per line, green/amber/red with reason and clause: receipt match; **policy fit (judgment clauses)**; mileage reasonableness; duplicates and patterns (weekend / public holiday / round numbers); **job fit** (place plausible for the client). |
| B7 | Mileage test: measured route vs claimed km with tolerances (green ≤10% or 5 km; amber 10–25%; red >25%); also daily total km plausible, tolls/parking match the trip. |
| B8 | Approving a **red** line requires a comment. Second sign-off by engagement lead above RM 2,000. Nobody approves own claim. |
| B9 | Approve / return (keeps original submission date) / reject; per-line approve/reject and reduce amount. |
| B10 | Finance notification: in-app queue plus email (plan default: **daily summary per job code**). |
| B11 | Billing basis per job code (percent of fee / itemised / fixed / not billable); proposed amount; difference reason; not-recoverable amounts. |
| B12 | Recovery view: cost, billable, billed, still to bill, recovery rate, margin, written off, **unbilled ageing** 0–30/31–60/61–90/90+; roll-up by stream, client and engagement lead. **Cost warning to the engagement lead** at 80% under the % basis. |
| B13 | Project summary per job code downloadable as **Excel and as a PDF pack with the supporting documents in order** (client backup). |
| B14 | GL journal export: balanced, batch numbers, never exported twice, reversal for corrections, blocks on missing GL. |
| B15 | Settings screen: every rate, %, tolerance with effective date and audit; job → client → firm precedence. |
| B16 | Microsoft sign-in only (tenant-restricted), roles from groups or admin, leavers blocked; **log of who viewed which claim/receipt**; confidential job codes show code names to non-members. |
| B17 | Audit log of all changes. |
| B18 | Staff statuses: Draft, Submitted, With approver, Returned, Rejected, Approved, Processed. |
| B19 | Benefit claims: limits per transaction/day/month/year by grade; balance panel; blocked above remaining balance. |
| B20 | Advances: request, approve (line manager), finance records payment, settled against later claims, ageing list. |
| B21 | Delegates (apply on behalf) with both names recorded. |
| B22 | Unused uploads deleted after the retention period (setting, default 30 days); only documents linked to claims kept. |
| B23 | Data model supports future modules (shared core tables; events). |
| B24 | Railway: Postgres via DATABASE_URL, SESSION_SECRET, backups; portable (Docker-compatible). |
| B25 | Fast on a laptop: production start; errors logged to a file. |
