import type { ReactNode } from "react";
import { ButtonRow, LinkButton } from "@/components/ui";

/** Jump buttons at the top of a long page: Details · Team · Client sites. */
export function SectionNav({ items }: { items: Array<{ id: string; label: string }> }) {
  return (
    <nav aria-label="Sections on this page" className="mb-6">
      <ButtonRow>
        {items.map((i) => <LinkButton key={i.id} href={`#${i.id}`} variant="secondary" size="sm">{i.label}</LinkButton>)}
      </ButtonRow>
    </nav>
  );
}

/** A titled part of a long page, with an intro sentence under the heading. */
export function Section({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="mb-10 scroll-mt-4">
      <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
      {intro ? <p className="mb-3 mt-1 text-sm text-slate-600">{intro}</p> : <div className="mb-3" />}
      {children}
    </section>
  );
}
