"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import type { Basis } from "@/lib/finance/billing";
import { invoiceProposal } from "@/lib/finance/invoice-proposal";
import { rm } from "@/lib/money";

const ProposalContext = createContext(0);
export const useInvoiceProposal = () => useContext(ProposalContext);

export function InvoiceForm({
  basis,
  projectBalance,
  lines,
  action,
  children,
}: {
  basis: Basis;
  projectBalance: number;
  lines: { id: number; billable: number }[];
  action: (data: FormData) => Promise<void>;
  children: ReactNode;
}) {
  const [selected, setSelected] = useState(() => new Set(lines.map((line) => line.id)));
  const proposed = invoiceProposal(basis, projectBalance, lines.filter((line) => selected.has(line.id)));

  return (
    <ProposalContext.Provider value={proposed}>
      <form action={action} onChange={(event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || input.name !== "line") return;
        setSelected(new Set(new FormData(event.currentTarget).getAll("line").map(Number)));
      }}>
        {children}
      </form>
    </ProposalContext.Provider>
  );
}

export function ProposalAmount() {
  return <span aria-live="polite">{rm(useInvoiceProposal())}</span>;
}
