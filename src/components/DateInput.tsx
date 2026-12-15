"use client";
/**
 * Date field shown as dd/mm/yyyy (Malaysian format) whatever the computer's region is,
 * with a calendar button. Submits the date as YYYY-MM-DD under `name`, like a native date input.
 */
import { useEffect, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";

const toDisplay = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");

/** Accepts d/m/yyyy, dd-mm-yyyy, dd.mm.yyyy, ddmmyyyy and yyyy-mm-dd. Returns ISO or null. */
export function parseDisplayDate(s: string): string | null {
  const t = s.trim();
  let d: number, m: number, y: number;
  let mt = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (mt) [y, m, d] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
  else if ((mt = t.match(/^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{2}|\d{4})$/))) [d, m, y] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
  else if ((mt = t.match(/^(\d{2})(\d{2})(\d{4})$/))) [d, m, y] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
  else return null;
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

export function DateInput({
  name,
  defaultValue = "",
  min,
  max,
  required,
  disabled,
  id,
  onChange,
  className,
}: {
  name: string;
  defaultValue?: string | null;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  id?: string;
  onChange?: (iso: string) => void;
  className?: string;
}) {
  const [iso, setIso] = useState(defaultValue ?? "");
  const [text, setText] = useState(toDisplay(defaultValue ?? ""));
  const visible = useRef<HTMLInputElement>(null);
  const native = useRef<HTMLInputElement>(null);

  // Validity message on the visible field, so the browser's own "please fill in" bubble points at it.
  useEffect(() => {
    const el = visible.current;
    if (!el) return;
    let msg = "";
    if (text && !iso) msg = "Enter the date as dd/mm/yyyy.";
    else if (iso && min && iso < min) msg = `The date must be on or after ${toDisplay(min)}.`;
    else if (iso && max && iso > max) msg = `The date must be on or before ${toDisplay(max)}.`;
    el.setCustomValidity(msg);
  }, [text, iso, min, max]);

  function commit(next: string) {
    setIso(next);
    onChange?.(next);
  }

  return (
    <div className={"relative " + (className ?? "")}>
      <input
        ref={visible}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="dd/mm/yyyy"
        value={text}
        required={required}
        disabled={disabled}
        onChange={(e) => {
          setText(e.target.value);
          const p = parseDisplayDate(e.target.value);
          commit(p ?? "");
        }}
        onBlur={() => {
          if (iso) setText(toDisplay(iso));
        }}
        className="block h-9 w-full rounded-lg border border-slate-300 bg-white pl-3 pr-10 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500"
      />
      <button
        type="button"
        disabled={disabled}
        aria-label="Open calendar"
        onClick={() => {
          const n = native.current;
          if (!n) return;
          try {
            n.showPicker();
          } catch {
            n.focus();
          }
        }}
        className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-lg text-slate-500 hover:text-brand-600 disabled:cursor-not-allowed"
      >
        <CalendarDays className="h-4 w-4" aria-hidden="true" />
      </button>
      {/* The native picker, invisible, used only for its calendar pop-up. */}
      <input
        ref={native}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={iso}
        min={min}
        max={max}
        onChange={(e) => {
          commit(e.target.value);
          setText(toDisplay(e.target.value));
        }}
        className="pointer-events-none absolute bottom-0 right-0 h-px w-px opacity-0"
      />
      <input type="hidden" name={name} value={iso} />
    </div>
  );
}
