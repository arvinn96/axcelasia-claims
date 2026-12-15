"use client";

import { useState } from "react";
import { FileCheck2 } from "lucide-react";
import { Checkbox, Field, Input, LinkButton, Select } from "@/components/ui";
import type { ClaimLine } from "@/db/schema";
import { DateInput } from "@/components/DateInput";
import { FileDrop } from "@/components/FileDrop";
import { WorkingButton } from "@/components/WorkingButton";

export type CatOption = {
  id: number;
  name: string;
  unit: "amount" | "km" | "days";
  code?: string;
  isMileage: boolean;
  needsReceipt: boolean;
  subtypes: Array<{ id: number; name: string }>;
};
/** Values read from a document in the upload inbox, used to fill the form. */
export type LinePrefill = { attachmentId: number; fileName: string; categoryId: number | null; subtypeId: number | null; date: string | null; amount: number | null; currency: string | null; description: string | null };
export type SiteOption = { id: number; label: string; km: number | null };
type ExpenseEdit = Pick<ClaimLine, "id" | "categoryId" | "subtypeId" | "expenseDate" | "description" | "quantity" | "amountRequested" | "currency" | "fxRate" | "clientSiteId" | "chargeable"> & {
  receiptCount: number;
  claimUpdatedAt: string;
};

/** Add-a-line form. Client side only to show the right fields for the chosen category and pre-fill km from a site. */
export function LineForm({
  claimId,
  categories,
  sites,
  isJobClaim,
  chargeableDefault,
  canBeChargeable,
  today,
  action,
  prefill,
  editing,
}: {
  claimId: number;
  categories: CatOption[];
  sites: SiteOption[];
  isJobClaim: boolean;
  chargeableDefault: boolean;
  canBeChargeable: boolean;
  today: string;
  action: (formData: FormData) => void | Promise<void>;
  prefill?: LinePrefill;
  editing?: ExpenseEdit;
}) {
  const initialCategory = editing?.categoryId ?? prefill?.categoryId;
  const [catId, setCatId] = useState<number | "">(initialCategory && categories.some((c) => c.id === initialCategory) ? initialCategory : "");
  const initialQty = editing?.quantity == null ? "" : String(editing.quantity);
  const [qty, setQty] = useState(initialQty);
  const [currency, setCurrency] = useState(editing?.currency ?? prefill?.currency ?? "MYR");
  const cat = categories.find((c) => c.id === catId);
  const foreign = currency !== "MYR" && currency.length === 3;
  const subtype = editing?.subtypeId ?? prefill?.subtypeId;
  const amount = editing?.categoryId === catId ? editing.amountRequested : prefill?.amount;

  return (
    <form action={action}>
      <input type="hidden" name="claimId" value={claimId} />
      {editing ? <>
        <input type="hidden" name="lineId" value={editing.id} />
        <input type="hidden" name="claimUpdatedAt" value={editing.claimUpdatedAt} />
      </> : null}
      {prefill ? <input type="hidden" name="inboxAttachmentId" value={prefill.attachmentId} /> : null}
      {prefill ? (
        <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">
          <FileCheck2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <span>
            Filled in from <strong className="break-all">{prefill.fileName}</strong>. Check each field before adding the line; this document will be attached to it.
          </span>
        </div>
      ) : null}

      <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
        <Field label="Date of expense" required>
          <DateInput name="expenseDate" defaultValue={editing?.expenseDate ?? (prefill?.date && prefill.date <= today ? prefill.date : today)} max={today} required />
        </Field>
        <Field label="Category" required>
          <Select
            name="categoryId"
            required
            value={catId}
            onChange={(e) => {
              const next = e.target.value ? Number(e.target.value) : "";
              setCatId(next);
              setQty(next === editing?.categoryId ? initialQty : "");
            }}
          >
            <option value="">Choose a category…</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
        </Field>

        {cat && cat.subtypes.length > 0 ? (
          <Field label="Type" required>
            <Select key={cat.id} name="subtypeId" required defaultValue={subtype && cat.subtypes.some((x) => x.id === subtype) ? subtype : ""}>
              <option value="">Choose…</option>
              {cat.subtypes.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
          </Field>
        ) : null}

        {cat?.isMileage && isJobClaim ? (
          <Field label="Client site" hint="Optional. Choosing a site fills in its measured return distance.">
            <Select
              name="clientSiteId"
              defaultValue={editing?.clientSiteId ?? ""}
              onChange={(e) => {
                const s = sites.find((x) => x.id === Number(e.target.value));
                if (s?.km) setQty(String(s.km));
              }}
            >
              <option value="">No site</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>{s.label}{s.km ? ` (${s.km} km return)` : ""}</option>
              ))}
            </Select>
          </Field>
        ) : null}

        {cat && cat.unit !== "amount" ? (
          <Field label={cat.unit === "km" ? "Distance in km" : "Number of days"} required hint={cat.unit === "km" ? "Office to site and back. The amount is worked out from the policy rate." : "The amount is worked out from the policy rate."}>
            <Input type="number" name="quantity" step="0.1" min="0.1" max={cat.unit === "km" ? 5000 : 366} required value={qty} onChange={(e) => setQty(e.target.value)} />
          </Field>
        ) : null}

        {cat && cat.unit === "amount" ? (
          <>
            <Field label="Amount" required hint="As shown on the receipt, including tax.">
              <div className="flex gap-2">
                <div className="min-w-0 flex-1">
                  <Input type="number" name="amount" step="0.01" min="0.01" max="1000000" required placeholder="0.00" defaultValue={amount?.toFixed(2) ?? ""} className="num" />
                </div>
                <div className="w-20 shrink-0">
                  <Input name="currency" aria-label="Currency" value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} className="text-center uppercase" />
                </div>
              </div>
            </Field>
            {foreign ? (
              <Field label={`Exchange rate (RM per 1 ${currency})`} required>
                <Input type="number" name="fxRate" step="0.0001" min="0.0001" max="10000" defaultValue={editing?.currency === currency ? editing.fxRate : undefined} required />
              </Field>
            ) : null}
          </>
        ) : null}

        <Field label="Description" className="sm:col-span-2">
          <Input name="description" placeholder="What was it for? e.g. Taxi from KL Sentral to client office" maxLength={1000} defaultValue={editing?.description ?? prefill?.description ?? ""} />
        </Field>

        {cat && cat.unit === "amount" && !editing ? (
          <div className="sm:col-span-2">
            <div className="mb-1.5 text-sm font-medium text-slate-700">
              Receipts
              {cat.needsReceipt && !prefill ? <span className="ml-0.5 text-red-600" aria-hidden="true">*</span> : null}
              <span className="ml-2 text-xs font-normal text-slate-500">
                {prefill ? "The inbox document is attached already; add more if needed." : cat.needsReceipt ? "Required for this category." : "Optional."}
              </span>
            </div>
            <FileDrop name="receipts" compact />
          </div>
        ) : null}

        {isJobClaim && canBeChargeable ? (
          <div className="sm:col-span-2">
            <Checkbox name="chargeable" defaultChecked={editing?.chargeable ?? chargeableDefault} label="Chargeable to the client" hint="Untick for costs the firm absorbs." />
          </div>
        ) : null}
      </div>

      <div className="-mx-5 -mb-5 mt-5 flex flex-wrap items-center gap-3 border-t border-slate-100 bg-slate-50/70 px-5 py-3">
        <WorkingButton working={editing ? "Saving the expense…" : "Saving the line and reading any receipts…"} disabled={!cat}>
          {editing ? "Save expense" : "Add line"}
        </WorkingButton>
        {editing ? (
          <LinkButton href={`/claims/${claimId}#expense-${editing.id}`} variant="secondary">Cancel edit</LinkButton>
        ) : null}
        {editing && editing.receiptCount > 0 ? <span className="text-xs text-slate-600">Existing receipts stay attached.</span> : null}
        {!cat ? <span className="text-xs text-slate-500">Choose a category to continue.</span> : null}
      </div>
    </form>
  );
}
