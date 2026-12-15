import type { ComponentProps } from "react";
import { cx } from "@/components/ui";

const base =
  "block h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-[13px] text-slate-900 shadow-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20";

/** Small select for use inside a table row (same height as a small button). Always give it an aria-label. */
export function SmallSelect(p: ComponentProps<"select">) {
  return <select {...p} className={cx(base, "pr-7", p.className)} />;
}

/** Small text/number input for use inside a table row. Always give it an aria-label. */
export function SmallInput(p: ComponentProps<"input">) {
  return <input {...p} className={cx(base, "w-full placeholder:text-slate-400", p.className)} />;
}
