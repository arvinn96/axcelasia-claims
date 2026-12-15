"use client";
import { useState } from "react";
import { Field } from "@/components/ui";
import { DateInput } from "@/components/DateInput";
import { addDays, fmtDate } from "@/lib/dates";

/** Start date, end date + buffer days, with the calculated close date shown live. */
export function EndBufferFields({ startDate, endDate, bufferDays }: { startDate: string; endDate: string; bufferDays: number }) {
  const [start, setStart] = useState(startDate);
  const [end, setEnd] = useState(endDate);
  const [buf, setBuf] = useState(String(bufferDays));
  const n = Number(buf);
  const close = /^\d{4}-\d{2}-\d{2}$/.test(end) && buf !== "" && Number.isFinite(n) ? fmtDate(addDays(end, n)) : "–";
  return (
    <>
      <Field label="Start date" required>
        <DateInput name="startDate" required defaultValue={startDate} onChange={setStart} />
      </Field>
      <Field label="End date" required>
        <DateInput name="endDate" required defaultValue={endDate} min={start || undefined} onChange={setEnd} />
      </Field>
      <Field label="Buffer after end" required hint="Claims can still be submitted during the buffer.">
        <div className="flex h-9 w-full overflow-hidden rounded-lg border border-slate-300 bg-white shadow-sm focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/20">
          <input type="number" min={0} step={1} name="bufferDays" required value={buf} onChange={(e) => setBuf(e.target.value)} className="num block h-full min-w-0 flex-1 border-0 bg-transparent px-3 text-sm text-slate-900 focus:outline-none" />
          <span className="inline-flex items-center border-l border-slate-200 bg-slate-50 px-3 text-sm text-slate-500">days</span>
        </div>
      </Field>
      <div className="text-sm">
        <span className="mb-1.5 block font-medium text-slate-700">Close date</span>
        <div className="num flex h-9 items-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 text-slate-800">{close}</div>
        <span className="mt-1 block text-xs text-slate-500">Last day to submit claims: end date plus buffer.</span>
      </div>
    </>
  );
}
