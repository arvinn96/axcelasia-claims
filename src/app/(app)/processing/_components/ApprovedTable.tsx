"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { TableScroll } from "@/components/TableScroll";

export type ApprovedRow = { id: number; claimNo: string; staff: string; job: string; approved: string; net: string; amount: number; approvedOn: string; days: number };

const fmt = (n: number) => "RM " + n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const th = "whitespace-nowrap px-4 py-2.5 font-semibold first:pl-5 last:pr-5";
const td = "px-4 py-3 align-top first:pl-5 last:pr-5";

/** Approved claims with a select-all checkbox, a live count and total, and the action to prepare the selected claims. */
export function ApprovedTable({ rows }: { rows: ApprovedRow[] }) {
  const [sel, setSel] = useState<Set<number>>(new Set());
  const all = rows.length > 0 && sel.size === rows.length;
  const some = sel.size > 0 && !all;
  const toggle = (id: number) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const total = rows.filter((r) => sel.has(r.id)).reduce((a, r) => a + Math.round(r.amount * 100), 0) / 100;
  const box = "h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500";
  return (
    <>
      <TableScroll>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-500">
            <tr>
              <th scope="col" className={`${th} w-10`}>
                <input
                  type="checkbox"
                  className={box}
                  checked={all}
                  ref={(el) => {
                    if (el) el.indeterminate = some;
                  }}
                  onChange={() => setSel(all ? new Set() : new Set(rows.map((r) => r.id)))}
                  aria-label="Select all claims"
                />
              </th>
              <th scope="col" className={th}>Claim</th>
              <th scope="col" className={th}>Staff</th>
              <th scope="col" className={`${th} hidden lg:table-cell`}>Job code</th>
              <th scope="col" className={th}>Approved on</th>
              <th scope="col" className={`${th} text-right`}>To pay</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id} className={sel.has(r.id) ? "bg-brand-50/50" : "hover:bg-slate-50/60"} onClick={(e) => (e.target as HTMLElement).tagName !== "INPUT" && toggle(r.id)}>
                <td className={`${td} w-10`}>
                  <input type="checkbox" name="claim" value={r.id} className={box} checked={sel.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Select ${r.claimNo}`} />
                </td>
                <td className={td}>
                  <div className="font-medium text-slate-900">{r.claimNo}</div>
                </td>
                <td className={td}>{r.staff}</td>
                <td className={`${td} hidden lg:table-cell`}>{r.job}</td>
                <td className={`${td} whitespace-nowrap`}>
                  {r.approvedOn}
                  <div className={`mt-0.5 text-xs ${r.days > 14 ? "font-medium text-amber-700" : "text-slate-500"}`}>{r.days <= 0 ? "Today" : `${r.days} day${r.days === 1 ? "" : "s"} ago`}</div>
                </td>
                <td className={`${td} num whitespace-nowrap text-right font-medium text-slate-900`}>{r.net}{r.net !== r.approved ? <div className="text-xs text-slate-500">{r.approved} approved</div> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      <div className="border-t border-slate-200 bg-slate-50/70 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="text-slate-600">
            {sel.size ? `${sel.size} selected · ${fmt(total)} to pay` : "Select the claims for this payment run."}
          </span>
          <Button type="submit" disabled={!sel.size}>Prepare payment run</Button>
        </div>
      </div>
    </>
  );
}
