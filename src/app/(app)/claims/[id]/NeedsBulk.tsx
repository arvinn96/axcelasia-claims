"use client";
/**
 * Bar on top of "Needs your details": select some or all documents, then add them all (each with the details
 * on its own card) or have the AI read them again. A pop-up shows each document's result.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, CircleAlert, ListChecks, LoaderCircle, RefreshCw } from "lucide-react";
import { addClaimDocumentFields, finishClaimUpload, rereadClaimDocumentById } from "./upload-actions";

type Row = { id: number; name: string; state: "waiting" | "working" | "done" | "failed"; note?: string };
const boxes = () => Array.from(document.querySelectorAll<HTMLInputElement>("input[data-need-doc]"));

export function NeedsBulk({ claimId, total, aiReady }: { claimId: number; total: number; aiReady: boolean }) {
  const router = useRouter();
  const [count, setCount] = useState(0);
  const [phase, setPhase] = useState<"idle" | "working" | "done">("idle");
  const [mode, setMode] = useState<"add" | "read">("add");
  const [rows, setRows] = useState<Row[]>([]);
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
    const onChange = (e: Event) => (e.target as HTMLElement)?.matches?.("input[data-need-doc]") && recount();
    document.addEventListener("change", onChange);
    recount();
    return () => document.removeEventListener("change", onChange);
  }, [recount]);
  const toggleAll = (on: boolean) => {
    boxes().forEach((b) => (b.checked = on));
    recount();
  };
  const update = (id: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  async function run(which: "add" | "read") {
    const chosen = boxes().filter((b) => b.checked);
    if (!chosen.length) return;
    const list: Row[] = chosen.map((b) => ({ id: Number(b.dataset.needDoc), name: b.dataset.needName ?? "Document", state: "waiting" }));
    setMode(which);
    setRows(list);
    setPhase("working");
    for (const r of list) {
      update(r.id, { state: "working" });
      try {
        if (which === "add") {
          const form = document.getElementById(`need-${r.id}`) as HTMLFormElement | null;
          const fields: Record<string, string> = {};
          if (form) new FormData(form).forEach((v, k) => typeof v === "string" && (fields[k] = v));
          const res = await addClaimDocumentFields(claimId, r.id, fields);
          update(r.id, res.ok ? { state: "done", note: "Added as an expense" } : { state: "failed", note: res.error });
        } else {
          const res = await rereadClaimDocumentById(claimId, r.id);
          update(r.id, res.state === "added" ? { state: "done", note: res.summary } : { state: "failed", note: res.reason });
        }
      } catch {
        update(r.id, { state: "failed", note: "Something went wrong. Try this one again." });
      }
    }
    try {
      await finishClaimUpload(claimId);
    } catch {
      /* lines are saved; checks run again on submit */
    }
    setPhase("done");
    toggleAll(false);
    router.refresh();
  }

  const done = rows.filter((r) => r.state === "done").length;
  const failed = rows.filter((r) => r.state === "failed").length;
  const finished = done + failed;
  if (total === 0 && phase === "idle") return null;

  return (
    <>
      <div hidden={total === 0} className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-2.5">
        <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700">
          <input ref={all} type="checkbox" onChange={(e) => toggleAll(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500" />
          {count ? `${count} selected` : `Select all (${total})`}
        </label>
        <div className="flex flex-wrap gap-2">
          {aiReady ? (
            <button
              type="button"
              disabled={!count || phase === "working"}
              onClick={() => run("read")}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-medium text-slate-800 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" /> Read selected again
            </button>
          ) : null}
          <button
            type="button"
            disabled={!count || phase === "working"}
            onClick={() => run("add")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand-600 px-3 text-[13px] font-medium text-white shadow-sm hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ListChecks className="h-4 w-4" aria-hidden="true" /> Add selected{count ? ` (${count})` : ""}
          </button>
        </div>
      </div>

      {phase !== "idle" ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-labelledby="needs-bulk-title">
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
            <h2 id="needs-bulk-title" className="text-lg font-semibold text-slate-900">
              {phase === "working"
                ? mode === "add"
                  ? "Adding the selected documents"
                  : "Reading the selected documents again"
                : failed === 0
                  ? mode === "add"
                    ? "All added"
                    : "All read and added"
                  : `${done} of ${rows.length} ${mode === "add" ? "added" : "read and added"}`}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {phase === "working" ? `${finished} of ${rows.length} done. Please keep this page open.` : failed ? "The others still need your details: fix what is listed on each card." : "Check the expense lines, then submit."}
            </p>
            <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-brand-600 transition-all duration-500" style={{ width: `${rows.length ? Math.round((finished / rows.length) * 100) : 0}%` }} />
            </div>
            <ul className="mt-4 max-h-80 divide-y divide-slate-100 overflow-auto rounded-md border border-slate-200">
              {rows.map((r) => (
                <li key={r.id} className="flex items-start gap-3 px-3 py-2.5 text-sm">
                  <span className="mt-0.5 shrink-0">
                    {r.state === "working" ? (
                      <LoaderCircle className="h-4 w-4 animate-spin text-brand-600" aria-label="Working" />
                    ) : r.state === "done" ? (
                      <Check className="h-4 w-4 text-emerald-600" aria-label="Done" />
                    ) : r.state === "failed" ? (
                      <CircleAlert className="h-4 w-4 text-amber-600" aria-label="Needs your details" />
                    ) : (
                      <span className="block h-4 w-4 rounded-full border-2 border-slate-300" aria-label="Waiting" />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-slate-900">{r.name}</span>
                    <span className={"block text-xs " + (r.state === "failed" ? "text-amber-800" : "text-slate-500")}>
                      {r.state === "waiting" ? "Waiting" : r.state === "working" ? (mode === "add" ? "Adding…" : "Reading with AI…") : r.note}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            {phase === "done" ? (
              <div className="mt-5 flex justify-end">
                <button type="button" onClick={() => setPhase("idle")} className="inline-flex h-9 items-center rounded-lg bg-brand-600 px-4 text-sm font-medium text-white shadow-sm hover:bg-brand-700">
                  Done
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
