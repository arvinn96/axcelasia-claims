import { parseId } from "@/lib/finance/common";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { Check, FileText, Pencil, Quote, Sparkles, Trash2, X } from "lucide-react";
import { getDb } from "@/db";
import { categorySubtypes, expenseCategories, policyRules, policyVersions, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { fmtDate } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { num } from "@/lib/money";
import { RULE_TYPE_LABEL } from "@/lib/admin/common";
import { lostCategories } from "@/lib/admin/policy";
import { Badge, Button, Card, CellText, Checkbox, Field, Input, LinkButton, PageHeader, Select, Table, Td, cx } from "@/components/ui";
import { WorkingButton } from "@/components/WorkingButton";
import { Flash } from "../../_components/Flash";
import { ConfirmButton } from "../../_components/ConfirmButton";
import { IconConfirmButton } from "../../_components/IconConfirmButton";
import { geminiReady } from "@/lib/google/gemini";
import { acceptAllRules, acceptRule, deleteRule, discardRule, proposeRulesAction, publishVersion, saveRule } from "../actions";

/** Show 2 decimals for money, but never round away a more precise saved rate (e.g. 0.8525). */
const twoDp = (x: number) => (Math.abs(Math.round(x * 100) - x * 100) < 1e-9 ? x.toFixed(2) : String(x));

export default async function PolicyVersionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string; edit?: string }> }) {
  await requireAdmin();
  const id = parseId((await params).id) ?? 0;
  const sp = await searchParams;
  if (!(id > 0)) notFound();
  const db = await getDb();
  const [ver] = await db.select().from(policyVersions).where(eq(policyVersions.id, id));
  if (!ver) notFound();
  const cats = await db.select().from(expenseCategories).orderBy(expenseCategories.sortOrder, expenseCategories.name);
  const subs = await db.select().from(categorySubtypes).orderBy(categorySubtypes.sortOrder);
  const allRules = await db.select().from(policyRules).where(eq(policyRules.policyVersionId, id)).orderBy(policyRules.categoryId, policyRules.id);
  const proposed = allRules.filter((r) => r.proposed);
  const rules = allRules.filter((r) => !r.proposed);
  const hasKey = await geminiReady(db);
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const subName = new Map(subs.map((s) => [s.id, s.name]));
  const catUnit = new Map(cats.map((c) => [c.id, c.unit]));
  const draft = ver.status === "draft";
  const editing = draft && sp.edit ? allRules.find((r) => r.id === parseId(sp.edit)) : undefined;
  const grades = (await db.select({ g: users.grade }).from(users)).map((r) => r.g).filter((g): g is string => !!g);
  const gradeList = [...new Set(grades)].sort();
  let publisher: string | null = null;
  if (ver.publishedById) {
    const [p] = await db.select().from(users).where(eq(users.id, ver.publishedById));
    publisher = p?.name ?? null;
  }
  const cmp = draft ? await lostCategories(db, id, ver.versionNo) : null;
  const amountText = (r: (typeof rules)[number]) => {
    if (r.ruleType === "not_claimable") return "–";
    if (r.amount == null) return "–";
    if (r.ruleType === "rate_per_unit") {
      const u = catUnit.get(r.categoryId);
      return `RM ${num(r.amount, 2)}${u === "km" ? " per km" : u === "days" ? " per day" : ""}`;
    }
    return `RM ${num(r.amount, 2)}`;
  };
  const ruleLabel = (r: (typeof rules)[number]) => {
    if (r.ruleType !== "rate_per_unit") return RULE_TYPE_LABEL[r.ruleType];
    const u = catUnit.get(r.categoryId);
    return u === "km" ? "Rate per km" : u === "days" ? "Rate per day" : "Rate per unit";
  };
  const base = `/admin/policy/${id}`;
  const docButton = ver.filePath ? (
    <LinkButton href={`${base}/file`} variant="secondary" icon={FileText}>Open document</LinkButton>
  ) : null;

  return (
    <>
      <PageHeader
        title={`Version ${ver.versionNo}: ${ver.title}`}
        subtitle={draft ? "Draft: add, change or delete rules. Nothing applies to claims until you publish it." : "Published and read only. To change a rule, create a new version from this one: it starts with a copy of these rules."}
        back={{ href: "/admin/policy", label: "Back to staff policy" }}
        meta={
          <>
            <Badge color={draft ? "amber" : "green"} dot>{draft ? "Draft" : "Published"}</Badge>
            <span>Effective from {fmtDate(ver.effectiveFrom)}</span>
            {ver.publishedAt ? <span className="text-slate-500">· published {fmtTimestamp(ver.publishedAt)}{publisher ? ` by ${publisher}` : ""}</span> : null}
          </>
        }
        actions={
          draft ? (
            docButton
          ) : (
            <>
              {docButton}
              <LinkButton href={`/admin/policy/new?copy=${id}`}>New version from this one</LinkButton>
            </>
          )
        }
      />
      <Flash error={sp.error} ok={sp.ok} />
      {draft ? (
        <form action={proposeRulesAction} className="mb-6 flex flex-wrap items-center gap-4 rounded-xl border border-violet-200 bg-violet-50/50 px-5 py-4">
          <input type="hidden" name="policyVersionId" value={id} />
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1 basis-72">
            <div className="text-sm font-semibold text-slate-900">Suggest rules from the policy document</div>
            <p className="text-sm text-slate-600">
              {!ver.filePath
                ? "This draft has no policy document. Create a new version with the document to use this."
                : !hasKey
                  ? "Add the Gemini key in Integrations to use this."
                  : proposed.length
                    ? "Reading again replaces the suggestions still waiting for review. Accepted and typed-in rules are kept."
                    : `Gemini reads ${ver.fileName ?? "the document"} and suggests rules. You review every one before publishing.`}
            </p>
          </div>
          {ver.filePath && hasKey ? (
            <WorkingButton working="Reading the policy document" detail="Gemini is reading the document and suggesting rules. This can take up to a minute." variant="secondary">
              {proposed.length ? "Read again" : "Propose rules"}
            </WorkingButton>
          ) : ver.filePath && !hasKey ? (
            <LinkButton href="/admin/integrations" variant="secondary" size="sm">Set up Gemini</LinkButton>
          ) : null}
        </form>
      ) : null}

      {draft && proposed.length ? (
        <Card
          flush
          className="border-violet-200"
          title={
            <span className="inline-flex items-center gap-2">
              Suggested rules to review <Badge color="purple">{proposed.length}</Badge>
            </span>
          }
          description="Compare each suggestion with the policy wording. The version cannot be published until every one is accepted, edited or discarded."
          actions={
            <form action={acceptAllRules}>
              <input type="hidden" name="policyVersionId" value={id} />
              <ConfirmButton variant="secondary" size="sm" message={`Accept all ${proposed.length} suggested rules without changing them? Check them against the policy first.`}>Accept all</ConfirmButton>
            </form>
          }
        >
          <ul className="divide-y divide-slate-100">
            {proposed.map((r) => (
              <li key={r.id} className={cx("border-l-2 px-5 py-4", editing?.id === r.id ? "border-brand-500 bg-brand-50/40" : "border-violet-400")}>
                <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
                  <div className="min-w-0 flex-1 basis-64">
                    <div className="text-sm font-medium text-slate-900">
                      {catName.get(r.categoryId) ?? "Unknown"}
                      {r.subtypeId ? <span className="text-slate-500"> › {subName.get(r.subtypeId)}</span> : null}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {ruleLabel(r)} · {r.grade ? `Grade ${r.grade}` : "All grades"}
                      {r.clauseRef ? ` · Clause ${r.clauseRef}` : ""}
                    </div>
                  </div>
                  <div className="num w-36 text-right text-sm font-semibold text-slate-900">{amountText(r)}</div>
                  <div className="flex items-center gap-1.5">
                    <form action={acceptRule}>
                      <input type="hidden" name="policyVersionId" value={id} />
                      <input type="hidden" name="ruleId" value={r.id} />
                      <Button type="submit" size="sm" variant="secondary" icon={Check}>Accept</Button>
                    </form>
                    <LinkButton href={`${base}?edit=${r.id}#rule-form`} variant="ghost" size="sm" icon={Pencil}>Edit</LinkButton>
                    <form action={discardRule}>
                      <input type="hidden" name="policyVersionId" value={id} />
                      <input type="hidden" name="ruleId" value={r.id} />
                      <IconConfirmButton label="Discard this suggestion" message="Discard this suggested rule? It is deleted from the draft.">
                        <X aria-hidden="true" />
                      </IconConfirmButton>
                    </form>
                  </div>
                </div>
                <blockquote className="mt-2.5 flex gap-2 rounded-lg bg-slate-50 px-3 py-2 text-[13px] leading-snug text-slate-600">
                  <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span className="italic">{r.sourceText ?? "No wording was given."}</span>
                </blockquote>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card flush title="Rules" description={draft ? "The rates and caps in this version. Use Edit to change one." : "The rates and caps in this version."} actions={<Badge>{rules.length} {rules.length === 1 ? "rule" : "rules"}</Badge>}>
        <Table
          head={[
            "Category",
            { label: "Grade", className: "hidden md:table-cell" },
            "Rule",
            { label: "Amount", align: "right" },
            { label: "Clause", className: "hidden lg:table-cell" },
            { label: "Notes", className: "hidden xl:table-cell" },
            ...(draft ? [{ label: "", className: "w-px" }] : []),
          ]}
          empty={draft ? "No rules yet. Add the first one below." : "This version has no rules."}
        >
          {rules.map((r) => (
            <tr key={r.id} className={editing?.id === r.id ? "bg-brand-50/50 [&>td]:align-middle" : "[&>td]:align-middle"}>
              <Td>
                <CellText primary={catName.get(r.categoryId) ?? "Unknown"} secondary={r.subtypeId ? subName.get(r.subtypeId) : "All sub-types"} />
              </Td>
              <Td className="hidden text-slate-700 md:table-cell">{r.grade ?? <span className="text-slate-500">All grades</span>}</Td>
              <Td className="text-slate-700">{ruleLabel(r)}</Td>
              <Td num className="font-medium text-slate-900">{amountText(r)}</Td>
              <Td className="hidden text-slate-600 lg:table-cell">{r.clauseRef ?? "–"}</Td>
              <Td className="hidden max-w-xs text-xs text-slate-500 xl:table-cell">{r.notes ?? "–"}</Td>
              {draft ? (
                <Td className="text-right">
                  <div className="flex items-center justify-end gap-1">
                    <LinkButton href={`${base}?edit=${r.id}#rule-form`} variant="ghost" size="sm">Edit</LinkButton>
                    <form action={deleteRule}>
                      <input type="hidden" name="policyVersionId" value={id} />
                      <input type="hidden" name="ruleId" value={r.id} />
                      <IconConfirmButton label="Delete this rule" message="Delete this rule from the draft? You can add it again afterwards.">
                        <Trash2 aria-hidden="true" />
                      </IconConfirmButton>
                    </form>
                  </div>
                </Td>
              ) : null}
            </tr>
          ))}
        </Table>
      </Card>

      {draft ? (
        <form action={saveRule} key={editing?.id ?? "new"}>
          <input type="hidden" name="policyVersionId" value={id} />
          {editing ? <input type="hidden" name="ruleId" value={editing.id} /> : null}
          <Card
            id="rule-form"
            title={editing ? (editing.proposed ? "Edit suggested rule" : "Edit rule") : "Add a rule"}
            description={editing ? undefined : "A rule sets a rate or a cap for a category, optionally only for one sub-type or grade."}
            className={editing ? "border-brand-300 ring-2 ring-brand-500/10" : undefined}
            footer={
              <>
                <Button type="submit">{editing ? (editing.proposed ? "Save and accept rule" : "Save rule") : "Add rule"}</Button>
                {editing ? <LinkButton href={base} variant="ghost">Cancel</LinkButton> : null}
              </>
            }
          >
            {editing?.proposed && editing.sourceText ? (
              <blockquote className="mb-4 flex gap-2 rounded-lg bg-violet-50 px-3 py-2 text-[13px] text-violet-900">
                <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span><span className="italic">{editing.sourceText}</span><span className="mt-1 block text-xs not-italic text-violet-700">Saving accepts the rule with your changes.</span></span>
              </blockquote>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Category" required>
                <Select name="categoryId" required defaultValue={editing?.categoryId ?? ""}>
                  <option value="" disabled>Choose a category</option>
                  {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
              <Field label="Sub-type" hint="All = the whole category.">
                <Select name="subtypeId" defaultValue={editing?.subtypeId ?? ""}>
                  <option value="">All</option>
                  {subs.map((s) => <option key={s.id} value={s.id}>{catName.get(s.categoryId)} › {s.name}</option>)}
                </Select>
              </Field>
              <Field label="Grade" hint="Leave blank for all grades.">
                <Input name="grade" list="grades" defaultValue={editing?.grade ?? ""} />
                <datalist id="grades">{gradeList.map((g) => <option key={g} value={g} />)}</datalist>
              </Field>
              <Field label="Rule type">
                <Select name="ruleType" defaultValue={editing?.ruleType ?? "cap_per_transaction"}>
                  {Object.entries(RULE_TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              </Field>
              <Field label="Amount (RM)" hint="Not needed for Not claimable.">
                <Input name="amount" type="number" step="0.0001" min={0} defaultValue={editing?.amount == null ? "" : twoDp(Number(editing.amount))} />
              </Field>
              <Field label="Clause reference"><Input name="clauseRef" defaultValue={editing?.clauseRef ?? ""} placeholder="e.g. 4.2" /></Field>
              <Field label="Notes" className="sm:col-span-2 lg:col-span-3"><Input name="notes" defaultValue={editing?.notes ?? ""} /></Field>
            </div>
          </Card>
        </form>
      ) : null}

      {draft ? (
        <form action={publishVersion}>
          <input type="hidden" name="policyVersionId" value={id} />
          <Card
            id="publish"
            title="Publish this version"
            description={`Makes it read-only and uses it for claims with an expense date on or after ${fmtDate(ver.effectiveFrom)}. This cannot be undone.`}
            footer={
              proposed.length ? (
                <Button type="button" disabled>Publish version {ver.versionNo}</Button>
              ) : (
                <ConfirmButton message={`Publish version ${ver.versionNo}? It becomes read-only and is used for claims from ${fmtDate(ver.effectiveFrom)}.`}>Publish version {ver.versionNo}</ConfirmButton>
              )
            }
          >
            <div className="space-y-3 text-sm">
              {proposed.length ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
                  {proposed.length} suggested {proposed.length === 1 ? "rule is" : "rules are"} still waiting for review. Accept, edit or discard {proposed.length === 1 ? "it" : "each one"} first.
                </div>
              ) : null}
              {cmp?.fewer ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
                  <div className="font-semibold">This version has {cmp.nowCount} rules; version {cmp.prev.versionNo} had {cmp.prevCount}.</div>
                  {cmp.lost.length ? <div className="mt-0.5">No rules any more for: {cmp.lost.map((c) => catName.get(c) ?? "Unknown").join(", ")}.</div> : null}
                  <div className="mt-3">
                    <Checkbox name="confirmFewer" label="I understand and want to publish anyway" />
                  </div>
                </div>
              ) : null}
              {!proposed.length && !cmp?.fewer ? <p className="text-slate-600">{rules.length} {rules.length === 1 ? "rule" : "rules"} will be published.</p> : null}
            </div>
          </Card>
        </form>
      ) : null}
    </>
  );
}
