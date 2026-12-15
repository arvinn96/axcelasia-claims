"use client";

import { useState } from "react";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Month grids from `from` to `to` (inclusive). Each ticked day becomes a hidden form value under `name`. */
export function DayPicker({ name, from, to }: { name: string; from: string; to: string }) {
  const [picked, setPicked] = useState<string[]>([]);
  const months: Array<{ y: number; m: number }> = [];
  if (from <= to) {
    let y = Number(from.slice(0, 4));
    let m = Number(from.slice(5, 7));
    const ey = Number(to.slice(0, 4));
    const em = Number(to.slice(5, 7));
    while (y < ey || (y === ey && m <= em)) {
      months.push({ y, m });
      m++;
      if (m > 12) { m = 1; y++; }
    }
  }
  const toggle = (d: string) => setPicked((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d].sort()));

  return (
    <div>
      {picked.map((d) => (<input key={d} type="hidden" name={name} value={d} />))}
      <div className="flex flex-wrap gap-x-8 gap-y-5">
        {months.map(({ y, m }) => {
          const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
          const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
          const cells: Array<number | null> = [...Array(first).fill(null), ...Array.from({ length: dim }, (_, i) => i + 1)];
          return (
            <div key={`${y}-${m}`} className="w-full max-w-[17.25rem] sm:max-w-[15.5rem]">
              <div className="mb-2 text-sm font-semibold text-slate-800">{MONTHS[m - 1]} {y}</div>
              <div className="grid grid-cols-7 gap-1 text-center text-xs">
                {["S", "M", "T", "W", "T", "F", "S"].map((w, i) => (<div key={i} className="pb-1 font-medium text-slate-400">{w}</div>))}
                {cells.map((d, i) => {
                  if (d === null) return <div key={i} />;
                  const date = `${y}-${pad(m)}-${pad(d)}`;
                  const ok = date >= from && date <= to;
                  const on = picked.includes(date);
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={!ok}
                      onClick={() => toggle(date)}
                      aria-pressed={on}
                      aria-label={`${d} ${MONTHS[m - 1]} ${y}`}
                      className={`num aspect-square w-full rounded-lg text-[13px] transition-colors ${on ? "bg-brand-600 font-semibold text-white shadow-sm" : ok ? "bg-slate-50 text-slate-700 ring-1 ring-inset ring-slate-200 hover:bg-brand-50 hover:ring-brand-300" : "cursor-not-allowed text-slate-400"}`}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex min-h-8 items-center gap-3 text-sm">
        <span className={picked.length ? "font-medium text-slate-900" : "text-slate-500"}>
          {picked.length ? `${picked.length} day${picked.length === 1 ? "" : "s"} selected` : "No days selected"}
        </span>
        {picked.length ? (
          <button type="button" className="rounded-lg px-2 py-1 text-[13px] font-medium text-brand-700 hover:bg-brand-50" onClick={() => setPicked([])}>
            Clear
          </button>
        ) : null}
      </div>
    </div>
  );
}
