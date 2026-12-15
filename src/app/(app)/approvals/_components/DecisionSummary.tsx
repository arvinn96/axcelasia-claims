"use client";
/**
 * Live totals in the decision panel: what the approver is about to approve, given the per-line
 * choices in the form. Reads the form's own fields, so it never changes what is submitted.
 */
import { useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";

type Line = { id: number; claimable: number; red: boolean };
type State = { approved: number; rejectedLines: number; reducedLines: number; redApproved: number };

const fmt = (n: number) => "RM " + n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function read(form: HTMLFormElement | null, lines: Line[], initial: State): State {
  if (!form) return initial;
  let approved = 0;
  let rejectedLines = 0;
  let reducedLines = 0;
  let redApproved = 0;
  for (const l of lines) {
    const choice = (form.elements.namedItem(`decision_${l.id}`) as RadioNodeList | null)?.value;
    if (choice === "reject") {
      rejectedLines++;
      continue;
    }
    const raw = (form.elements.namedItem(`amount_${l.id}`) as HTMLInputElement | null)?.value ?? "";
    const n = raw.trim() === "" ? l.claimable : Number(raw);
    const amt = Number.isFinite(n) ? Math.round(n * 100) : Math.round(l.claimable * 100);
    approved += amt;
    if (amt < Math.round(l.claimable * 100)) reducedLines++;
    if (l.red) redApproved++;
  }
  return { approved: approved / 100, rejectedLines, reducedLines, redApproved };
}

export function DecisionSummary({ formId, lines, claimable, initial }: { formId: string; lines: Line[]; claimable: number; initial: State }) {
  const [s, setS] = useState<State>(initial);
  useEffect(() => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;
    const update = () => setS(read(form, lines, initial));
    update();
    form.addEventListener("input", update);
    form.addEventListener("change", update);
    return () => {
      form.removeEventListener("input", update);
      form.removeEventListener("change", update);
    };
  }, [formId, lines, initial]);

  const less = Math.round((claimable - s.approved) * 100) / 100;
  return (
    <div>
      <dl className="space-y-1.5 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-slate-500">Claimable</dt>
          <dd className="num text-slate-700">{fmt(claimable)}</dd>
        </div>
        {less > 0 ? (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-slate-500">
              {[s.reducedLines ? `${s.reducedLines} reduced` : "", s.rejectedLines ? `${s.rejectedLines} rejected` : ""].filter(Boolean).join(", ") || "Less"}
            </dt>
            <dd className="num text-amber-700">− {fmt(less)}</dd>
          </div>
        ) : null}
        <div className="flex items-baseline justify-between gap-3 border-t border-slate-100 pt-2">
          <dt className="font-medium text-slate-900">You approve</dt>
          <dd className="num text-xl font-semibold tracking-tight text-slate-900" aria-live="polite">
            {fmt(s.approved)}
          </dd>
        </div>
      </dl>
      {s.redApproved > 0 ? (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
          <span>
            You are approving {s.redApproved === 1 ? "a line" : `${s.redApproved} lines`} with a problem flag. A comment is required.
          </span>
        </p>
      ) : null}
      {s.rejectedLines === lines.length && lines.length > 0 ? (
        <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">Every line is rejected. Use Reject claim instead of Approve.</p>
      ) : null}
    </div>
  );
}
