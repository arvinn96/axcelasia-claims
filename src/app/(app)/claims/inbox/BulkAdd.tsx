"use client";
/**
 * Select several inbox documents and add them all to one claim, optionally submitting it.
 * Each document keeps the details shown (and corrected) on its own card; only the claim is chosen here.
 * Documents are added one by one so a pop-up can show progress.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, CircleAlert, ListChecks, LoaderCircle, Send } from "lucide-react";
import { addInboxDocument, finishBulkAdd } from "./actions";

type Target = { value: string; label: string; group: "existing" | "new" };
type Row = { id: number; name: string; state: "waiting" | "adding" | "added" | "failed"; error?: string };

const boxes = () => Array.from(document.querySelectorAll<HTMLInputElement>("input[data-bulk-doc]"));

export function BulkAdd({ targets, defaultTarget, selectable }: { targets: Target[]; defaultTarget: string; selectable: number }) {
  const router = useRouter();
  const [count, setCount] = useState(0);
  const [target, setTarget] = useState(defaultTarget);
  const [phase, setPhase] = useState<"idle" | "adding" | "submitting" | "done">("idle");
  const [rows, setRows] = useState<Row[]>([]);
  const [claimId, setClaimId] = useState<number | null>(null);
  const [submitWanted, setSubmitWanted] = useState(false);
  const [outcome, setOutcome] = useState<{ submitted: boolean; errors: string[] } | null>(null);
  const all = useRef<HTMLInputElement>(null);

  const recount = useCallback(() => {
    const b = boxes();
    const n = b.filter((x) => x.checked).length;
    setCount(n);
    if (all.current) {
      all.current.checked = n > 0 && n === b.length;
      all.current.indeterminate = n > 0 && n < b.length;
    }
  }, []);

  useEffect(() => {
    const onChange = (e: Event) => {
      if ((e.target as HTMLElement)?.matches?.("input[data-bulk-doc]")) recount();
    };
    document.addEventListener("change", onChange);
    recount();
    return () => document.removeEventListener("change", onChange);
  }, [recount]);

  function toggleAll(on: boolean) {
    for (const b of boxes()) b.checked = on;
    recount();
  }

  const update = (id: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  async function run(submit: boolean) {
    const chosen = boxes().filter((b) => b.checked);
    if (!chosen.length) return;
    const list: Row[] = chosen.map((b) => ({ id: Number(b.dataset.bulkDoc), name: b.dataset.bulkName ?? "Document", state: "waiting" }));
    setRows(list);
    setSubmitWanted(submit);
    setOutcome(null);
    setClaimId(null);
    setPhase("adding");

    let t = target;
    let into: number | null = null;
    let failures = 0;
    for (const r of list) {
      update(r.id, { state: "adding" });
      const form = document.getElementById(`add-doc-${r.id}`) as HTMLFormElement | null;
      const fields: Record<string, string> = {};
      if (form) new FormData(form).forEach((v, k) => typeof v === "string" && (fields[k] = v));
      try {
        const res = await addInboxDocument({ attachmentId: r.id, fields }, t);
        if (res.ok && res.claimId) {
          update(r.id, { state: "added" });
          into = res.claimId;
          // A new claim is started by the first document; the rest go into that same claim.
          if (t.startsWith("new:")) t = `claim:${res.claimId}`;
        } else {
          failures++;
          update(r.id, { state: "failed", error: res.error ?? "Could not be added." });
        }
      } catch {
        failures++;
        update(r.id, { state: "failed", error: "Something went wrong. Try this one again." });
      }
    }
    setClaimId(into);
    if (into) {
      const doSubmit = submit && failures === 0;
      if (doSubmit) setPhase("submitting");
      try {
        setOutcome(await finishBulkAdd(into, doSubmit));
      } catch {
        setOutcome({ submitted: false, errors: ["The claim was saved but could not be submitted. Open it and press Submit."] });
      }
    }
    setPhase("done");
    toggleAll(false);
    router.refresh();
  }

  const added = rows.filter((r) => r.state === "added").length;
  const failed = rows.filter((r) => r.state === "failed").length;
  const finished = added + failed;
  const busy = phase === "adding" || phase === "submitting";

  if (selectable === 0 && phase === "idle") return null;

  return (
    <>
      <div hidden={selectable === 0} className="sticky top-16 z-20 mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white/95 px-4 py-3 shadow-card backdrop-blur">
        <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800">
          <input ref={all} type="checkbox" onChange={(e) => toggleAll(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500" />
          {count ? `${count} selected` : `Select all (${selectable})`}
        </label>
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
          <label className="sr-only" htmlFor="bulk-target">Claim to add the selected documents to</label>
          <select
            id="bulk-target"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="h-9 min-w-0 max-w-full flex-1 rounded-lg border border-slate-300 bg-white px-3 pr-8 text-sm shadow-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 sm:max-w-sm"
          >
            {targets.some((x) => x.group === "existing") ? (
              <optgroup label="Your draft and returned claims">
                {targets.filter((x) => x.group === "existing").map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
              </optgroup>
            ) : null}
            <optgroup label="Start a new claim">
              {targets.filter((x) => x.group === "new").map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
            </optgroup>
          </select>
          <button
            type="button"
            disabled={!count || busy}
            onClick={() => run(false)}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-800 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ListChecks className="h-4 w-4" aria-hidden="true" /> Add selected
          </button>
          <button
            type="button"
            disabled={!count || busy}
            onClick={() => run(true)}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-brand-600 px-3.5 text-sm font-medium text-white shadow-sm hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="h-4 w-4" aria-hidden="true" /> Add selected and submit
          </button>
        </div>
      </div>

      {phase !== "idle" ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-labelledby="bulk-title">
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
            <h2 id="bulk-title" className="text-lg font-semibold text-slate-900">
              {phase === "adding"
                ? "Adding documents to the claim"
                : phase === "submitting"
                  ? "Submitting the claim"
                  : outcome?.submitted
                    ? "Claim submitted"
                    : added === 0
                      ? "Nothing was added"
                      : failed
                        ? `Added ${added} of ${rows.length}`
                        : "All documents added"}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {phase === "adding"
                ? `${finished} of ${rows.length} done. Please keep this page open.`
                : phase === "submitting"
                  ? "Running the checks and sending it to your approver."
                  : outcome?.submitted
                    ? "Your approver has been notified."
                    : added === 0
                      ? "Fix the details on each document below, then try again."
                      : submitWanted && failed
                        ? "The claim was not submitted because some documents could not be added. Fix them, add them, then submit the claim."
                        : outcome?.errors.length
                          ? "The documents were added, but the claim could not be submitted yet:"
                          : "Check the claim, then submit it when you are ready."}
            </p>
            {outcome?.errors.length ? (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-700">
                {outcome.errors.map((e) => <li key={e}>{e}</li>)}
              </ul>
            ) : null}

            <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-brand-600 transition-all duration-500" style={{ width: `${rows.length ? Math.round((finished / rows.length) * 100) : 0}%` }} />
            </div>

            <ul className="mt-4 max-h-72 divide-y divide-slate-100 overflow-auto rounded-md border border-slate-200">
              {rows.map((r) => (
                <li key={r.id} className="flex items-start gap-3 px-3 py-2.5 text-sm">
                  <span className="mt-0.5 shrink-0">
                    {r.state === "adding" ? (
                      <LoaderCircle className="h-4 w-4 animate-spin text-brand-600" aria-label="Adding" />
                    ) : r.state === "added" ? (
                      <Check className="h-4 w-4 text-emerald-600" aria-label="Added" />
                    ) : r.state === "failed" ? (
                      <CircleAlert className="h-4 w-4 text-red-600" aria-label="Not added" />
                    ) : (
                      <span className="block h-4 w-4 rounded-full border-2 border-slate-300" aria-label="Waiting" />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-slate-900">{r.name}</span>
                    <span className={"block text-xs " + (r.state === "failed" ? "text-red-700" : "text-slate-500")}>
                      {r.state === "waiting" ? "Waiting" : r.state === "adding" ? "Adding…" : r.state === "added" ? "Added" : r.error}
                    </span>
                  </span>
                </li>
              ))}
            </ul>

            {phase === "done" ? (
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPhase("idle")}
                  className="inline-flex h-9 items-center rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-800 shadow-sm hover:bg-slate-50"
                >
                  {added === rows.length ? "Stay in the inbox" : "Fix the others"}
                </button>
                {claimId ? (
                  <button
                    type="button"
                    onClick={() => router.push(`/claims/${claimId}`)}
                    className="inline-flex h-9 items-center rounded-lg bg-brand-600 px-3.5 text-sm font-medium text-white shadow-sm hover:bg-brand-700"
                  >
                    Open the claim
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
