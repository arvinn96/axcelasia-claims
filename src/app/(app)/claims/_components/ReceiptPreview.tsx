"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Download, X } from "lucide-react";
import { LinkButton, cx } from "@/components/ui";

const images = new Set(["image/jpeg", "image/png", "image/webp"]);

export function ReceiptPreview({ id, fileName, mime, children, className, label }: {
  id: number;
  fileName: string;
  mime: string | null;
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const source = `/api/files/${id}`;
  const isPdf = mime === "application/pdf";
  const isImage = mime !== null && images.has(mime);

  useEffect(() => {
    if (!open || !isPdf) return;
    const controller = new AbortController();
    let url: string | undefined;

    async function loadPdf() {
      try {
        const response = await fetch(source, { signal: controller.signal, cache: "no-store", redirect: "error" });
        if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "application/pdf") throw new Error("PDF unavailable");
        const pdf = await response.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(pdf);
        setPdfUrl(url);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }

    void loadPdf();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [open, isPdf, source]);

  function show() {
    setFailed(false);
    setPdfUrl(null);
    dialog.current?.showModal();
    setOpen(true);
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-label={label ?? `Preview ${fileName}`}
        title={`Preview ${fileName}`}
        className={cx("cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", className)}
        onClick={show}
      >
        {children}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="fixed inset-0 m-auto max-h-[90dvh] w-[min(92vw,56rem)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-0 shadow-xl backdrop:bg-slate-900/55"
        onClose={() => {
          setOpen(false);
          trigger.current?.focus({ preventScroll: true });
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <div>
          <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
            <h2 id={titleId} className="min-w-0 text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">{fileName}</h2>
            <button type="button" autoFocus aria-label="Close preview" onClick={() => dialog.current?.close()} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-brand-500">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </header>
          <div className="grid min-h-32 place-items-center bg-slate-100 px-3 py-4 sm:p-5">
            {open && !failed && isImage ? (
              // The receipt is served by the app’s authenticated attachment endpoint.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={source} alt={fileName} onError={() => setFailed(true)} className="max-h-[65dvh] max-w-full rounded object-contain" />
            ) : null}
            {open && !failed && isPdf ? (
              pdfUrl ? (
                <object data={pdfUrl} type="application/pdf" aria-label={`PDF preview of ${fileName}`} className="h-[65dvh] w-full rounded border border-slate-200 bg-white">
                  <p className="p-4 text-sm text-slate-600">This browser cannot show the PDF here. Download it to view.</p>
                </object>
              ) : <p role="status" className="text-sm text-slate-600">Loading preview…</p>
            ) : null}
            {open && (failed || (!isImage && !isPdf)) ? (
              <p role="status" className="text-sm text-slate-600">{failed ? "Preview unavailable. Use Download to try opening the file." : "Download this file to view it."}</p>
            ) : null}
          </div>
          <footer className="flex justify-end border-t border-slate-200 px-4 py-3 sm:px-5">
            <LinkButton href={source} download={fileName} prefetch={false} icon={Download} size="sm" variant="secondary">Download file</LinkButton>
          </footer>
        </div>
      </dialog>
    </>
  );
}
