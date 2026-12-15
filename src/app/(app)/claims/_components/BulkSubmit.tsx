"use client";
/**
 * My claims: tick several draft or returned claims (or select all) and submit them in one go.
 * Each claim goes through exactly the same checks as its own Submit button; a pop-up shows progress
 * and, for any claim that could not be submitted, why.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, CircleAlert, LoaderCircle, Send, Trash2 } from "lucide-react";
import { submitOneClaim } from "../actions";
import { deleteSelectedDrafts } from "../draft-actions";
import { Button, Notice } from "@/components/ui";

type Row = { id: number; name: string; state: "waiting" | "sending" | "sent" | "failed"; errors?: string[] };

/** Only the checkboxes that are visible (the table and the phone list both render them). */
const boxes = () => Array.from(document.querySelectorAll<HTMLInputElement>("input[data-bulk-claim]")).filter((b) => b.offsetParent !== null);

export function BulkSubmit({ selectable }: { selectable: number }) {
  const router = useRouter();
  const [count, setCount] = useState(0);
  const [readyCount, setReadyCount] = useState(0);
  const [draftCount, setDraftCount] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; message: string } | null>(null);
  const [phase, setPhase] = useState<"idle" | "sending" | "done">("idle");
  const [rows, setRows] = useState<Row[]>([]);
  const all = useRef<HTMLInputElement>(null);

  const recount = useCallback(() => {
    const b = boxes();
    const n = new Set(b.filter((x) => x.checked).map((x) => x.dataset.bulkClaim)).size;
    const total = new Set(b.map((x) => x.dataset.bulkClaim)).size;
    setCount(n);
    setReadyCount(b.filter((x) => x.checked && x.dataset.canSubmit === "yes").length);
    setDraftCount(b.filter((x) => x.checked && x.dataset.canDelete === "yes").length);
    if (all.current) {
      all.current.checked = n > 0 && n === total;
      all.current.indeterminate = n > 0 && n < total;
    }
  }, []);

  useEffect(() => {
    const onChange = (e: Event) => {
      const el = e.target as HTMLInputElement;
      if (!el?.matches?.("input[data-bulk-claim]")) return;
      // keep the table and phone-list copies of the same claim in step
      document.querySelectorAll<HTMLInputElement>(`input[data-bulk-claim="${el.dataset.bulkClaim}"]`).forEach((x) => (x.checked = el.checked));
      recount();
    };
    document.addEventListener("change", onChange);
    window.addEventListener("resize", recount);
    recount();
    return () => {
      document.removeEventListener("change", onChange);
      window.removeEventListener("resize", recount);
    };
  }, [recount, selectable]);

  function toggleAll(on: boolean) {
    document.querySelectorAll<HTMLInputElement>("input[data-bulk-claim]").forEach((b) => (b.checked = on));
    recount();
  }

  const update = (id: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  async function run() {
    const seen = new Set<string>();
    const list: Row[] = [];
    for (const b of boxes()) {
      const id = b.dataset.bulkClaim!;
      if (!b.checked || b.dataset.canSubmit !== "yes" || seen.has(id)) continue;
      seen.add(id);
      list.push({ id: Number(id), name: b.dataset.bulkName ?? `Claim ${id}`, state: "waiting" });
    }
    if (!list.length) return;
    setRows(list);
    setPhase("sending");
    for (const r of list) {
      update(r.id, { state: "sending" });
      try {
        const res = await submitOneClaim(r.id);
        update(r.id, res.ok ? { state: "sent" } : { state: "failed", errors: res.errors.length ? res.errors : ["Could not be submitted."] });
      } catch {
        update(r.id, { state: "failed", errors: ["Something went wrong. Open the claim and submit it there."] });
      }
    }
    setPhase("done");
    toggleAll(false); // start the next selection fresh
    router.refresh();
  }

  async function removeDrafts() {
    const ids = [...new Set(boxes().filter((box) => box.checked && box.dataset.canDelete === "yes").map((box) => Number(box.dataset.bulkClaim)))];
    if (!ids.length || !window.confirm(`Delete ${ids.length} selected draft${ids.length === 1 ? "" : "s"}? Receipts will go back to the upload inbox.`)) return;
    setDeleting(true);
    try {
      const result = await deleteSelectedDrafts(ids);
      setMessage(result);
      if (result.ok) toggleAll(false);
      router.refresh();
    } catch {
      setMessage({ ok: false, message: "The drafts could not be deleted. Refresh the list and try again." });
    } finally {
      setDeleting(false);
    }
  }

  const sent = rows.filter((r) => r.state === "sent").length;
  const failed = rows.filter((r) => r.state === "failed").length;
  const finished = sent + failed;

  if (selectable === 0 && phase === "idle" && !message) return null;

  return (
    <>
      {message ? <div className="px-5 py-2" role="status"><Notice tone={message.ok ? "success" : "error"}>{message.message}</Notice></div> : null}
      <div hidden={selectable === 0} className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-2.5">
        <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700">
          <input ref={all} type="checkbox" onChange={(e) => toggleAll(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500" />
          {count ? `${count} selected` : `Select all (${selectable})`}
        </label>
        <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="danger-outline" icon={Trash2} disabled={!draftCount || deleting || phase === "sending"} onClick={removeDrafts}>
          Delete selected{draftCount ? ` (${draftCount})` : ""}
        </Button>
        <button
          type="button"
          disabled={!readyCount || deleting || phase === "sending"}
          onClick={run}
          className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-brand-600 px-3 text-[13px] font-medium text-white shadow-sm hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-4 w-4" aria-hidden="true" /> Submit selected{readyCount ? ` (${readyCount})` : ""}
        </button>
        </div>
      </div>

      {phase !== "idle" ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-labelledby="bulk-submit-title">
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
            <h2 id="bulk-submit-title" className="text-lg font-semibold text-slate-900">
              {phase === "sending" ? "Submitting your claims" : failed === 0 ? (sent === 1 ? "Claim submitted" : `${sent} claims submitted`) : sent ? `Submitted ${sent} of ${rows.length}` : "Nothing was submitted"}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {phase === "sending"
                ? `${finished} of ${rows.length} done. Each claim is checked before it goes to its approver.`
                : failed === 0
                  ? "Your approvers have been notified."
                  : "Open each claim that was not submitted, fix what is listed, then submit it."}
            </p>
            <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-brand-600 transition-all duration-500" style={{ width: `${rows.length ? Math.round((finished / rows.length) * 100) : 0}%` }} />
            </div>
            <ul className="mt-4 max-h-80 divide-y divide-slate-100 overflow-auto rounded-md border border-slate-200">
              {rows.map((r) => (
                <li key={r.id} className="flex items-start gap-3 px-3 py-2.5 text-sm">
                  <span className="mt-0.5 shrink-0">
                    {r.state === "sending" ? (
                      <LoaderCircle className="h-4 w-4 animate-spin text-brand-600" aria-label="Submitting" />
                    ) : r.state === "sent" ? (
                      <Check className="h-4 w-4 text-emerald-600" aria-label="Submitted" />
                    ) : r.state === "failed" ? (
                      <CircleAlert className="h-4 w-4 text-red-600" aria-label="Not submitted" />
                    ) : (
                      <span className="block h-4 w-4 rounded-full border-2 border-slate-300" aria-label="Waiting" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-slate-900">{r.name}</span>
                    {r.state === "failed" ? (
                      <>
                        <ul className="mt-0.5 space-y-0.5 text-xs text-red-700">
                          {r.errors?.map((e) => <li key={e}>{e}</li>)}
                        </ul>
                        {phase === "done" ? (
                          <button
                            type="button"
                            onClick={() => router.push(`/claims/${r.id}`)}
                            className="mt-1.5 inline-flex h-7 items-center rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 shadow-sm hover:bg-slate-50"
                          >
                            Open and fix
                          </button>
                        ) : null}
                      </>
                    ) : (
                      <span className="block text-xs text-slate-500">{r.state === "waiting" ? "Waiting" : r.state === "sending" ? "Checking and submitting…" : "Submitted"}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {phase === "done" ? (
              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setPhase("idle");
                    requestAnimationFrame(recount);
                  }}
                  className="inline-flex h-9 items-center rounded-lg bg-brand-600 px-4 text-sm font-medium text-white shadow-sm hover:bg-brand-700"
                >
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
