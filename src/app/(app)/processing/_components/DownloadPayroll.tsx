"use client";

import { useRef, useState } from "react";
import { Download } from "lucide-react";
import { Button, Field, Input, Notice } from "@/components/ui";
import { DateInput } from "@/components/DateInput";
import { confirmPayrollRun } from "../payroll-actions";

export function DownloadPayroll({ id, filename, today, paid, previouslyDownloaded }: {
  id: number; filename: string; today: string; paid: boolean; previouslyDownloaded: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [downloaded, setDownloaded] = useState(previouslyDownloaded);
  async function download() {
    setError("");
    setBusy(true);
    try {
      const response = await fetch(`/processing/${id}/download`, { method: "POST" });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("text/csv")) {
        setError("The payment list could not be downloaded. Refresh and try again.");
        return;
      }
      const file = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = file;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(file), 1000);
      setDownloaded(true);
      if (!paid) dialog.current?.showModal();
    } catch {
      setError("The payment list could not be downloaded. Refresh and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" icon={Download} disabled={busy} onClick={download}>{busy ? "Preparing CSV" : "Download payment list"}</Button>
        {downloaded && !paid ? <Button type="button" variant="secondary" onClick={() => dialog.current?.showModal()}>Record payment</Button> : null}
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {!paid ? (
        <dialog ref={dialog} aria-labelledby="payroll-confirm-title"
          className="fixed inset-0 m-auto max-h-[90dvh] w-[min(28rem,calc(100%-2rem))] overflow-y-auto rounded-xl border border-slate-200 p-6 shadow-xl backdrop:bg-slate-900/50">
          <h2 id="payroll-confirm-title" className="text-lg font-semibold">Has this run been paid?</h2>
          <p className="mt-2 text-sm text-slate-600">Confirm once the reimbursements have been paid. All claims in this run will move to Paid.</p>
          <form action={confirmPayrollRun} className="mt-4 space-y-4">
            <input type="hidden" name="runId" value={id} />
            <Field label="Payment date" required><DateInput name="paymentDate" required max={today} /></Field>
            <Field label="Payment reference" hint="Optional. The run number is used if left blank."><Input name="paymentRef" maxLength={100} /></Field>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => dialog.current?.close()}>Not yet</Button>
              <Button type="submit">Yes, mark as paid</Button>
            </div>
          </form>
        </dialog>
      ) : null}
    </div>
  );
}
