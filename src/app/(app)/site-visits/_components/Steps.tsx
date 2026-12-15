import { Check } from "lucide-react";
import { cx } from "@/components/ui";

const STEPS = ["Job and vehicle", "Locations and days", "Create lines"];

/** Slim three-step progress line for planning site visits. */
export function PlanSteps({ current }: { current: 1 | 2 | 3 }) {
  return (
    <ol className="mb-6 flex items-center gap-2 overflow-hidden rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-card" aria-label="Steps">
      {STEPS.map((label, i) => {
        const n = i + 1;
        const done = n < current;
        const here = n === current;
        return (
          <li key={label} aria-current={here ? "step" : undefined} className="flex min-w-0 flex-1 items-center gap-2">
            {i > 0 ? <span aria-hidden="true" className={cx("hidden h-px w-6 shrink-0 sm:block lg:w-10", n <= current ? "bg-emerald-400" : "bg-slate-200")} /> : null}
            <span
              className={cx(
                "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                done && "bg-emerald-500 text-white",
                here && "bg-brand-600 text-white",
                !done && !here && "border border-slate-300 text-slate-500",
              )}
            >
              {done ? <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" /> : n}
            </span>
            <span className={cx("min-w-0 text-xs leading-tight sm:text-sm", here ? "font-semibold text-slate-900" : done ? "text-slate-600" : "text-slate-400")}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}
