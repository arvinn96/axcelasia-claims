"use client";
/**
 * The main way to add expenses: drop any number of receipts, invoices and statements.
 * Each file is uploaded, read by AI and turned into expense lines one at a time, with a progress pop-up.
 * Files the AI cannot add by itself wait on the claim under "Needs your details".
 */
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, CircleAlert, LoaderCircle, Sparkles, Upload } from "lucide-react";
import { FileDrop } from "@/components/FileDrop";
import { finishClaimUpload, processClaimFile, uploadClaimFile } from "./upload-actions";

type Row = { key: string; name: string; state: "waiting" | "uploading" | "reading" | "added" | "needs" | "failed"; note?: string };

export function ClaimUpload({ claimId, aiReady }: { claimId: number; aiReady: boolean }) {
  const router = useRouter();
  const [dropKey, setDropKey] = useState(0);
  const [phase, setPhase] = useState<"idle" | "working" | "done">("idle");
  const [rows, setRows] = useState<Row[]>([]);
  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (phase === "working") return;
    const input = e.currentTarget.querySelector<HTMLInputElement>('input[type="file"]');
    const files = Array.from(input?.files ?? []);
    if (!files.length) return;
    const list: Row[] = files.map((f, i) => ({ key: `${i}-${f.name}`, name: f.name, state: "waiting" }));
    setRows(list);
    setPhase("working");
    setDropKey((k) => k + 1);

    for (let i = 0; i < files.length; i++) {
      const r = list[i];
      update(r.key, { state: "uploading" });
      const fd = new FormData();
      fd.set("claimId", String(claimId));
      fd.set("file", files[i]);
      try {
        const up = await uploadClaimFile(fd);
        if (!up.ok || !up.id) {
          update(r.key, { state: "failed", note: up.error ?? "Upload failed." });
          continue;
        }
        if (!up.aiReady) {
          update(r.key, { state: "needs", note: "Saved. AI reading is not set up, so fill in its details." });
          continue;
        }
        update(r.key, { state: "reading" });
        const res = await processClaimFile(up.id);
        update(r.key, res.state === "added" ? { state: "added", note: res.summary } : { state: "needs", note: res.reason });
      } catch {
        update(r.key, { state: "failed", note: "Something went wrong with this file. Try it again." });
      }
    }
    try {
      await finishClaimUpload(claimId);
    } catch {
      /* the lines are saved; the checks run again on submit */
    }
    setPhase("done");
    router.refresh();
  }

  const added = rows.filter((r) => r.state === "added").length;
  const needs = rows.filter((r) => r.state === "needs").length;
  const failed = rows.filter((r) => r.state === "failed").length;
  const finished = added + needs + failed;

  return (
    <>
      <form onSubmit={onSubmit} className="space-y-3">
        <FileDrop
          key={dropKey}
          name="files"
          required
          label="Choose or drop receipts, invoices or statements"
        />
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={phase === "working"}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-brand-600 px-5 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {aiReady ? <Sparkles className="h-4 w-4" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
            {aiReady ? "Upload and let AI add them" : "Upload"}
          </button>
          <span className="text-xs text-slate-500">
            {aiReady
              ? "Each document becomes an expense line: category, date and amount are filled in for you. Statements become one line per toll or parking charge."
              : "AI reading is not set up, so you will fill in the details of each document after uploading."}
          </span>
        </div>
      </form>

      {phase !== "idle" ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-labelledby="claim-upload-title">
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
            <h2 id="claim-upload-title" className="text-lg font-semibold text-slate-900">
              {phase === "working" ? (aiReady ? "Reading and adding your documents" : "Uploading your documents") : added && !needs && !failed ? "All documents added" : "Upload finished"}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {phase === "working"
                ? `${finished} of ${rows.length} done. Please keep this page open.`
                : [added ? `${added} added as expenses` : null, needs ? `${needs} need${needs === 1 ? "s" : ""} your details` : null, failed ? `${failed} could not be uploaded` : null].filter(Boolean).join(" · ") +
                  (added ? ". Check the lines, then submit." : ".")}
            </p>
            <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-brand-600 transition-all duration-500" style={{ width: `${rows.length ? Math.round((finished / rows.length) * 100) : 0}%` }} />
            </div>
            <ul className="mt-4 max-h-80 divide-y divide-slate-100 overflow-auto rounded-md border border-slate-200">
              {rows.map((r) => (
                <li key={r.key} className="flex items-start gap-3 px-3 py-2.5 text-sm">
                  <span className="mt-0.5 shrink-0">
                    {r.state === "uploading" || r.state === "reading" ? (
                      <LoaderCircle className="h-4 w-4 animate-spin text-brand-600" aria-label="Working" />
                    ) : r.state === "added" ? (
                      <Check className="h-4 w-4 text-emerald-600" aria-label="Added" />
                    ) : r.state === "needs" ? (
                      <CircleAlert className="h-4 w-4 text-amber-600" aria-label="Needs your details" />
                    ) : r.state === "failed" ? (
                      <CircleAlert className="h-4 w-4 text-red-600" aria-label="Failed" />
                    ) : (
                      <span className="block h-4 w-4 rounded-full border-2 border-slate-300" aria-label="Waiting" />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-slate-900">{r.name}</span>
                    <span className={"block text-xs " + (r.state === "failed" ? "text-red-700" : r.state === "needs" ? "text-amber-800" : "text-slate-500")}>
                      {r.state === "waiting" ? "Waiting" : r.state === "uploading" ? "Uploading…" : r.state === "reading" ? "Reading with AI…" : r.note}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            {phase === "done" ? (
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPhase("idle");
                    if (needs) requestAnimationFrame(() => document.getElementById("needs-details")?.scrollIntoView({ behavior: "smooth", block: "start" }));
                  }}
                  className="inline-flex h-9 items-center rounded-lg bg-brand-600 px-4 text-sm font-medium text-white shadow-sm hover:bg-brand-700"
                >
                  {needs ? "Fill in the missing details" : "Review the claim"}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
