"use client";

import { useState } from "react";
import { Field, Input, Select } from "@/components/ui";
import { rm, round2 } from "@/lib/money";
import { netInvoiceAmount } from "@/lib/finance/billing-net";
import { useInvoiceProposal } from "./InvoiceForm";

export function BilledAmount({ reasons }: { reasons: readonly string[] }) {
  const proposed = useInvoiceProposal();
  const [gross, setGross] = useState<string | null>(null);
  const [writeOff, setWriteOff] = useState("0.00");
  const amount = gross ?? proposed.toFixed(2);
  const net = amount.trim() ? netInvoiceAmount(Number(amount), Number(writeOff)) : null;
  const differs = !!amount.trim() && round2(Number(amount)) !== proposed;

  return (
    <>
      <Field label="Gross billing amount (RM)" required hint={`Proposed ${rm(proposed)} before any write-off.`}>
        <Input name="grossAmount" type="number" inputMode="decimal" step="0.01" min="0" required value={amount}
          onChange={(event) => setGross(event.target.value)} className="num text-right" />
      </Field>
      <Field label="Not recoverable (RM)" hint="Subtract this amount from the gross billing amount.">
        <Input name="notRecoverable" type="number" inputMode="decimal" step="0.01" min="0" max={amount || undefined}
          value={writeOff} onChange={(event) => setWriteOff(event.target.value)} className="num text-right" />
      </Field>
      <div className="flex items-baseline justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 sm:col-span-2" role="status">
        <span className="text-sm font-medium text-slate-900">Net amount billed</span>
        {net === null
          ? <span className="text-sm text-red-700">Check the gross and not recoverable amounts.</span>
          : <strong className="num">{rm(net)}</strong>}
      </div>
      {differs ? (
        <Field label="Reason for changing the gross amount" required className="sm:col-span-2">
          <Select name="differenceReason" defaultValue="" required>
            <option value="" disabled>Choose a reason</option>
            {reasons.map((reason) => <option key={reason}>{reason}</option>)}
          </Select>
        </Field>
      ) : null}
    </>
  );
}
