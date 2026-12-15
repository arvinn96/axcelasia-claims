import { BookOpen, Plus, Tags } from "lucide-react";
import { getDb } from "@/db";
import { categorySubtypes, expenseCategories, glAccounts } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { Badge, Card, CellText, CheckBadge, EmptyState, LinkButton, Notice, PageHeader, Table, Td } from "@/components/ui";
import { Flash } from "../_components/Flash";

const UNIT = { amount: "Amount", km: "Kilometres", days: "Days" } as const;

export default async function CategoriesPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const cats = await db.select().from(expenseCategories).orderBy(expenseCategories.sortOrder, expenseCategories.name);
  const gls = await db.select().from(glAccounts);
  const subs = await db.select({ categoryId: categorySubtypes.categoryId }).from(categorySubtypes);
  const subCount = (id: number) => subs.filter((s) => s.categoryId === id).length;
  const glById = new Map(gls.map((g) => [g.id, g]));
  const problem = (id: number | null) => (!id ? "missing" : !glById.get(id)?.active ? "inactive" : null);
  const broken = cats
    .filter((c) => c.active)
    .map((c) => {
      const issues: string[] = [];
      if (c.kind === "project") {
        const p = problem(c.glChargeableId);
        if (p) issues.push(`chargeable GL ${p}`);
      }
      const p2 = problem(c.glNonChargeableId);
      if (p2) issues.push(`non-chargeable GL ${p2}`);
      return { c, issues };
    })
    .filter((x) => x.issues.length);
  const glCell = (id: number | null, needed: boolean) => {
    if (!id) return needed ? <span className="text-red-700">Missing</span> : <span className="text-slate-400">–</span>;
    const g = glById.get(id);
    if (!g) return <span className="text-red-700">Missing</span>;
    return (
      <span className={g.active ? "text-slate-700" : "text-red-700"}>
        <span className="num font-medium">{g.code}</span> <span className={g.active ? "text-slate-500" : ""}>{g.name}</span>
        {!g.active ? " (inactive)" : ""}
      </span>
    );
  };
  const newButton = <LinkButton href="/admin/categories/new" icon={Plus}>New category</LinkButton>;
  return (
    <>
      <PageHeader
        title="Categories and GL"
        subtitle="What staff pick when they claim, and the general ledger accounts each category posts to."
        actions={
          <>
            <LinkButton href="/admin/categories/gl" variant="secondary" icon={BookOpen}>GL accounts</LinkButton>
            {newButton}
          </>
        }
      />
      <Flash error={sp.error} ok={sp.ok} />
      {broken.length ? (
        <Notice tone="error" title={`${broken.length} active ${broken.length === 1 ? "category has" : "categories have"} no usable GL account`}>
          Staff get an error when they claim under {broken.length === 1 ? "it" : "them"}:{" "}
          {broken.map(({ c, issues }, i) => (
            <span key={c.id}>
              <strong>{c.name}</strong> ({issues.join(", ")}){i < broken.length - 1 ? "; " : "."}
            </span>
          ))}{" "}
          Open the category to choose the accounts.
        </Notice>
      ) : null}
      {cats.length === 0 ? (
        <EmptyState icon={Tags} title="No categories yet" action={newButton}>
          Categories (for example Travel or Meals) are what staff pick when they claim an expense.
        </EmptyState>
      ) : (
        <Card flush title="Categories" description="Project expenses go to a job code and can be billed; staff benefits go to the line manager.">
          <Table
            head={[
              "Category",
              { label: "Chargeable GL", className: "hidden md:table-cell" },
              { label: "Non-chargeable GL", className: "hidden md:table-cell" },
              "GL check",
              { label: "Status", className: "hidden sm:table-cell" },
              { label: "", className: "w-px" },
            ]}
          >
            {cats.map((c) => {
              const missing = c.kind === "project" ? !!problem(c.glChargeableId) || !!problem(c.glNonChargeableId) : !!problem(c.glNonChargeableId);
              const n = subCount(c.id);
              return (
                <tr key={c.id} className="hover:bg-slate-50/60 [&>td]:align-middle">
                  <Td>
                    <CellText
                      href={`/admin/categories/${c.id}`}
                      primary={c.name}
                      secondary={[c.kind === "project" ? "Project expense" : "Staff benefit", UNIT[c.unit], n ? `${n} sub-${n === 1 ? "type" : "types"}` : null].filter(Boolean).join(" · ")}
                    />
                  </Td>
                  <Td className="hidden md:table-cell">{glCell(c.glChargeableId, c.kind === "project")}</Td>
                  <Td className="hidden md:table-cell">{glCell(c.glNonChargeableId, true)}</Td>
                  <Td>{missing ? <CheckBadge result="red" /> : <CheckBadge result="green" />}</Td>
                  <Td className="hidden sm:table-cell"><Badge color={c.active ? "green" : "gray"} dot>{c.active ? "Active" : "Inactive"}</Badge></Td>
                  <Td className="text-right">
                    <LinkButton href={`/admin/categories/${c.id}`} variant={missing && c.active ? "danger-outline" : "secondary"} size="sm">{missing && c.active ? "Fix GL" : "Open"}</LinkButton>
                  </Td>
                </tr>
              );
            })}
          </Table>
        </Card>
      )}
    </>
  );
}
