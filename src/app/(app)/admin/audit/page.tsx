import { desc, eq } from "drizzle-orm";
import { Eye, ScrollText } from "lucide-react";
import { getDb } from "@/db";
import { auditLog, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { fmtTimestamp } from "@/lib/timestamps";
import { entityLabel, humanize } from "@/lib/admin/settings-display";
import { Button, Card, EmptyState, LinkButton, PageHeader, Table, Td } from "@/components/ui";
import { SmallSelect } from "../_components/Compact";

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ entity?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const base = db.select({ a: auditLog, actor: users.name }).from(auditLog).leftJoin(users, eq(auditLog.actorId, users.id));
  const rows = await (sp.entity ? base.where(eq(auditLog.entity, sp.entity)) : base).orderBy(desc(auditLog.createdAt), desc(auditLog.id)).limit(200);
  const entities = (await db.selectDistinct({ e: auditLog.entity }).from(auditLog).orderBy(auditLog.entity)).map((r) => r.e);
  const json = (v: unknown) => (v == null ? "–" : JSON.stringify(v, null, 2));
  return (
    <>
      <PageHeader
        title="Audit log"
        subtitle="Who changed what, and when. The latest 200 changes; open a row's details to see the values before and after."
        actions={<LinkButton href="/admin/views" variant="secondary" icon={Eye}>Who viewed what</LinkButton>}
      />
      <Card
        flush
        title="Changes"
        description="Times are Malaysia time."
        actions={
          <form className="flex items-center gap-2">
            <label htmlFor="entity" className="text-sm text-slate-600">Show</label>
            <SmallSelect id="entity" name="entity" defaultValue={sp.entity ?? ""} className="w-48">
              <option value="">Everything</option>
              {entities.map((e) => <option key={e} value={e}>{entityLabel(e)}</option>)}
            </SmallSelect>
            <Button type="submit" variant="secondary" size="sm">Filter</Button>
            {sp.entity ? <LinkButton href="/admin/audit" variant="ghost" size="sm">Clear</LinkButton> : null}
          </form>
        }
      >
        {rows.length === 0 ? (
          <div className="p-5"><EmptyState icon={ScrollText} title="No changes recorded">{sp.entity ? "Nothing of this kind has been changed yet." : "Changes appear here as soon as anyone edits set-up, claims or billing."}</EmptyState></div>
        ) : (
          <Table head={[{ label: "When", className: "md:w-48" }, { label: "Who", className: "hidden md:table-cell md:w-48" }, "What changed", { label: "Details", className: "w-px" }]}>
            {rows.map(({ a, actor }) => (
              <tr key={a.id} className="align-top">
                <Td className="whitespace-nowrap text-slate-600">
                  <time dateTime={a.createdAt.toISOString()}>{fmtTimestamp(a.createdAt)}</time>
                  <div className="text-xs text-slate-500 md:hidden">{actor ?? "System"}</div>
                </Td>
                <Td className="hidden whitespace-nowrap text-slate-700 md:table-cell">{actor ?? <span className="text-slate-500">System</span>}</Td>
                <Td>
                  <span className="font-medium text-slate-900">{entityLabel(a.entity)}</span>
                  {a.entityId != null ? <span className="num text-slate-500"> #{a.entityId}</span> : null}
                  <span className="text-slate-400"> · </span>
                  <span className="text-slate-600">{humanize(a.action).toLowerCase()}</span>
                </Td>
                <Td>
                  {a.before == null && a.after == null ? (
                    <span className="text-xs text-slate-400">–</span>
                  ) : (
                    <details className="group">
                      <summary className="inline-flex cursor-pointer list-none items-center rounded-md px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50 [&::-webkit-details-marker]:hidden">
                        <span className="group-open:hidden">Show</span>
                        <span className="hidden group-open:inline">Hide</span>
                      </summary>
                      <div className="mt-2 grid w-[min(36rem,70vw)] gap-2 md:grid-cols-2">
                        <div>
                          <div className="mb-1 text-xs font-medium text-slate-500">Before</div>
                          <pre className="max-h-64 overflow-auto rounded-md bg-slate-50 p-2 text-[11px] leading-relaxed text-slate-700">{json(a.before)}</pre>
                        </div>
                        <div>
                          <div className="mb-1 text-xs font-medium text-slate-500">After</div>
                          <pre className="max-h-64 overflow-auto rounded-md bg-slate-50 p-2 text-[11px] leading-relaxed text-slate-700">{json(a.after)}</pre>
                        </div>
                      </div>
                    </details>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
