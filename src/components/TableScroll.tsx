"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/** Make wide tables scrollable by keyboard and disclose hidden columns on phones. */
export function TableScroll({ children, className }: { children: ReactNode; className?: string }) {
  const viewport = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const [overflow, setOverflow] = useState(false);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setOverflow(element.scrollWidth > element.clientWidth + 1);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    measure();
    return () => observer.disconnect();
  }, []);

  return (
    <div className={className}>
      {overflow ? <p id={hintId} className="border-b border-slate-100 px-4 py-2 text-xs text-slate-600">Scroll horizontally to see more columns.</p> : null}
      <div
        ref={viewport}
        tabIndex={overflow ? 0 : undefined}
        role={overflow ? "region" : undefined}
        aria-label={overflow ? "Scrollable table" : undefined}
        aria-describedby={overflow ? hintId : undefined}
        className="min-w-0 overflow-x-auto overscroll-x-contain focus-visible:outline-offset-[-2px]"
      >
        {children}
      </div>
    </div>
  );
}
