import { desc, sql } from "drizzle-orm";
import { FileText, Plus, Sparkles } from "lucide-react";
import { getDb } from "@/db";
import { policyRules, policyVersions } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { geminiReady } from "@/lib/google/gemini";
import { fmtDate, today } from "@/lib/dates";
import { Badge, Card, CellText, EmptyState, LinkButton, PageHeader, Table, Td } from "@/components/ui";
import { Flash } from "../_components/Flash";

export default async function PolicyPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const keyOn = await geminiReady(db);
  const versions = await db.select().from(policyVersions).orderBy(desc(policyVersions.versionNo));
  const counts = await db
    .select({ v: policyRules.policyVersionId, n: sql<number>`count(*)::int`, proposed: sql<number>`count(*) filter (where ${policyRules.proposed})::int` })
    .from(policyRules)
    .groupBy(policyRules.policyVersionId);
  const count = new Map(counts.map((c) => [c.v, c]));
  const t = today();
  // The version in force today: the latest published one that has started.
  const inForce = versions.find((v) => v.status === "published" && v.effectiveFrom <= t);
  const newButton = <LinkButton href="/admin/policy/new" icon={Plus}>New policy version</LinkButton>;
  return (
    <>
      <PageHeader title="Staff policy" subtitle="Staff reimbursement rates and caps. Each claim line uses the latest published version in force on its expense date." actions={newButton} />
      <Flash error={sp.error} ok={sp.ok} />
      {versions.length === 0 ? (
        <EmptyState icon={FileText} title="No policy versions yet" action={newButton}>
          A policy version holds the staff rates and caps. Create the first one and add its rules.
        </EmptyState>
      ) : (
        <Card
          flush
          title="Versions"
          description={
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-violet-500" aria-hidden="true" />
              {keyOn ? "On a draft with a policy document, Gemini can suggest the rules for you to review." : "Add the Gemini key in Integrations to have rules suggested from a policy document."}
            </span>
          }
        >
          <Table head={["Version", "Effective from", "Status", { label: "Rules", align: "right" }, { label: "", className: "w-px" }]}>
            {versions.map((v) => {
              const c = count.get(v.id);
              const draft = v.status === "draft";
              return (
                <tr key={v.id} className="hover:bg-slate-50/60 [&>td]:align-middle">
                  <Td>
                    <CellText href={`/admin/policy/${v.id}`} primary={<>Version {v.versionNo}: {v.title}</>} secondary={v.fileName ? <span className="inline-flex items-center gap-1"><FileText className="h-3 w-3" aria-hidden="true" /> {v.fileName}</span> : undefined} />
                  </Td>
                  <Td className="whitespace-nowrap text-slate-700">{fmtDate(v.effectiveFrom)}</Td>
                  <Td>
                    <div className="flex flex-wrap gap-1.5">
                      {draft ? (
                        <Badge color="amber" dot>Draft</Badge>
                      ) : v.id === inForce?.id ? (
                        <Badge color="green" dot>In force</Badge>
                      ) : v.effectiveFrom > t ? (
                        <Badge color="blue" dot>Published, starts later</Badge>
                      ) : (
                        <Badge color="gray" dot>Earlier version</Badge>
                      )}
                      {c?.proposed ? <Badge color="purple">{c.proposed} to review</Badge> : null}
                    </div>
                  </Td>
                  <Td num className="text-slate-700">{c?.n ?? 0}</Td>
                  <Td className="text-right">
                    <LinkButton href={`/admin/policy/${v.id}`} variant="secondary" size="sm">{draft ? "Edit" : "Open"}</LinkButton>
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
