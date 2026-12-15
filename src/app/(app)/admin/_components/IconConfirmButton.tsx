"use client";
import type { ComponentProps, ReactNode } from "react";
import { cx } from "@/components/ui";

/**
 * Small icon-only submit button for a destructive row action (remove, delete). Asks "Are you sure?" first.
 * Grey until hovered, then red, so a row is not full of red buttons. Pass the icon element as children
 * (e.g. <Trash2 className="h-4 w-4" />) and always a `label` (used as aria-label and tooltip).
 */
export function IconConfirmButton({ label, message, className, children, ...p }: ComponentProps<"button"> & { label: string; message: string; children: ReactNode }) {
  return (
    <button
      {...p}
      type="submit"
      aria-label={label}
      title={label}
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
      className={cx(
        "inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 [&_svg]:h-4 [&_svg]:w-4",
        className,
      )}
    >
      {children}
    </button>
  );
}
