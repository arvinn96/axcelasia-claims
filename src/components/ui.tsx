/**
 * Shared UI building blocks. Every screen is built from these so the whole app looks and behaves the same.
 * Server-component friendly: no client hooks here. Design rules are in UI_GUIDE.md.
 */
import Link from "next/link";
import type { ReactNode, ComponentProps } from "react";
import { ArrowLeft, CircleAlert, CircleCheck, CircleX, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { TableScroll } from "./TableScroll";

export function cx(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(" ");
}

/* ------------------------------------------------------------------ page structure */

/**
 * Page title row. `back` adds a "← Back to …" link above the title on detail pages.
 * `meta` is a row of badges or facts under the title (status, dates, job code).
 * Put the page's main action (primary) and secondary actions in `actions`.
 */
export function PageHeader({
  title,
  subtitle,
  actions,
  back,
  meta,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
  meta?: ReactNode;
}) {
  return (
    <div className="mb-6">
      {back ? (
        <Link href={back.href} className="-ml-2 mb-2 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium text-slate-500 hover:bg-slate-200/60 hover:text-slate-900">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {back.label}
        </Link>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 [overflow-wrap:anywhere]">{title}</h1>
          {subtitle ? <p className="mt-1 max-w-3xl text-sm text-slate-600 [overflow-wrap:anywhere]">{subtitle}</p> : null}
          {meta ? <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-600">{meta}</div> : null}
        </div>
        {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}

/**
 * A white panel. `title` + optional `description` form its header; `actions` sit on the right of the header.
 * `flush` removes the inner padding so a Table can run edge to edge. `footer` is a grey strip for the card's buttons.
 */
export function Card({
  title,
  description,
  actions,
  children,
  className,
  flush,
  footer,
  id,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  flush?: boolean;
  footer?: ReactNode;
  id?: string;
}) {
  return (
    <section id={id} className={cx("mb-6 min-w-0 scroll-mt-20 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card", className)}>
      {title || description || actions ? (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
          <div className="min-w-0 flex-1 basis-44 [overflow-wrap:anywhere]">
            {title ? <h2 className="text-[15px] font-semibold text-slate-900">{title}</h2> : null}
            {description ? <p className="mt-0.5 text-sm text-slate-500">{description}</p> : null}
          </div>
          {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={flush ? "" : "p-5"}>{children}</div>
      {footer ? <footer className="flex flex-wrap items-center gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3">{footer}</footer> : null}
    </section>
  );
}

/** A heading for a group of cards, outside any card. */
export function SectionTitle({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-3 mt-8 flex flex-wrap items-end justify-between gap-3 first:mt-0">
      <div>
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        {description ? <p className="mt-0.5 text-sm text-slate-500">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

/** Link tabs for switching between views of one page (`?view=` or sub-pages). */
export function Tabs({ items, active }: { items: Array<{ href: string; label: ReactNode; key: string; count?: number }>; active: string }) {
  return (
    <nav className="mb-5 flex flex-wrap gap-x-1 gap-y-0.5 border-b border-slate-200" aria-label="Views">
      {items.map((t) => {
        const on = t.key === active;
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className={cx(
              "-mb-px inline-flex min-w-0 max-w-full items-center gap-2 border-b-2 px-2.5 py-2.5 text-sm font-medium [overflow-wrap:anywhere] sm:px-3",
              on ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800",
            )}
          >
            {t.label}
            {t.count != null ? <span className={cx("num rounded-full px-1.5 text-xs", on ? "bg-brand-100 text-brand-700" : "bg-slate-100 text-slate-600")}>{t.count}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}

/** Pill filters (status filters above a list). */
export function FilterPills({ items, active }: { items: Array<{ href: string; label: string; key: string; count?: number }>; active: string }) {
  return (
    <ul className="flex flex-wrap gap-1.5" role="list" aria-label="Filters">
      {items.map((t) => {
        const on = t.key === active;
        return (
          <li key={t.key} className="min-w-0 max-w-full">
            <Link
              href={t.href}
              aria-current={on ? "true" : undefined}
              className={cx(
                "inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium [overflow-wrap:anywhere]",
                on ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900",
              )}
            >
              {t.label}
              {t.count != null ? <span className={cx("num", on ? "text-brand-100" : "text-slate-500")}>{t.count}</span> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/* ------------------------------------------------------------------ buttons */

/**
 * BUTTON RULES (whole app)
 * - Anything that DOES something or GOES somewhere as a step in a task is a button: Button (form submit) or LinkButton (navigation).
 * - primary: the one main action of a page or card. secondary: other actions. danger: destructive. ghost: low-emphasis in dense lists.
 * - size="sm" for row actions in tables; md everywhere else; lg only for the single most important action of a page.
 * - Pass `icon` (a lucide icon) to put an icon before the label.
 */
const btn = {
  primary: "bg-brand-600 text-white shadow-sm hover:bg-brand-700 active:bg-brand-800",
  secondary: "border border-slate-300 bg-white text-slate-800 shadow-sm hover:border-slate-400 hover:bg-slate-50",
  danger: "bg-red-600 text-white shadow-sm hover:bg-red-700",
  "danger-outline": "border border-red-200 bg-white text-red-700 hover:border-red-300 hover:bg-red-50",
  ghost: "text-brand-700 hover:bg-brand-50",
};
export type ButtonVariant = keyof typeof btn;
const sizes = { sm: "min-h-8 px-3 py-1.5 text-[13px]", md: "min-h-9 px-3.5 py-2 text-sm", lg: "min-h-10 px-5 py-2 text-sm font-semibold" };
type Size = keyof typeof sizes;
const base = cx(
  "inline-flex min-w-min max-w-full cursor-pointer select-none items-center justify-center gap-1.5 rounded-lg text-center font-medium leading-tight transition-colors",
  "[overflow-wrap:normal] [word-break:normal] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500",
  // Keep row actions at their full width. Wide tables scroll inside TableScroll.
  "[table_&]:min-w-max [table_&]:whitespace-nowrap",
);

function ButtonIcon({ icon: I }: { icon?: LucideIcon }) {
  return I ? <I className="h-4 w-4 shrink-0" aria-hidden="true" /> : null;
}

export function Button({
  variant = "primary",
  size = "md",
  icon,
  className,
  children,
  ...p
}: ComponentProps<"button"> & { variant?: ButtonVariant; size?: Size; icon?: LucideIcon }) {
  return (
    <button {...p} className={cx(base, "disabled:cursor-not-allowed disabled:opacity-50", sizes[size], btn[variant], className)}>
      <ButtonIcon icon={icon} />
      {children}
    </button>
  );
}

export function LinkButton({
  variant = "primary",
  size = "md",
  icon,
  className,
  children,
  ...p
}: ComponentProps<typeof Link> & { variant?: ButtonVariant; size?: Size; icon?: LucideIcon }) {
  return (
    <Link {...p} className={cx(base, sizes[size], btn[variant], className)}>
      <ButtonIcon icon={icon} />
      {children}
    </Link>
  );
}

/** A row of buttons (the action column of a table, or a card footer). */
export function ButtonRow({ children, className, wrap = true }: { children: ReactNode; className?: string; wrap?: boolean }) {
  return <div className={cx("flex items-center gap-2", wrap ? "flex-wrap" : "flex-nowrap", className)}>{children}</div>;
}

/* ------------------------------------------------------------------ states */

/** Empty state with an explanation and the button that gets the person started. */
export function EmptyState({ title, children, action, icon: I }: { title: string; children?: ReactNode; action?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
      {I ? (
        <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-brand-50 text-brand-600">
          <I className="h-5 w-5" aria-hidden="true" />
        </div>
      ) : null}
      <div className="text-sm font-semibold text-slate-900">{title}</div>
      {children ? <div className="mx-auto mt-1 max-w-md text-sm text-slate-500">{children}</div> : null}
      {action ? <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

const noticeTone = {
  info: { cls: "border-sky-200 bg-sky-50 text-sky-900", icon: Info, iconCls: "text-sky-600" },
  warn: { cls: "border-amber-200 bg-amber-50 text-amber-900", icon: TriangleAlert, iconCls: "text-amber-600" },
  error: { cls: "border-red-200 bg-red-50 text-red-900", icon: CircleAlert, iconCls: "text-red-600" },
  success: { cls: "border-emerald-200 bg-emerald-50 text-emerald-900", icon: CircleCheck, iconCls: "text-emerald-600" },
};
/** A message box. `title` is optional bold first line; `action` sits on the right (a button). */
export function Notice({ tone = "info", title, action, children, className }: { tone?: keyof typeof noticeTone; title?: ReactNode; action?: ReactNode; children?: ReactNode; className?: string }) {
  const t = noticeTone[tone];
  const I = t.icon;
  return (
    <div role={tone === "error" ? "alert" : "status"} className={cx(className && /\bm[by]?-/.test(className) ? "" : "mb-4", "grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 rounded-xl border px-4 py-3 text-sm sm:flex", t.cls, className)}>
      <I className={cx("mt-0.5 h-4 w-4 shrink-0", t.iconCls)} aria-hidden="true" />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {title ? <div className="font-semibold">{title}</div> : null}
        {children ? <div className={title ? "mt-0.5" : ""}>{children}</div> : null}
      </div>
      {action ? <div className="col-start-2 min-w-0 max-w-full sm:max-w-[45%] sm:shrink-0">{action}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ forms */

export function Field({ label, hint, children, required, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; required?: boolean; className?: string }) {
  return (
    <label className={cx("block min-w-0 text-sm", className)}>
      <span className="mb-1.5 block font-medium text-slate-700">
        {label}
        {required ? <span className="ml-0.5 text-red-600" aria-hidden="true">*</span> : null}
      </span>
      {children}
      {hint ? <span className="mt-1 block whitespace-normal break-words text-xs leading-snug text-slate-500">{hint}</span> : null}
    </label>
  );
}

const inputCls =
  "block h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500";
export function Input(p: ComponentProps<"input">) {
  return <input {...p} className={cx(inputCls, p.className)} />;
}
export function Select(p: ComponentProps<"select">) {
  return <select {...p} className={cx(inputCls, "pr-8", p.className)} />;
}
export function Textarea(p: ComponentProps<"textarea">) {
  return <textarea {...p} className={cx(inputCls, "h-auto min-h-[5rem] py-2", p.className)} />;
}
/** A checkbox with its label to the right. */
export function Checkbox({ label, hint, ...p }: ComponentProps<"input"> & { label: ReactNode; hint?: ReactNode }) {
  return (
    <label className="flex items-start gap-2.5 text-sm">
      <input type="checkbox" {...p} className={cx("mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500", p.className)} />
      <span>
        <span className="font-medium text-slate-800">{label}</span>
        {hint ? <span className="block text-xs text-slate-500">{hint}</span> : null}
      </span>
    </label>
  );
}

/* ------------------------------------------------------------------ data display */

type Head = ReactNode | { label: ReactNode; align?: "left" | "right" | "center"; className?: string };
const isHeadObj = (h: Head): h is { label: ReactNode; align?: "left" | "right" | "center"; className?: string } =>
  typeof h === "object" && h !== null && !Array.isArray(h) && "label" in (h as object);

/**
 * Table. `head` items are labels, or { label, align: "right" } for money columns (pair with <Td num>).
 * Put it in <Card flush> so it runs edge to edge.
 */
export function Table({ head, children, empty, className }: { head: Head[]; children: ReactNode; empty?: ReactNode; className?: string }) {
  const hasRows = Array.isArray(children) ? children.flat().filter(Boolean).length > 0 : !!children;
  return (
    <TableScroll className={className}>
      <table className="w-full text-left text-sm">
        <thead className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-500">
          <tr>
            {head.map((h, i) => {
              const o = isHeadObj(h) ? h : { label: h };
              return (
                <th key={i} scope="col" className={cx("px-3 py-2.5 font-semibold first:pl-4 last:pr-4 sm:px-4 sm:first:pl-5 sm:last:pr-5", o.align === "right" && "text-right", o.align === "center" && "text-center", o.className)}>
                  {o.label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {hasRows ? (
            children
          ) : (
            <tr>
              <td colSpan={head.length} className="px-5 py-10 text-center text-sm text-slate-500">
                {empty ?? "Nothing here yet."}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </TableScroll>
  );
}
/** Table cell. `num` right-aligns with lining figures for money and counts. */
export function Td({ children, className, num, valign = "top", ...p }: ComponentProps<"td"> & { num?: boolean; valign?: "top" | "middle" }) {
  return (
    <td {...p} className={cx("px-3 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-5 sm:last:pr-5", valign === "middle" ? "align-middle" : "align-top", num && "num whitespace-nowrap text-right", className)}>
      {children}
    </td>
  );
}
/** Main text of a table cell plus a grey second line. */
export function CellText({ primary, secondary, href }: { primary: ReactNode; secondary?: ReactNode; href?: string }) {
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      {href ? (
        <Link href={href} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">
          {primary}
        </Link>
      ) : (
        <div className="font-medium text-slate-900">{primary}</div>
      )}
      {secondary ? <div className="mt-0.5 text-xs text-slate-500">{secondary}</div> : null}
    </div>
  );
}

/** Label/value pairs in a grid (claim facts, job details). */
export function KeyValues({ items, cols = 3 }: { items: Array<{ label: ReactNode; value: ReactNode; hint?: ReactNode } | null | false>; cols?: 2 | 3 | 4 }) {
  const grid = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" }[cols];
  return (
    <dl className={cx("grid grid-cols-2 gap-x-6 gap-y-4", grid)}>
      {items.filter(Boolean).map((it, i) => {
        const x = it as { label: ReactNode; value: ReactNode; hint?: ReactNode };
        return (
          <div key={i} className="min-w-0">
            <dt className="text-xs font-medium text-slate-500">{x.label}</dt>
            <dd className="mt-0.5 text-sm text-slate-900">{x.value}</dd>
            {x.hint ? <dd className="mt-0.5 text-xs text-slate-500">{x.hint}</dd> : null}
          </div>
        );
      })}
    </dl>
  );
}

const badge = {
  gray: "bg-slate-100 text-slate-700 ring-slate-500/15",
  blue: "bg-sky-50 text-sky-800 ring-sky-600/20",
  green: "bg-emerald-50 text-emerald-800 ring-emerald-600/20",
  amber: "bg-amber-50 text-amber-800 ring-amber-600/25",
  red: "bg-red-50 text-red-800 ring-red-600/20",
  purple: "bg-violet-50 text-violet-800 ring-violet-600/20",
};
const dot = { gray: "bg-slate-400", blue: "bg-sky-500", green: "bg-emerald-500", amber: "bg-amber-500", red: "bg-red-500", purple: "bg-violet-500" };
export type BadgeColor = keyof typeof badge;
/** Small label. `dot` adds a coloured dot (use for statuses). */
export function Badge({ color = "gray", children, dot: withDot }: { color?: BadgeColor; children: ReactNode; dot?: boolean }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset", badge[color])}>
      {withDot ? <span className={cx("h-1.5 w-1.5 rounded-full", dot[color])} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

export const CLAIM_STATUS: Record<string, { label: string; color: BadgeColor }> = {
  draft: { label: "Draft", color: "gray" },
  submitted: { label: "With approver", color: "blue" },
  with_approver: { label: "With approver", color: "blue" },
  returned: { label: "Returned", color: "amber" },
  rejected: { label: "Rejected", color: "red" },
  approved: { label: "Approved", color: "green" },
  processed: { label: "Paid", color: "purple" },
};
export function ClaimStatusBadge({ status }: { status: string }) {
  const s = CLAIM_STATUS[status] ?? { label: status, color: "gray" as const };
  return (
    <Badge color={s.color} dot>
      {s.label}
    </Badge>
  );
}

/** Result of an automatic check: OK / Review / Problem, with an icon so it does not rely on colour alone. */
export function CheckBadge({ result }: { result: "green" | "amber" | "red" }) {
  const m = {
    green: { label: "OK", I: CircleCheck, cls: "text-emerald-700 bg-emerald-50 ring-emerald-600/20" },
    amber: { label: "Review", I: TriangleAlert, cls: "text-amber-800 bg-amber-50 ring-amber-600/25" },
    red: { label: "Problem", I: CircleX, cls: "text-red-700 bg-red-50 ring-red-600/20" },
  }[result];
  return (
    <span className={cx("inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset", m.cls)}>
      <m.I className="h-3.5 w-3.5" aria-hidden="true" />
      {m.label}
    </span>
  );
}

/** A headline number. `href` makes the whole tile a link; `tone` colours the value for attention. */
export function Stat({
  label,
  value,
  hint,
  href,
  tone = "default",
  icon: I,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  href?: string;
  tone?: "default" | "attention" | "good" | "muted";
  icon?: LucideIcon;
}) {
  const valueCls = { default: "text-slate-900", attention: "text-amber-700", good: "text-emerald-700", muted: "text-slate-500" }[tone];
  const inner = (
    <>
      <div className="flex items-center justify-between gap-2">
        <div className="text-[13px] font-medium text-slate-500">{label}</div>
        {I ? <I className="h-4 w-4 text-slate-400" aria-hidden="true" /> : null}
      </div>
      <div className={cx("num mt-1.5 break-words text-xl font-semibold tracking-tight sm:text-2xl", valueCls)}>{value}</div>
      {hint ? <div className="mt-1 text-xs text-slate-500">{hint}</div> : null}
    </>
  );
  const cls = "block rounded-xl border border-slate-200 bg-white p-4 shadow-card";
  return href ? (
    <Link href={href} className={cx(cls, "transition-colors hover:border-brand-300 hover:bg-brand-50/30")}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

/** A grid of Stat tiles. */
export function StatGrid({ children, cols = 4 }: { children: ReactNode; cols?: 2 | 3 | 4 | 5 }) {
  const grid = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4", 5: "sm:grid-cols-3 lg:grid-cols-5" }[cols];
  // Two across on phones so a row of numbers does not become a tall stack.
  return <div className={cx("mb-6 grid grid-cols-2 gap-3 sm:gap-4", grid)}>{children}</div>;
}

/** Collapsible block (history, technical details). Native <details>, no script needed. */
export function Disclosure({ summary, children, defaultOpen, className }: { summary: ReactNode; children: ReactNode; defaultOpen?: boolean; className?: string }) {
  return (
    <details open={defaultOpen} className={cx("group rounded-lg border border-slate-200 bg-white", className)}>
      <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
        {summary}
        <span className="text-slate-400 transition-transform group-open:rotate-90" aria-hidden="true">
          ›
        </span>
      </summary>
      <div className="border-t border-slate-100 px-4 py-3">{children}</div>
    </details>
  );
}
