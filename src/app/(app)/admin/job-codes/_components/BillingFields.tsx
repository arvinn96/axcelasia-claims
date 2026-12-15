"use client";
import { useState } from "react";
import { Checkbox, Field, Select, cx } from "@/components/ui";

const BASIS_HELP: Record<string, string> = {
  percent_fee: "Expenses are billed as a share of the engagement fee.",
  itemised: "Each expense is billed at the client billing rates.",
  fixed: "One fixed amount is billed for expenses.",
  not_billable: "Expenses are not billed to the client.",
};

function MoneyInput({ name, defaultValue, prefix = "RM", suffix, max }: { name: string; defaultValue: string; prefix?: string; suffix?: string; max?: number }) {
  return (
    <div className="flex h-9 w-full overflow-hidden rounded-lg border border-slate-300 bg-white shadow-sm focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/20">
      {prefix ? <span className="inline-flex items-center border-r border-slate-200 bg-slate-50 px-3 text-sm text-slate-500">{prefix}</span> : null}
      <input type="number" step="0.01" min={0} max={max} name={name} defaultValue={defaultValue} className="num block h-full min-w-0 flex-1 border-0 bg-transparent px-3 text-sm text-slate-900 focus:outline-none" />
      {suffix ? <span className="inline-flex items-center border-l border-slate-200 bg-slate-50 px-3 text-sm text-slate-500">{suffix}</span> : null}
    </div>
  );
}

const money = (v: number | null | undefined) => (v == null ? "" : Number(v).toFixed(2));

/**
 * Billing fields. Only the fields for the chosen billing basis are shown; the others stay in the form
 * (hidden) so saving never clears a value the person did not see.
 */
export function BillingFields({
  billable,
  basis,
  engagementFee,
  billingPercent,
  fixedBillingAmount,
  defaultPercent,
  basisLabels,
}: {
  billable: boolean;
  basis: string;
  engagementFee: number | null;
  billingPercent: number | null;
  fixedBillingAmount: number | null;
  defaultPercent: number;
  basisLabels: Record<string, string>;
}) {
  const [b, setB] = useState(basis);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Checkbox name="billable" defaultChecked={billable} label="Billable to the client" hint="Untick for internal work that is not charged." />
      </div>
      <Field label="Billing basis" hint={BASIS_HELP[b]}>
        <Select name="billingBasis" value={b} onChange={(e) => setB(e.target.value)}>
          {Object.entries(basisLabels).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </Field>
      <Field label="Engagement fee" hint="Used for the cost warning and the percent-of-fee basis.">
        <MoneyInput name="engagementFee" defaultValue={money(engagementFee)} />
      </Field>
      <div className={cx(b !== "percent_fee" && "hidden")}>
        <Field label="Billing percentage" hint={`Leave blank to use the firm default (${defaultPercent}%).`}>
          <MoneyInput name="billingPercent" defaultValue={billingPercent == null ? "" : String(billingPercent)} prefix="" suffix="%" max={100} />
        </Field>
      </div>
      <div className={cx(b !== "fixed" && "hidden")}>
        <Field label="Fixed billing amount" required={b === "fixed"}>
          <MoneyInput name="fixedBillingAmount" defaultValue={money(fixedBillingAmount)} />
        </Field>
      </div>
    </div>
  );
}

/** Confidential checkbox; the code name field appears when it is ticked (and stays in the form either way). */
export function ConfidentialFields({ confidential, codeName }: { confidential: boolean; codeName: string }) {
  const [on, setOn] = useState(confidential);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Checkbox name="confidential" checked={on} onChange={(e) => setOn(e.target.checked)} label="Confidential job code" hint="People outside the team see the code name instead of the client." />
      </div>
      <div className={cx(!on && "hidden")}>
        <Field label="Code name" required={on}>
          <input name="codeName" defaultValue={codeName} required={on} className="block h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20" placeholder="e.g. Project Falcon" />
        </Field>
      </div>
    </div>
  );
}
