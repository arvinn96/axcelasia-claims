/** Server-rendered pieces of a claim line on the review screens: check results and receipts. */
import { FileText, Paperclip } from "lucide-react";
import { CheckBadge, cx } from "@/components/ui";
import { isImage } from "@/lib/finance/display";

type Check = { id: number; result: "green" | "amber" | "red"; message: string; clauseRef?: string | null };
const ORDER = { red: 0, amber: 1, green: 2 } as const;

/** Problems first, then things to check; passed checks collapse to "2 checks passed". */
export function CheckList({ checks, className }: { checks: Check[]; className?: string }) {
  if (!checks.length) return null;
  const sorted = [...checks].sort((a, b) => ORDER[a.result] - ORDER[b.result]);
  const open = sorted.filter((c) => c.result !== "green");
  const passed = sorted.filter((c) => c.result === "green");
  return (
    <div className={cx("space-y-1.5", className)}>
      {open.map((c) => (
        <div key={c.id} className="flex items-start gap-2 text-sm">
          <CheckBadge result={c.result} />
          <span className={c.result === "red" ? "text-red-900" : "text-slate-700"}>
            {c.message}
            {c.clauseRef ? <span className="ml-1 text-slate-500">({c.clauseRef})</span> : null}
          </span>
        </div>
      ))}
      {passed.length ? (
        open.length || passed.length > 1 ? (
          <details className="group text-sm">
            <summary className="inline-flex cursor-pointer items-center gap-2 rounded-md text-slate-500 hover:text-slate-800">
              <CheckBadge result="green" />
              <span>
                {passed.length} check{passed.length === 1 ? "" : "s"} passed
              </span>
              <span className="text-slate-400 transition-transform group-open:rotate-90" aria-hidden="true">
                ›
              </span>
            </summary>
            <ul className="mt-1.5 space-y-1 border-l-2 border-emerald-100 pl-3 text-slate-600">
              {passed.map((c) => (
                <li key={c.id}>{c.message}</li>
              ))}
            </ul>
          </details>
        ) : (
          <div className="flex items-start gap-2 text-sm">
            <CheckBadge result="green" />
            <span className="text-slate-600">{passed[0].message}</span>
          </div>
        )
      ) : null}
    </div>
  );
}

type File = { id: number; fileName: string; mime: string | null };

/** Receipt thumbnails (images) or file chips (PDF and others); each opens the file in a new tab. */
export function Receipts({ files, emptyText = "No receipt attached" }: { files: File[]; emptyText?: string }) {
  if (!files.length)
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
        <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
        {emptyText}
      </span>
    );
  return (
    <ul className="flex flex-wrap gap-2">
      {files.map((f) => (
        <li key={f.id}>
          <a
            href={`/api/files/${f.id}`}
            target="_blank"
            rel="noopener"
            title={`Open ${f.fileName}`}
            className="group relative flex h-12 max-w-[14rem] items-center gap-2 rounded-lg border border-slate-200 bg-white p-1 pr-3 text-xs text-slate-700 shadow-sm hover:border-brand-300 hover:text-brand-700"
          >
            {isImage(f.mime) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/files/${f.id}`} alt="" loading="lazy" className="h-10 w-10 shrink-0 rounded-md bg-slate-100 object-cover" />
            ) : (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500 group-hover:text-brand-600">
                <FileText className="h-5 w-5" aria-hidden="true" />
              </span>
            )}
            <span className="min-w-0 truncate">
              <span className="sr-only">Open receipt </span>
              {f.fileName}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
