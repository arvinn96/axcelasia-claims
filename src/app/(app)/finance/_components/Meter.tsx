/**
 * Thin horizontal bars for the approval and finance screens (server components).
 * Meter: how much of a limit is used. RecoveryBar: how much of the cost has been billed.
 * Colour is never the only signal: each bar has its numbers in words beside it.
 */
import { Badge, cx } from "@/components/ui";

/** Used of a limit, e.g. a benefit cap. Amber when nearly used up (>= 80%), amber + label when reached. */
export function Meter({ used, limit, label, detail, className }: { used: number; limit: number; label: React.ReactNode; detail: React.ReactNode; className?: string }) {
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  const tone = pct >= 100 ? "bg-amber-500" : pct >= 80 ? "bg-amber-400" : "bg-brand-500";
  return (
    <div className={cx("min-w-0", className)}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate text-slate-700">{label}</span>
        <span className="num shrink-0 text-xs text-slate-500">{detail}</span>
      </div>
      <div
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
        aria-label={typeof label === "string" ? label : undefined}
      >
        <div className={cx("h-full rounded-full", tone)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/**
 * Billed against cost. Green at 100% or more, brand blue from 50%, amber below (needs a look).
 * Shows the percentage beside the bar.
 */
export function RecoveryBar({ billed, cost, className }: { billed: number; cost: number; className?: string }) {
  if (cost <= 0) return <span className="text-slate-400">–</span>;
  const rate = (billed / cost) * 100;
  const w = Math.max(0, Math.min(100, rate));
  const tone = rate >= 100 ? "bg-emerald-500" : rate >= 50 ? "bg-brand-500" : "bg-amber-400";
  return (
    <div className={cx("flex items-center justify-end gap-2.5", className)}>
      <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-100 2xl:w-20" aria-hidden="true">
        <div className={cx("h-full rounded-full", tone)} style={{ width: `${w}%` }} />
      </div>
      <span className={cx("num w-12 text-right", rate < 50 ? "text-amber-700" : "text-slate-900")}>{rate.toFixed(0)}%</span>
    </div>
  );
}

/** Stacked bar of amounts (e.g. unbilled expenses by age), with a legend underneath. */
export function StackedBar({ parts, format }: { parts: Array<{ label: string; value: number; color: string }>; format: (n: number) => string }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
        {total > 0 ? parts.map((p) => (p.value > 0 ? <div key={p.label} className={p.color} style={{ width: `${(p.value / total) * 100}%` }} /> : null)) : null}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
        {parts.map((p) => (
          <div key={p.label} className="min-w-0">
            <dt className="flex items-center gap-1.5 text-xs text-slate-500">
              <span className={cx("h-2 w-2 shrink-0 rounded-full", p.color)} aria-hidden="true" />
              {p.label}
            </dt>
            <dd className={cx("num mt-0.5 text-sm font-medium", p.value > 0 ? "text-slate-900" : "text-slate-400")}>{format(p.value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Days since something, as a badge that turns amber (ageing) and red (overdue), with the word too. */
export function AgeLabel({ days, warnAt = 30, overdueAt = 60 }: { days: number; warnAt?: number; overdueAt?: number }) {
  const text = days <= 0 ? "Today" : `${days} day${days === 1 ? "" : "s"}`;
  if (days > overdueAt) return <Badge color="red" dot>{text} · overdue</Badge>;
  if (days > warnAt) return <Badge color="amber" dot>{text}</Badge>;
  return <Badge color="gray">{text}</Badge>;
}
