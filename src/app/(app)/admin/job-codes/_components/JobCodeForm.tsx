import { Button, Card, Disclosure, Field, Input, LinkButton, Select } from "@/components/ui";
import type { JobCode } from "@/db/schema";
import { BASIS_LABEL, ROLE_LABEL } from "@/lib/admin/common";
import { FormSection } from "../../_components/FormSection";
import { saveJobCode } from "../actions";
import { EndBufferFields } from "./EndBufferFields";
import { BillingFields, ConfidentialFields } from "./BillingFields";
import { InitialTeamFields, type TeamPerson } from "./InitialTeamFields";

export function JobCodeForm({ job, clients, clientId, cancelHref = "/admin/job-codes", defaultBuffer, defaultPercent, people }: {
  job?: JobCode;
  clients: { id: number; name: string; code: string }[];
  clientId?: number;
  cancelHref?: string;
  defaultBuffer: number;
  defaultPercent: number;
  people?: TeamPerson[];
}) {
  return (
    <form action={saveJobCode}>
      {job ? <input type="hidden" name="id" value={job.id} /> : null}
      <Card
        flush
        footer={
          <>
            <Button type="submit">{job ? "Save job code" : "Create job code"}</Button>
            {!job ? <LinkButton href={cancelHref} variant="ghost">Cancel</LinkButton> : null}
          </>
        }
      >
        <FormSection title="Job details">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Client" required className="sm:col-span-2">
              <Select name="clientId" required defaultValue={clientId ?? ""}>
                <option value="" disabled>Choose a client</option>
                {clients.map((client) => <option key={client.id} value={client.id}>{client.name} ({client.code})</option>)}
              </Select>
            </Field>
            <Field label="Project name" required className="sm:col-span-2">
              <Input name="name" required defaultValue={job?.name ?? ""} placeholder="e.g. Internal audit FY2027" />
            </Field>
            <Field label="Job code" hint={job ? undefined : "Assigned from the client code when you save."}>
              <Input readOnly value={job?.code ?? "Generated automatically"} />
            </Field>
            <Field label="Status" hint="Choose Active to let the team claim once the job starts.">
              <Select name="status" defaultValue={job?.status ?? "draft"}>
                <option value="draft">Draft</option>
                <option value="active">Active</option>
              </Select>
            </Field>
          </div>
        </FormSection>

        <FormSection title="Dates" description="Claims are accepted from the start date until the close date.">
          <div className="grid gap-4 sm:grid-cols-2">
            <EndBufferFields startDate={job?.startDate ?? ""} endDate={job?.endDate ?? ""} bufferDays={job?.bufferDays ?? defaultBuffer} />
            {job ? (
              <Field label="Reason for extension" hint="Only needed if you change the end date or buffer. Saved in the audit log." className="sm:col-span-2">
                <Input name="extensionReason" placeholder="e.g. Fieldwork extended by the client" />
              </Field>
            ) : null}
          </div>
        </FormSection>

        {!job && people ? (
          <FormSection title="Project team" description="An engagement lead can also approve claims. Choose that role when one person does both.">
            <InitialTeamFields people={people} roles={ROLE_LABEL} />
          </FormSection>
        ) : null}

        <FormSection title="Additional settings">
          <div className="grid gap-3">
            <Disclosure summary="Billing" defaultOpen={!!job}>
              <BillingFields
                billable={job?.billable ?? true}
                basis={job?.billingBasis ?? "percent_fee"}
                engagementFee={job?.engagementFee ?? null}
                billingPercent={job?.billingPercent ?? null}
                fixedBillingAmount={job?.fixedBillingAmount ?? null}
                defaultPercent={defaultPercent}
                basisLabels={BASIS_LABEL}
              />
            </Disclosure>
            <Disclosure summary="Confidentiality" defaultOpen={!!job?.confidential}>
              <ConfidentialFields confidential={job?.confidential ?? false} codeName={job?.codeName ?? ""} />
            </Disclosure>
          </div>
        </FormSection>
      </Card>
    </form>
  );
}
