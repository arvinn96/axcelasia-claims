import { desc } from "drizzle-orm";
import { Receipt } from "lucide-react";
import { getDb } from "@/db";
import { billingRateCards, clients, expenseCategories, jobCodes } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { fmtDate, today } from "@/lib/dates";
import { num } from "@/lib/money";
import { DateInput } from "@/components/DateInput";
import { Badge, Button, Card, CellText, EmptyState, Field, Input, LinkButton, PageHeader, Select, Table, Td } from "@/components/ui";
import { Flash } from "../_components/Flash";
import { ScopeFields } from "./_components/ScopeFields";
import { addRate } from "./actions";

const LEVEL_ORDER = { job: 0, client: 1, firm: 2 } as const;

export default async function RatesPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const cards = await db.select().from(billingRateCards).orderBy(desc(billingRateCards.effectiveFrom), desc(billingRateCards.id));
  const cats = await db.select().from(expenseCategories).orderBy(expenseCategories.sortOrder, expenseCategories.name);
  const cl = await db.select().from(clients).orderBy(clients.name);
  const jobs = await db.select().from(jobCodes).orderBy(jobCodes.code);
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const catUnit = new Map(cats.map((c) => [c.id, c.unit]));
  const clName = new Map(cl.map((c) => [c.id, c.name]));
  const jobName = new Map(jobs.map((j) => [j.id, `${j.code}: ${j.name}`]));
  const t = today();
  // For each level + scope + category, the card in force today is the latest one that has started.
  const inForce = new Set<number>();
  const seen = new Set<string>();
  for (const r of cards) {
    if (r.effectiveFrom > t) continue;
    const k = `${r.level}:${r.scopeId ?? 0}:${r.categoryId}`;
    if (!seen.has(k)) {
      seen.add(k);
      inForce.add(r.id);
    }
  }
  const sorted = [...cards].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || (catName.get(a.categoryId) ?? "").localeCompare(catName.get(b.categoryId) ?? "") || b.effectiveFrom.localeCompare(a.effectiveFrom));

  return (
    <>
      <PageHeader
        title="Client billing rates"
        subtitle="What the client is charged. The most specific rate in force wins: job code, then client, then firm. Without a rate, claims are billed at actual cost."
        actions={<LinkButton href="/admin/policy" variant="secondary">Staff rates (policy)</LinkButton>}
      />
      <Flash error={sp.error} ok={sp.ok} />
      <Card flush title="Rate cards" description="Staff reimbursement rates are separate and live in the staff policy, so the two can differ (e.g. staff RM 0.80/km, client RM 0.90/km).">
        {cards.length === 0 ? (
          <div className="p-5">
            <EmptyState icon={Receipt} title="No rate cards yet">Without a rate card, claims are billed at actual cost. Add one below.</EmptyState>
          </div>
        ) : (
          <Table head={["Applies to", "Category", { label: "Rate", align: "right" }, { label: "Markup", align: "right" }, "Effective from", "Status"]}>
            {sorted.map((r) => {
              const u = catUnit.get(r.categoryId);
              const status = r.effectiveFrom > t ? "later" : inForce.has(r.id) ? "now" : "old";
              return (
                <tr key={r.id} className={status === "old" ? "text-slate-500" : undefined}>
                  <Td>
                    <CellText
                      primary={r.level === "firm" ? "Every client" : r.level === "client" ? (clName.get(r.scopeId ?? 0) ?? "Unknown client") : (jobName.get(r.scopeId ?? 0) ?? "Unknown job code")}
                      secondary={r.level === "firm" ? "Firm rate" : r.level === "client" ? "Client rate" : "Job code rate"}
                    />
                  </Td>
                  <Td>{catName.get(r.categoryId)}</Td>
                  <Td num>{r.rate == null ? <span className="text-slate-500">Actual cost</span> : `RM ${num(r.rate, 2)}${u === "km" ? " / km" : u === "days" ? " / day" : ""}`}</Td>
                  <Td num>{Number(r.markupPercent) ? `${num(r.markupPercent, 2)}%` : <span className="text-slate-400">–</span>}</Td>
                  <Td className="whitespace-nowrap">{fmtDate(r.effectiveFrom)}</Td>
                  <Td>
                    {status === "now" ? <Badge color="green" dot>In force</Badge> : status === "later" ? <Badge color="blue" dot>Starts later</Badge> : <Badge color="gray" dot>Replaced</Badge>}
                  </Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      <form action={addRate}>
        <Card id="add-rate" title="Add a rate card" description="A new card for the same client and category replaces the old one from its effective date." footer={<Button type="submit">Add rate card</Button>}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <ScopeFields clients={cl.map((c) => ({ id: c.id, name: c.name }))} jobs={jobs.map((j) => ({ id: j.id, label: `${j.code}: ${j.name}` }))} />
            <Field label="Category" required>
              <Select name="categoryId" required defaultValue="">
                <option value="" disabled>Choose a category</option>
                {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label="Rate per unit (RM)" hint="Blank = bill at actual cost.">
              <Input name="rate" type="number" step="0.0001" min={0} placeholder="e.g. 0.90" />
            </Field>
            <Field label="Markup (%)">
              <Input name="markupPercent" type="number" step="0.01" min={0} defaultValue="0.00" />
            </Field>
            <Field label="Effective from" required>
              <DateInput name="effectiveFrom" required defaultValue={t} />
            </Field>
          </div>
        </Card>
      </form>
    </>
  );
}
