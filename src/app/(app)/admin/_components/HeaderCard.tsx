import type { ReactNode } from "react";
import { cx } from "@/components/ui";

/**
 * Same look as the shared Card, but the header keeps `actions` (a status badge or a small button) on the right
 * of a long description instead of wrapping below it. Body is flush (no padding); `footer` is the grey strip.
 * (Shared Card request: give its title block `flex-1` so this local copy is no longer needed.)
 */
export function HeaderCard({ icon, title, description, actions, children, footer, className }: { icon?: ReactNode; title: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode; footer?: ReactNode; className?: string }) {
  return (
    <section className={cx("mb-6 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card", className)}>
      <header className={cx("grid items-start gap-x-3 gap-y-2 px-5 py-4", icon ? "grid-cols-[auto_minmax(0,1fr)] sm:grid-cols-[auto_minmax(0,1fr)_auto]" : "grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto]")}>
        {icon ? <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 [&_svg]:h-4 [&_svg]:w-4">{icon}</span> : null}
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h2 className="text-[15px] font-semibold text-slate-900">{title}</h2>
          {description ? <p className="mt-0.5 text-sm text-slate-500">{description}</p> : null}
        </div>
        {actions ? <div className={cx("flex min-w-0 max-w-full flex-wrap items-center gap-2", icon ? "col-start-2 sm:col-start-3 sm:row-start-1" : null)}>{actions}</div> : null}
      </header>
      {children ? <div className="border-t border-slate-100">{children}</div> : null}
      {footer ? <footer className="flex flex-wrap items-center gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3">{footer}</footer> : null}
    </section>
  );
}
