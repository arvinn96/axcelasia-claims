import { Pencil } from "lucide-react";
import { getDb } from "@/db";
import { expenseCategories, glAccounts } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { getSetting } from "@/lib/settings";
import { parseId } from "@/lib/finance/common";
import { Badge, Button, Card, Field, Input, LinkButton, PageHeader, Table, Td } from "@/components/ui";
import { SmallInput } from "../../_components/Compact";
import { Flash } from "../../_components/Flash";
import { saveGl } from "../actions";

export default async function GlPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; edit?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const gls = await db.select().from(glAccounts).orderBy(glAccounts.code);
  const cats = await db.select({ name: expenseCategories.name, a: expenseCategories.glChargeableId, b: expenseCategories.glNonChargeableId }).from(expenseCategories);
  const payable = String(await getSetting(db, "payable_gl_code"));
  const usedBy = (id: number) => cats.filter((c) => c.a === id || c.b === id).map((c) => c.name);
  const editId = parseId(sp.edit ?? "") ?? 0;
  return (
    <>
      <PageHeader back={{ href: "/admin/categories", label: "Back to categories" }} title="GL accounts" subtitle="The ledger accounts categories post to. Inactive accounts cannot be chosen for categories." />
      <Flash error={sp.error} ok={sp.ok} />
      <Card
        flush
        title="Accounts"
        description={`${gls.length} accounts. Use Edit to rename one or switch it off.`}
        footer={
          <form action={saveGl} className="grid w-full gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_auto] sm:items-end">
            <input type="hidden" name="active" value="on" />
            <Field label="New account code"><Input name="code" required maxLength={32} placeholder="e.g. 6120" /></Field>
            <Field label="Name"><Input name="name" required placeholder="e.g. Travel – chargeable" /></Field>
            <Button type="submit" variant="secondary">Add account</Button>
          </form>
        }
      >
        <Table head={["Code", "Name", { label: "Used by", className: "hidden md:table-cell" }, "Status", { label: "", className: "w-px" }]}>
          {gls.map((g) => {
            const used = usedBy(g.id);
            if (g.id === editId) {
              return (
                <tr key={g.id} className="bg-brand-50/40">
                  <td colSpan={5} className="px-5 py-3">
                    <form action={saveGl} className="grid gap-3 sm:grid-cols-[8rem_minmax(0,1fr)_auto_auto_auto] sm:items-center">
                      <input type="hidden" name="id" value={g.id} />
                      <SmallInput name="code" required maxLength={32} defaultValue={g.code} aria-label="Account code" className="num font-medium" />
                      <SmallInput name="name" required defaultValue={g.name} aria-label="Account name" />
                      <label className="flex items-center gap-2 text-sm text-slate-700">
                        <input type="checkbox" name="active" defaultChecked={g.active} className="h-4 w-4 rounded border-slate-300" /> Active
                      </label>
                      <Button type="submit" size="sm">Save</Button>
                      <LinkButton href="/admin/categories/gl" variant="ghost" size="sm">Cancel</LinkButton>
                    </form>
                  </td>
                </tr>
              );
            }
            return (
              <tr key={g.id} className={g.active ? "[&>td]:align-middle" : "text-slate-400 [&>td]:align-middle"}>
                <Td className="num whitespace-nowrap font-medium">{g.code}</Td>
                <Td className={g.active ? "text-slate-800" : ""}>{g.name}</Td>
                <Td className="hidden text-xs text-slate-500 md:table-cell">
                  {g.code === payable ? <Badge color="blue">Staff claims payable</Badge> : used.length ? (used.length > 2 ? `${used.slice(0, 2).join(", ")} +${used.length - 2}` : used.join(", ")) : <span className="text-slate-400">Not used</span>}
                </Td>
                <Td><Badge color={g.active ? "green" : "gray"} dot>{g.active ? "Active" : "Inactive"}</Badge></Td>
                <Td className="text-right">
                  <LinkButton href={`/admin/categories/gl?edit=${g.id}`} variant="ghost" size="sm" icon={Pencil}>Edit</LinkButton>
                </Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}
