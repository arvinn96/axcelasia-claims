"use client";
/**
 * Upload area used everywhere a file is attached: drag files in or click to browse.
 * Works inside a normal <form>: the files are submitted under `name` like a plain file input.
 */
import { useRef, useState, type DragEvent } from "react";

const DEFAULT_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic";

function size(n: number) {
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

export function FileDrop({
  name,
  multiple = true,
  accept = DEFAULT_ACCEPT,
  hint = "PDF, JPG, PNG, WEBP or HEIC, up to 15 MB each",
  label = multiple ? "Choose files or drop them here" : "Choose a file or drop it here",
  required,
  compact,
}: {
  name: string;
  multiple?: boolean;
  accept?: string;
  hint?: string;
  label?: string;
  required?: boolean;
  compact?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [over, setOver] = useState(false);

  function setInputFiles(list: File[]) {
    const dt = new DataTransfer();
    list.forEach((f) => dt.items.add(f));
    if (input.current) input.current.files = dt.files;
    setFiles(list);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setOver(false);
    const dropped = Array.from(e.dataTransfer.files);
    if (!dropped.length) return;
    setInputFiles(multiple ? [...files, ...dropped] : dropped.slice(0, 1));
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`flex w-full cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed text-center transition-colors ${
          compact ? "px-4 py-4" : "px-6 py-8"
        } ${over ? "border-brand-600 bg-brand-50" : "border-slate-300 bg-slate-50 hover:border-brand-600 hover:bg-brand-50"}`}
      >
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="text-brand-600" aria-hidden="true">
          <path d="M12 16V4m0 0-4 4m4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" strokeLinecap="round" />
        </svg>
        <span className="mt-2 text-sm font-medium text-slate-800">{label}</span>
        <span className="mt-1 text-xs text-slate-500">{hint}</span>
      </button>
      <input
        ref={input}
        type="file"
        name={name}
        multiple={multiple}
        accept={accept}
        required={required && files.length === 0}
        tabIndex={-1}
        aria-label={multiple ? "Files to upload" : "File to upload"}
        className="sr-only"
        onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
      />
      {files.length ? (
        <ul className="mt-2 divide-y divide-slate-100 rounded-md border border-slate-200 bg-white text-sm">
          {files.map((f, i) => (
            <li key={i} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="truncate text-slate-800">{f.name}</span>
              <span className="flex shrink-0 items-center gap-3 text-xs text-slate-500">
                {size(f.size)}
                <button
                  type="button"
                  className="rounded-md px-1.5 py-1 font-medium text-red-700 hover:bg-red-50"
                  aria-label={`Remove ${f.name}`}
                  onClick={() => setInputFiles(files.filter((_, j) => j !== i))}
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
