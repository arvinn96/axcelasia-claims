import { Check, X } from "lucide-react";
import { cx } from "@/components/ui";

const STEPS = ["Add expenses", "Check", "Submit", "Approval", "Paid"];

/** Where is this claim? Returns the 1-based step the claimant is on (6 = everything done). */
export function claimStep(status: string, hasExpenses: boolean): number {
  if (status === "draft" || status === "returned") return hasExpenses ? 2 : 1;
  if (status === "submitted" || status === "with_approver") return 4;
  if (status === "approved") return 5;
  if (status === "processed") return 6;
  return 4; // rejected
}

/** A slim progress line: done steps ticked, the current one highlighted. Fits a 390 px phone. */
export function ClaimSteps({ current, rejected, className, ariaLabel = "Claim progress" }: { current: number; rejected?: boolean; className?: string; ariaLabel?: string }) {
  return (
    <ol className={cx("flex items-start", className)} aria-label={ariaLabel}>
      {STEPS.map((label, i) => {
        const n = i + 1;
        const done = n < current;
        const here = n === current;
        const bad = here && rejected;
        return (
          <li key={label} aria-current={here ? "step" : undefined} className="relative flex min-w-0 flex-1 flex-col items-center text-center">
            {i > 0 ? <span aria-hidden="true" className={cx("absolute right-1/2 top-3 h-0.5 w-full -translate-y-1/2", n <= current ? "bg-emerald-500" : "bg-slate-200")} /> : null}
            <span
              aria-hidden="true"
              className={cx(
                "relative z-10 flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold ring-4 ring-white",
                done && "bg-emerald-500 text-white",
                here && !bad && "bg-brand-600 text-white",
                bad && "bg-red-600 text-white",
                !done && !here && "border border-slate-300 bg-white text-slate-500",
              )}
            >
              {done ? <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" /> : bad ? <X className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" /> : n}
            </span>
            <span className={cx("mt-1.5 px-0.5 text-[11px] leading-tight sm:text-xs", here ? (bad ? "font-semibold text-red-700" : "font-semibold text-slate-900") : done ? "text-slate-600" : "text-slate-400")}>
              {bad && n === 4 ? "Rejected" : here && label === "Paid" ? "Payment" : label}
              <span className="sr-only">{done ? ", complete" : !here ? ", upcoming" : ""}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
