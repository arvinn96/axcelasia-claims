/**
 * Small layout helpers for the staff pages (claims, site visits, advances, home).
 * - MobileList / MobileItem: the stacked-card version of a table, shown below `sm` (pair with <DesktopOnly> around the Table).
 * - CloseIn: "claims close in N days" for a job code, amber when close.
 * - Meter: a used-vs-limit bar.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/components/ui";
import { daysBetween, fmtDate } from "@/lib/dates";

export function DesktopOnly({ children }: { children: ReactNode }) {
  return <div className="hidden sm:block">{children}</div>;
}

export function MobileList({ children, empty }: { children: ReactNode; empty?: ReactNode }) {
  const has = Array.isArray(children) ? children.flat().filter(Boolean).length > 0 : !!children;
  if (!has) return <div className="px-5 py-8 text-center text-sm text-slate-500 sm:hidden">{empty ?? "Nothing here yet."}</div>;
  return <ul className="divide-y divide-slate-100 sm:hidden">{children}</ul>;
}

/** One record on a phone: title (link) and grey line on the left, amount on the right, badges and one action below. */
export function MobileItem({
  href,
  primary,
  secondary,
  right,
  rightSub,
  meta,
  action,
  leading,
}: {
  /** Shown before the text, e.g. a selection checkbox. */
  leading?: ReactNode;
  href?: string;
  primary: ReactNode;
  secondary?: ReactNode;
  right?: ReactNode;
  rightSub?: ReactNode;
  meta?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <li className="px-4 py-3.5">
      <div className="flex items-start justify-between gap-3">
        {leading ? <div className="shrink-0 pt-0.5">{leading}</div> : null}
        <div className="min-w-0 flex-1">
          {href ? (
            <Link href={href} className="font-medium text-slate-900 hover:text-brand-700">
              {primary}
            </Link>
          ) : (
            <div className="font-medium text-slate-900">{primary}</div>
          )}
          {secondary ? <div className="mt-0.5 text-xs text-slate-500">{secondary}</div> : null}
        </div>
        {right != null ? (
          <div className="shrink-0 text-right">
            <div className="num text-sm font-semibold text-slate-900">{right}</div>
            {rightSub ? <div className="mt-0.5 text-xs text-slate-500">{rightSub}</div> : null}
          </div>
        ) : null}
      </div>
      {meta || action ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">{meta}</div>
          {action}
        </div>
      ) : null}
    </li>
  );
}

/** "Closes 30 Dec 2026 · in 20 days". Amber when fewer than `warnDays` days are left. */
export function CloseIn({ close, today, warnDays = 14, short }: { close: string; today: string; warnDays?: number; short?: boolean }) {
  const left = daysBetween(today, close);
  const soon = left < warnDays;
  const words = left <= 0 ? "closes today" : left === 1 ? "1 day left" : `${left} days left`;
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap text-xs", soon ? "font-medium text-amber-800" : "text-slate-500")}>
      {soon ? <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" /> : null}
      {short ? words : `Claims close ${fmtDate(close)} · ${words}`}
    </span>
  );
}

/** Used-vs-limit bar: solid for approved, lighter for pending. */
export function Meter({ approved, pending, limit }: { approved: number; pending: number; limit: number }) {
  const pct = (n: number) => (limit > 0 ? Math.max(0, Math.min(100, (n / limit) * 100)) : 0);
  const a = pct(approved);
  const p = Math.min(100 - a, pct(pending));
  const over = approved + pending > limit;
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`${Math.round(a + p)}% of the limit used`}>
      <div className={cx("h-full", over ? "bg-amber-500" : "bg-brand-600")} style={{ width: `${a}%` }} />
      <div className={cx("h-full", over ? "bg-amber-300" : "bg-brand-300")} style={{ width: `${p}%` }} />
    </div>
  );
}

/** Phone-only row of three small headline numbers (StatGrid stacks them one per row, which is too tall on a phone). */
export function MiniStats({ items }: { items: Array<{ label: string; value: ReactNode; href?: string; tone?: "attention" | "default" }> }) {
  return (
    <div className="mb-6 grid grid-cols-3 divide-x divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card sm:hidden">
      {items.map((it) => {
        const inner = (
          <>
            <div className="text-[11px] font-medium leading-tight text-slate-500">{it.label}</div>
            <div className={cx("num mt-1 truncate text-base font-semibold", it.tone === "attention" ? "text-amber-700" : "text-slate-900")}>{it.value}</div>
          </>
        );
        return it.href ? (
          <Link key={it.label} href={it.href} className="min-w-0 px-3 py-2.5 hover:bg-slate-50">
            {inner}
          </Link>
        ) : (
          <div key={it.label} className="min-w-0 px-3 py-2.5">
            {inner}
          </div>
        );
      })}
    </div>
  );
}
