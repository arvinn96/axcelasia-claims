# UI and UX guide — Axcelasia Claims

The people using this are busy consultants, managers and finance staff. Every screen should answer at a glance: **what is this, what needs my attention, what do I do next.** Calm, dense, precise; never decorative.

## Foundations (already built — use them, do not restyle locally)

- `src/components/ui.tsx`: PageHeader (`back`, `meta`, `actions`), Card (`title`, `description`, `actions`, `flush`, `footer`), SectionTitle, Tabs, FilterPills, Button / LinkButton (`variant`, `size`, `icon`), ButtonRow, EmptyState (`icon`, `action`), Notice (`tone`, `title`, `action`), Field (`required`, `hint`), Input, Select, Textarea, Checkbox, Table (`head` items may be `{ label, align: "right" }`), Td (`num`), CellText, KeyValues, Badge (`dot`), ClaimStatusBadge, CheckBadge, Stat (`href`, `tone`, `icon`), StatGrid, Disclosure.
- `src/components/DateInput.tsx`: **every date field** uses this (dd/mm/yyyy). Same `name`, submits YYYY-MM-DD. Never `<input type="date">`.
- `src/components/WorkingButton.tsx`: submit button that shows a "working" pop-up. Use for anything slow (AI reading, checks, submitting, exports, building packs).
- Icons: `lucide-react` (already installed). 16 px (`h-4 w-4`) in buttons and lists, 20 px in empty states. Icons support words; never icon-only without `aria-label`.
- Colours: brand blue (`brand-*`) for actions and selection. Red only for destructive actions and real problems. Amber = needs a look. Green = fine. Do not introduce new colours.
- Dates on screen: `fmtDate` (e.g. 10 Dec 2026). Money: `rm()` from `@/lib/money` — always 2 decimals, right-aligned in tables with `Td num` and a `{ label, align: "right" }` header. Never show "19.2"; inputs for money use `step="0.01"` and a default formatted with `.toFixed(2)`.

## Layout rules

1. **One primary action per screen**, top right in PageHeader `actions` (or the card footer for a form). Everything else secondary or ghost.
2. **Tables go in `<Card flush>`** so they run edge to edge. Card title + description above the table; filters in the card `actions` or a toolbar row.
3. **Row actions**: at most one visible button per row (`size="sm"`, usually secondary "Open"/"Review"), plus the record name as a link via `CellText href`. Never stack 2–3 buttons vertically in a cell. Secondary row actions move to the detail page.
4. **Headline numbers** use `StatGrid` + `Stat`. Make a Stat clickable (`href`) when it leads to the list behind it. Use `tone="attention"` only when the number needs action.
5. **Forms**: group fields in a Card with a clear title; 2 columns on desktop (`grid gap-4 sm:grid-cols-2`), 1 on mobile. Labels above fields, hints below, required marked with `required` on Field. The submit button lives in the Card `footer`, primary, with a specific verb ("Save job code", not "Submit").
6. **Long pages**: split with `Tabs` (`?tab=` in the URL) instead of stacking many cards. A page should rarely be taller than ~2 screens.
7. **Empty states** always say why it is empty and offer the next step as a button.
8. **Status** always as a Badge with `dot` (ClaimStatusBadge for claims). **Check results** with CheckBadge (OK / Review / Problem). Show problems first; collapse passed checks ("3 checks passed").
9. **Plain words.** No internal codes or enum values on screen ("with_approver", "pending", "percent_fee"). Sentence case everywhere; no ALL-CAPS labels except the sidebar group titles.
10. **Feedback**: every action returns to the page with a success Notice or a specific error. Slow actions use WorkingButton.
11. **Destructive actions** (`danger-outline`) are never next to the primary action; put them at the far end or in a "Danger zone" card.

## Responsive

- Must work at **390 px wide** (phone) for staff pages (claims, inbox, site visits, advances, approvals): consultants claim from client sites.
- Tables that matter on a phone become stacked cards below `sm` (render a `<ul>` list with `sm:hidden` and the table with `hidden sm:block`), or hide low-value columns with `hidden md:table-cell`.
- No horizontal page scroll at 390 px or at 1280 px.

## Accessibility

- Every input has a visible label. Buttons say what they do. Focus is visible (global style).
- Don't rely on colour alone (CheckBadge and status badges have icons/dots + words).

## Do not change

- Server actions, form field `name`s, hidden inputs, URLs, permissions and business logic. This is a presentation pass. If a UX fix truly needs a logic change, keep it minimal, explain it in your report.
- Shared files owned by the architect: `src/components/**`, `src/lib/**` (except your module's lib folder for display helpers), `src/db/**`, `globals.css`. If you need a new shared component, build it in your module's `_components` folder and say so in your report.
