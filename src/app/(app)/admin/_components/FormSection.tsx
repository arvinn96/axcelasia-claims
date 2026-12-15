import type { ReactNode } from "react";
import { cx } from "@/components/ui";

/**
 * One part of a long settings form inside a Card: title and a short explanation on the left,
 * the fields on the right (stacked on small screens). Put several in one Card, separated by a line.
 */
export function FormSection({ title, description, children, className }: { title: ReactNode; description?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx("grid gap-x-8 gap-y-4 border-t border-slate-100 px-5 py-6 first:border-t-0 lg:grid-cols-[15rem_minmax(0,1fr)]", className)}>
      <div>
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        {description ? <p className="mt-1 text-sm leading-snug text-slate-500">{description}</p> : null}
      </div>
      <div className="min-w-0 max-w-3xl">{children}</div>
    </div>
  );
}
