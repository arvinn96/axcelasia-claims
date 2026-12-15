import { getDb } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { getOrganisation, logoUrl } from "@/lib/organisation";
import { FileDrop } from "@/components/FileDrop";
import { Badge, Button, Card, Field, Input, PageHeader } from "@/components/ui";
import { FormSection } from "../_components/FormSection";
import { ConfirmButton } from "../_components/ConfirmButton";
import { Flash } from "../_components/Flash";
import { saveOrganisation, useDefaultLogo } from "./actions";

export default async function OrganisationPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const org = await getOrganisation(db);
  return (
    <>
      <PageHeader title="Company profile" subtitle="The company name and logo shown in the sidebar, on the sign-in page and in emails." />
      <Flash error={sp.error} ok={sp.ok} />
      <form action={saveOrganisation}>
        <Card flush footer={<Button type="submit">Save company profile</Button>}>
          <FormSection title="Company name" description="Used in page titles and email signatures.">
            <Field label="Name" required>
              <Input name="companyName" required defaultValue={org.companyName} maxLength={120} className="max-w-md" />
            </Field>
          </FormSection>
          <FormSection title="Logo" description="A wide logo on a white or transparent background works best.">
            <div className="grid gap-4 md:grid-cols-[16rem_minmax(0,1fr)]">
              <div>
                <div className="mb-1.5 flex items-center gap-2 text-sm font-medium text-slate-700">
                  Current logo {org.logoPath ? <Badge color="blue">Custom</Badge> : <Badge>Default</Badge>}
                </div>
                <div className="flex h-28 items-center justify-center rounded-lg border border-slate-200 bg-[repeating-conic-gradient(#f8fafc_0%_25%,#fff_0%_50%)] bg-[length:16px_16px] p-4">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={logoUrl(org)} alt={org.companyName} className="h-auto max-h-16 w-auto max-w-full" />
                </div>
              </div>
              <div>
                <div className="mb-1.5 text-sm font-medium text-slate-700">Upload a new logo</div>
                <FileDrop name="logo" multiple={false} accept=".png,.jpg,.jpeg,.webp" hint="PNG, JPG or WEBP" />
              </div>
            </div>
          </FormSection>
        </Card>
      </form>
      {org.logoPath ? (
        <Card
          title="Go back to the default logo"
          description="Removes the uploaded logo and shows the Axcelasia logo again."
          actions={
            <form action={useDefaultLogo}>
              <ConfirmButton variant="danger-outline" size="sm" message="Remove the uploaded logo and use the default Axcelasia logo?">Use default logo</ConfirmButton>
            </form>
          }
        >
          <p className="text-sm text-slate-500">You can upload a new logo again at any time.</p>
        </Card>
      ) : null}
    </>
  );
}
