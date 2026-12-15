"use client";
/**
 * Submit button for slow server work (AI reading, checks). While the form is being processed it is disabled
 * and a pop-up shows what is happening, so nobody clicks twice or thinks nothing happened.
 */
import type { ComponentProps, ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Check, Download, FileSpreadsheet, RefreshCw, Send, Sparkles, Upload } from "lucide-react";
import { Button } from "./ui";

/** Icons by name: a server page cannot pass an icon component to this client component. */
const ICONS = { check: Check, download: Download, spreadsheet: FileSpreadsheet, refresh: RefreshCw, send: Send, sparkles: Sparkles, upload: Upload };

export function WorkingButton({
  working,
  detail = "This takes a few seconds. Please keep this page open.",
  children,
  icon,
  ...p
}: Omit<ComponentProps<typeof Button>, "icon"> & { working: string; detail?: string; children: ReactNode; icon?: keyof typeof ICONS }) {
  const { pending } = useFormStatus();
  return (
    <>
      <Button type="submit" {...p} icon={icon && !pending ? ICONS[icon] : undefined} disabled={pending || p.disabled}>
        {pending ? working : children}
      </Button>
      {pending ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="alertdialog" aria-modal="true" aria-live="polite">
          <div className="flex w-full max-w-sm items-start gap-4 rounded-xl bg-white p-6 shadow-xl">
            <span className="mt-1 block h-6 w-6 shrink-0 animate-spin rounded-full border-[3px] border-brand-600 border-t-transparent" aria-hidden="true" />
            <div>
              <div className="font-semibold text-slate-900">{working}</div>
              <p className="mt-1 text-sm text-slate-600">{detail}</p>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
