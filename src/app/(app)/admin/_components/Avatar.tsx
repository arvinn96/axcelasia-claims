import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/components/ui";

/** Round initials badge for a person (tables, team lists). Colour picked from the name so it stays the same. */
const TONES = ["bg-brand-100 text-brand-800", "bg-emerald-100 text-emerald-800", "bg-amber-100 text-amber-800", "bg-violet-100 text-violet-800", "bg-sky-100 text-sky-800", "bg-slate-200 text-slate-700"];

export function initialsOf(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

export function Avatar({ name, size = "md", muted }: { name: string; size?: "sm" | "md"; muted?: boolean }) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span
      aria-hidden="true"
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold",
        size === "sm" ? "h-7 w-7 text-[11px]" : "h-8 w-8 text-xs",
        muted ? "bg-slate-100 text-slate-400" : TONES[h % TONES.length],
      )}
    >
      {initialsOf(name)}
    </span>
  );
}

/** Avatar + name + grey second line, for the first cell of a people table. */
export function PersonCell({ name, secondary, href, muted }: { name: string; secondary?: ReactNode; href?: string; muted?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar name={name} muted={muted} />
      <div className="min-w-0">
        {href ? (
          <Link href={href} className="block truncate font-medium text-slate-900 hover:text-brand-700 hover:underline">
            {name}
          </Link>
        ) : (
          <div className="truncate font-medium text-slate-900">{name}</div>
        )}
        {secondary ? <div className="truncate text-xs text-slate-500">{secondary}</div> : null}
      </div>
    </div>
  );
}
