"use client";
/**
 * Inbox upload: saves the files, then reads them one by one with AI while a pop-up shows each
 * document's progress, and refreshes the list when everything is done.
 */
import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, CircleX, LoaderCircle, Upload } from "lucide-react";
import { FileDrop } from "@/components/FileDrop";
import { Button } from "@/components/ui";
import { readInboxDocument, uploadInboxFiles, type ReadResult } from "./actions";

type Row = { id: number; name: string; state: "waiting" | "reading" | ReadResult["state"]; summary?: string; error?: string };

export function InboxUpload({ aiReady }: { aiReady: boolean }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [dropKey, setDropKey] = useState(0);
  const [phase, setPhase] = useState<"idle" | "uploading" | "reading" | "done">("idle");
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [setupMissing, setSetupMissing] = useState(false);

  const update = (id: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (phase === "uploading" || phase === "reading") return;
    setError(null);
    setSetupMissing(false);
    setRows([]);
    setPhase("uploading");
    let res;
    try {
      res = await uploadInboxFiles(new FormData(e.currentTarget));
    } catch {
      setPhase("idle");
      setError("The upload failed. Please try again.");
      return;
    }
    if (res.error && !res.docs.length) {
      setPhase("idle");
      setError(res.error);
      return;
    }
    if (res.error) setError(res.error);
    setDropKey((k) => k + 1); // clear the chosen files
    const list: Row[] = res.docs.map((d) => ({ ...d, state: "waiting" }));
    setRows(list);
    if (!res.aiReady) {
      setSetupMissing(true);
      setRows(list.map((r) => ({ ...r, state: "not_set_up" })));
      setPhase("done");
      router.refresh();
      return;
    }
    setPhase("reading");
    for (const d of list) {
      update(d.id, { state: "reading" });
      try {
        const r = await readInboxDocument(d.id);
        update(d.id, { state: r.state, summary: r.summary, error: r.error });
        if (r.state === "not_set_up") setSetupMissing(true);
      } catch {
        update(d.id, { state: "failed", error: "The reading did not finish. Use Read again on the document." });
      }
    }
    setPhase("done");
    router.refresh();
  }

  const total = rows.length;
  const finished = rows.filter((r) => r.state === "read" || r.state === "failed" || r.state === "not_set_up").length;
  const open = phase !== "idle";
  const readCount = rows.filter((r) => r.state === "read").length;
  const failedCount = rows.filter((r) => r.state === "failed").length;
  const allFailed = phase === "done" && total > 0 && failedCount === total;
  const title =
    phase === "uploading"
      ? "Uploading…"
      : phase === "reading"
        ? "Reading your documents"
        : setupMissing
          ? "Uploaded"
          : allFailed
            ? `Couldn't read your document${total === 1 ? "" : "s"}`
            : failedCount
              ? `Read ${readCount} of ${total} documents`
              : total === 1 ? "Document read" : "All documents read";

  return (
    <>
      <form ref={form} onSubmit={onSubmit}>
        <FileDrop key={dropKey} name="files" required label="Choose or drop receipts, bills or statements" />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="submit" icon={Upload} disabled={phase === "uploading" || phase === "reading"}>
            {aiReady ? "Upload and read" : "Upload"}
          </Button>
          <span className="text-xs text-slate-500">{aiReady ? "Each document is read with AI; it takes a few seconds each." : "You fill in the details yourself after uploading."}</span>
        </div>
        {error && phase === "idle" ? <p className="mt-2 text-sm text-red-700" role="alert">{error}</p> : null}
      </form>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-labelledby="reading-title">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl ring-1 ring-slate-900/5">
            <h2 id="reading-title" className="text-base font-semibold text-slate-900">
              {title}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {phase === "uploading"
                ? "Saving your files."
                : phase === "reading"
                  ? `${finished} of ${total} done. Please keep this page open; each document takes a few seconds.`
                  : setupMissing
                    ? "AI reading is not set up yet, so nothing was read. Fill in the details yourself on each document, or ask an administrator to add the Gemini key on Admin → Integrations."
                    : allFailed
                      ? "Nothing could be read. The documents are in your inbox: type in the details yourself, or use Read again on each one."
                      : failedCount
                        ? `${failedCount} could not be read; type in their details yourself. Check the details on the others, then add them to a claim.`
                        : `${readCount} of ${total} read. Check the details on each document, then add it to a claim.`}
            </p>

            {total ? (
              <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div className={`h-full rounded-full transition-all duration-500 ${allFailed ? "bg-red-500" : "bg-brand-600"}`} style={{ width: `${Math.round((finished / total) * 100)}%` }} />
              </div>
            ) : (
              <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div className="h-full w-1/3 animate-pulse rounded-full bg-brand-600" />
              </div>
            )}

            <ul className="mt-4 max-h-72 divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200">
              {rows.map((r) => (
                <li key={r.id} className="flex items-start gap-3 px-3 py-2.5 text-sm">
                  <span className="mt-0.5 shrink-0">
                    {r.state === "reading" ? (
                      <LoaderCircle className="h-4 w-4 animate-spin text-brand-600" aria-label="Reading" />
                    ) : r.state === "read" ? (
                      <CircleCheck className="h-4 w-4 text-emerald-600" aria-label="Read" />
                    ) : r.state === "failed" ? (
                      <CircleX className="h-4 w-4 text-red-600" aria-label="Could not read" />
                    ) : (
                      <span className="block h-4 w-4 rounded-full border-2 border-slate-200" aria-label="Waiting" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-slate-900">{r.name}</span>
                    <span className={`block text-xs ${r.state === "failed" ? "text-red-700" : "text-slate-500"}`}>
                      {r.state === "waiting"
                        ? "Waiting"
                        : r.state === "reading"
                          ? "Reading…"
                          : r.state === "read"
                            ? r.summary
                            : r.state === "failed"
                              ? `Couldn't read: ${r.error}`
                              : "Uploaded, not read"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>

            {phase === "done" ? (
              <div className="mt-5 flex justify-end">
                <Button type="button" onClick={() => setPhase("idle")}>
                  {allFailed ? "Close" : "Review documents"}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
