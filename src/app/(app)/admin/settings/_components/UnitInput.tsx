import type { ComponentProps } from "react";

/** Number field with its unit attached on the right ("days", "%", "km") or "RM" on the left. */
export function UnitInput({ unit, ...p }: ComponentProps<"input"> & { unit: string }) {
  const prefix = unit === "RM";
  const addon = <span className="inline-flex shrink-0 items-center whitespace-nowrap bg-slate-50 px-3 text-sm text-slate-500">{unit}</span>;
  return (
    <div className="flex h-9 w-full overflow-hidden rounded-lg border border-slate-300 bg-white shadow-sm focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/20">
      {prefix ? <>{addon}<span className="w-px bg-slate-200" /></> : null}
      <input {...p} className="num block h-full min-w-0 flex-1 border-0 bg-transparent px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none" />
      {!prefix ? <><span className="w-px bg-slate-200" />{addon}</> : null}
    </div>
  );
}
