import { FileDrop } from "@/components/FileDrop";
import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { policyVersions } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { geminiReady } from "@/lib/google/gemini";
import { today } from "@/lib/dates";
import { DateInput } from "@/components/DateInput";
import { Button, Card, Field, Input, LinkButton, PageHeader, Select, Textarea } from "@/components/ui";
import { FormSection } from "../../_components/FormSection";
import { Flash } from "../../_components/Flash";
import { createVersion } from "../actions";

export default async function NewPolicyPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; copy?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const keyOn = await geminiReady(db);
  const versions = await db.select().from(policyVersions).orderBy(desc(policyVersions.versionNo));
  return (
    <>
      <PageHeader back={{ href: "/admin/policy", label: "Back to staff policy" }} title="New policy version" subtitle="A new version starts as a draft. Edit its rules, then publish it when it is ready." />
      <Flash error={sp.error} ok={sp.ok} />
      <form action={createVersion}>
        <Card
          flush
          footer={
            <>
              <Button type="submit">Create draft version</Button>
              <LinkButton href="/admin/policy" variant="ghost">Cancel</LinkButton>
            </>
          }
        >
          <FormSection title="Version" description="Claims with an expense date on or after the effective date use this version once it is published.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Title" required className="sm:col-span-2"><Input name="title" required placeholder="e.g. Staff claims policy 2027" /></Field>
              <Field label="Effective from" required><DateInput name="effectiveFrom" required defaultValue={today()} /></Field>
              <Field label="Copy rules from" hint="Start with the same rules and edit them.">
                <Select name="copyFromId" defaultValue={sp.copy ?? ""}>
                  <option value="">Start empty</option>
                  {versions.map((v) => <option key={v.id} value={v.id}>Version {v.versionNo}: {v.title}</option>)}
                </Select>
              </Field>
              <Field label="Notes" className="sm:col-span-2"><Textarea name="notes" rows={2} placeholder="What changed in this version" /></Field>
            </div>
          </FormSection>
          <FormSection
            title="Policy document"
            description={keyOn ? "Optional. Kept with the version. On the draft, Gemini can suggest rules from it for you to review." : "Optional. Kept with the version. With the Gemini key (Integrations), rules can be suggested from it."}
          >
            <FileDrop name="file" multiple={false} accept=".pdf,.docx" hint="PDF or Word, up to 15 MB. Nothing is read when you upload." compact />
          </FormSection>
        </Card>
      </form>
    </>
  );
}
