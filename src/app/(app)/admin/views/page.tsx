import { and, desc, eq, inArray, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { attachments, claims, jobCodes, users, viewLog } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { fmtTimestamp } from "@/lib/timestamps";
import { Eye } from "lucide-react";
import { Button, Card, CellText, EmptyState, LinkButton, PageHeader, Table, Td } from "@/components/ui";
import { SmallSelect } from "../_components/Compact";

const WHAT: Record<string, string> = {
  claim: "Claim",
  approval: "Claim (approval review)",
  attachment: "Receipt / document",
  project_summary: "Project summary",
  pack: "PDF pack",
};

/** Who opened which claim, receipt, project summary or PDF pack (latest 300). Sensitive projects need this trail. */
export default async function ViewLogPage({ searchParams }: { searchParams: Promise<{ what?: string; who?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();

  const where: SQL[] = [];
  if (sp.what && WHAT[sp.what]) where.push(eq(viewLog.entity, sp.what));
  const who = Number(sp.who);
  if (Number.isInteger(who) && who > 0) where.push(eq(viewLog.userId, who));
  const rows = await db
    .select({ v: viewLog, name: users.name })
    .from(viewLog)
    .leftJoin(users, eq(users.id, viewLog.userId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(viewLog.createdAt), desc(viewLog.id))
    .limit(300);

  // Turn ids into names people recognise.
  const ids = (kinds: string[]) => [...new Set(rows.filter((r) => kinds.includes(r.v.entity) && r.v.entityId).map((r) => r.v.entityId!))];
  const attIds = ids(["attachment"]);
  const atts = attIds.length
    ? await db.select({ id: attachments.id, fileName: attachments.fileName, claimId: attachments.claimId }).from(attachments).where(inArray(attachments.id, attIds))
    : [];
  const claimIds = [...new Set([...ids(["claim", "approval"]), ...atts.map((a) => a.claimId).filter((x): x is number => !!x)])];
  const claimRows = claimIds.length ? await db.select({ id: claims.id, no: claims.claimNo, jobCodeId: claims.jobCodeId }).from(claims).where(inArray(claims.id, claimIds)) : [];
  const jobIds = [...new Set([...ids(["pack", "project_summary"]), ...claimRows.map((c) => c.jobCodeId).filter((x): x is number => !!x)])];
  const jobs = jobIds.length ? await db.select({ id: jobCodes.id, code: jobCodes.code }).from(jobCodes).where(inArray(jobCodes.id, jobIds)) : [];
  const claimNo = new Map(claimRows.map((c) => [c.id, c]));
  const jobCode = new Map(jobs.map((j) => [j.id, j.code]));
  const attMap = new Map(atts.map((a) => [a.id, a]));

  const describe = (entity: string, id: number | null): { text: string; job: string } => {
    if (!id) return { text: "–", job: "–" };
    if (entity === "claim" || entity === "approval") {
      const c = claimNo.get(id);
      return { text: c?.no ?? `Claim #${id}`, job: c?.jobCodeId ? jobCode.get(c.jobCodeId) ?? "–" : "Staff benefit" };
    }
    if (entity === "attachment") {
      const a = attMap.get(id);
      const c = a?.claimId ? claimNo.get(a.claimId) : undefined;
      return { text: a ? `${a.fileName}${c ? ` (${c.no})` : ""}` : `File #${id}`, job: c?.jobCodeId ? jobCode.get(c.jobCodeId) ?? "–" : "–" };
    }
    return { text: jobCode.get(id) ?? `Job #${id}`, job: jobCode.get(id) ?? "–" };
  };

  const people = await db.select({ id: users.id, name: users.name }).from(users).orderBy(users.name);

  return (
    <>
      <PageHeader
        title="Who viewed what"
        subtitle="Every time someone opens a claim, a receipt, a project summary or a PDF pack, it is recorded. Showing the latest 300."
        back={{ href: "/admin/audit", label: "Back to audit log" }}
      />
      <Card
        flush
        title="Views"
        description="Times are Malaysia time."
        actions={
          <form className="flex flex-wrap items-center gap-2">
            <SmallSelect name="what" defaultValue={sp.what ?? ""} aria-label="What was opened" className="w-48">
              <option value="">Everything</option>
              {Object.entries(WHAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </SmallSelect>
            <SmallSelect name="who" defaultValue={sp.who ?? ""} aria-label="Who opened it" className="w-44">
              <option value="">Everyone</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </SmallSelect>
            <Button type="submit" variant="secondary" size="sm">Filter</Button>
            {sp.what || sp.who ? <LinkButton href="/admin/views" variant="ghost" size="sm">Clear</LinkButton> : null}
          </form>
        }
      >
        {rows.length === 0 ? (
          <div className="p-5">
            <EmptyState icon={Eye} title={sp.what || sp.who ? "Nothing matches" : "Nothing has been viewed yet"}>
              {sp.what || sp.who ? "Try everything or everyone." : "Views are recorded when someone opens a claim, receipt, project summary or PDF pack."}
            </EmptyState>
          </div>
        ) : (
          <Table head={["When", "Who", "Opened", { label: "Job code", className: "hidden md:table-cell" }]}>
            {rows.map(({ v, name }) => {
              const d = describe(v.entity, v.entityId);
              return (
                <tr key={v.id}>
                  <Td className="whitespace-nowrap">
                    <time className="text-slate-800" dateTime={v.createdAt.toISOString()}>{fmtTimestamp(v.createdAt)}</time>
                  </Td>
                  <Td className="whitespace-nowrap text-slate-700">{name ?? "Unknown"}</Td>
                  <Td>
                    <CellText primary={d.text} secondary={WHAT[v.entity] ?? v.entity} />
                  </Td>
                  <Td className="hidden whitespace-nowrap text-slate-600 md:table-cell">{d.job}</Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </>
  );
}
