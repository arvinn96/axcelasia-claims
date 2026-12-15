"use client";
/**
 * Per-line decision on the approval review: a compact Approve / Reject switch, the approved amount
 * (2 decimals, cannot exceed the claimable amount) and a remark. Field names are the ones the
 * decide action reads: decision_<id>, amount_<id>, remark_<id>.
 */
import { useState } from "react";
import { Check, X } from "lucide-react";

const fmt = (n: number) => n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function LineDecision({
  id,
  claimable,
  defaultReject,
  defaultAmount,
  defaultRemark,
  flagged,
}: {
  id: number;
  claimable: number;
  defaultReject: boolean;
  defaultAmount: number;
  defaultRemark: string;
  flagged: boolean;
}) {
  const [reject, setReject] = useState(defaultReject);
  const [amount, setAmount] = useState(defaultAmount.toFixed(2));
  const n = Number(amount);
  const valid = amount.trim() !== "" && Number.isFinite(n);
  const cents = valid ? Math.round(n * 100) : null;
  const max = Math.round(claimable * 100);
  const reduced = !reject && cents !== null && cents < max;
  const tooHigh = !reject && cents !== null && cents > max;

  const opt = "relative flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition-colors sm:flex-none";
  return (
    <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-3 sm:grid-cols-[auto_9.5rem_minmax(0,1fr)] sm:items-start">
      <fieldset className="col-span-2 min-w-0 sm:col-span-1">
        <legend className="mb-1.5 block text-xs font-medium text-slate-500">Decision</legend>
        <div className="flex rounded-lg bg-slate-200/70 p-0.5">
          <label className={`${opt} ${!reject ? "bg-white text-emerald-700 shadow-sm ring-1 ring-slate-900/5" : "text-slate-600 hover:text-slate-900"} has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-500`}>
            <input type="radio" name={`decision_${id}`} value="approve" checked={!reject} onChange={() => setReject(false)} className="sr-only" />
            <Check className="h-4 w-4" aria-hidden="true" />
            Approve
          </label>
          <label className={`${opt} ${reject ? "bg-white text-red-700 shadow-sm ring-1 ring-slate-900/5" : "text-slate-600 hover:text-slate-900"} has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-500`}>
            <input type="radio" name={`decision_${id}`} value="reject" checked={reject} onChange={() => setReject(true)} className="sr-only" />
            <X className="h-4 w-4" aria-hidden="true" />
            Reject
          </label>
        </div>
      </fieldset>

      <div className="min-w-0">
        <label htmlFor={`amount_${id}`} className="mb-1.5 block text-xs font-medium text-slate-500">
          Approved amount
        </label>
        <div className={reject ? "hidden" : "relative"}>
          <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-sm text-slate-400">RM</span>
          <input
            id={`amount_${id}`}
            name={`amount_${id}`}
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            max={claimable}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            onBlur={() => {
              if (valid) setAmount(n.toFixed(2));
            }}
            className={`num block h-9 w-full rounded-lg border bg-white pl-10 pr-3 text-right text-sm text-slate-900 shadow-sm focus:outline-none focus:ring-2 ${
              tooHigh ? "border-red-400 focus:border-red-500 focus:ring-red-500/20" : reduced ? "border-amber-400 focus:border-amber-500 focus:ring-amber-500/20" : "border-slate-300 focus:border-brand-500 focus:ring-brand-500/20"
            }`}
          />
        </div>
        {reject ? (
          <div className="num flex h-9 items-center justify-end rounded-lg border border-dashed border-red-200 bg-red-50/60 px-3 text-sm text-red-700">RM 0.00</div>
        ) : null}
        {tooHigh ? (
          <p className="mt-1 text-xs text-red-700">At most RM {fmt(claimable)}.</p>
        ) : reduced && cents !== null ? (
          <p className="mt-1 text-xs text-amber-700">Reduced by RM {fmt((max - cents) / 100)}</p>
        ) : null}
      </div>

      <div className="min-w-0">
        <label htmlFor={`remark_${id}`} className="mb-1.5 block text-xs font-medium text-slate-500">
          Remark
        </label>
        <input
          id={`remark_${id}`}
          name={`remark_${id}`}
          defaultValue={defaultRemark}
          placeholder={reject ? "Why rejected?" : reduced ? "Why reduced?" : "Optional"}
          className="block h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
        />
      </div>
    </div>
  );
}
