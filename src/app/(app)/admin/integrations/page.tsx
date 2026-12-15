import type { ReactNode } from "react";
import { asc } from "drizzle-orm";
import { CalendarClock, ChevronRight, KeyRound, Map as MapIcon, ServerCog, Sparkles, Users } from "lucide-react";
import { getDb } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { jobRuns } from "@/db/schema";
import { fmtDate } from "@/lib/dates";
import { DAILY_JOBS } from "@/lib/jobs/scheduler";
import { getIntegration, integrationStatus, type IntegrationKey } from "@/lib/integrations";
import { entraConfigured, mailConfigured } from "@/lib/microsoft/config";
import { documentAiConfigured } from "@/lib/google/documentai-config";
import { Badge, Button, Input, PageHeader, Table, Td, type BadgeColor } from "@/components/ui";
import { WorkingButton } from "@/components/WorkingButton";
import { ConfirmButton } from "../_components/ConfirmButton";
import { Flash } from "../_components/Flash";
import { HeaderCard } from "../_components/HeaderCard";
import { removeKey, runJobsNow, saveKey, testGeminiAction, testMapsAction } from "./actions";

type State = { label: string; color: BadgeColor };
const CONFIGURED: State = { label: "Configured", color: "blue" };
const NOT_SET: State = { label: "Not set up", color: "gray" };
const ERROR: State = { label: "Error: enter the key again", color: "red" };

async function describe(db: Awaited<ReturnType<typeof getDb>>, key: IntegrationKey) {
  const s = await integrationStatus(db, key);
  const set = s.source === "environment" || s.source === "saved";
  // A saved key that can no longer be read (the server secret changed) is an error, not "connected".
  const state: State = !set ? NOT_SET : s.readable ? CONFIGURED : ERROR;
  const where = s.source === "environment" ? "Server environment override" : s.source === "saved" ? `Saved key ending in ••••${s.hint ?? ""}` : "No key yet";
  return { ...s, set, state, where };
}

function ServiceCard({ icon: I, title, description, state, children, help, helpLabel = "Where to get this key" }: { icon: typeof KeyRound; title: string; description: ReactNode; state: State; children: ReactNode; help?: ReactNode; helpLabel?: string }) {
  return (
    <HeaderCard icon={<I aria-hidden="true" />} title={title} description={description} actions={<Badge color={state.color} dot>{state.label}</Badge>}>
      <div className="divide-y divide-slate-100">{children}</div>
      {help ? (
        <details className="group border-t border-slate-100">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-3 text-sm font-medium text-slate-600 hover:text-slate-900 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="h-4 w-4 text-slate-400 transition-transform group-open:rotate-90" aria-hidden="true" />
            {helpLabel}
          </summary>
          <div className="px-5 pb-4 pl-11 text-sm text-slate-600">{help}</div>
        </details>
      ) : null}
    </HeaderCard>
  );
}

/** One key: where it comes from, a field to paste a new one, Save, an optional Test, and Remove at the far end. */
function KeyRow({ name, label, status, placeholder, test, secret = true }: { name: IntegrationKey; label: string; status: Awaited<ReturnType<typeof describe>>; placeholder: string; test?: ReactNode; secret?: boolean }) {
  return (
    <div className="px-5 py-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-slate-800">{label}</span>
        <span className="text-xs text-slate-500">{status.where}</span>
      </div>
      {status.source === "environment" ? (
        <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-slate-600">The server environment value takes priority over a saved value.</p>{test}</div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <form action={saveKey} className="flex min-w-0 flex-1 basis-80 items-center gap-2">
            <input type="hidden" name="key" value={name} />
            <Input type={secret ? "password" : "text"} name="value" autoComplete="off" placeholder={status.set ? "Paste a new key to replace it" : placeholder} aria-label={label} className="flex-1" />
            <Button type="submit" variant={status.set ? "secondary" : "primary"}>Save</Button>
          </form>
          {test}
          {status.source === "saved" ? (
            <form action={removeKey} className="ml-auto">
              <input type="hidden" name="key" value={name} />
              <ConfirmButton variant="ghost" message="Remove this saved key? Features that use it stop working until a new key is added.">Remove</ConfirmButton>
            </form>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireAdmin();
  const db = await getDb();
  const sp = await searchParams;
  const gemini = await describe(db, "GEMINI_API_KEY");
  const maps = await describe(db, "GOOGLE_MAPS_API_KEY");
  const modelStatus = await integrationStatus(db, "GEMINI_MODEL");
  const model = (await getIntegration(db, "GEMINI_MODEL")) ?? "gemini-3.6-flash";
  const adminGroup = await getIntegration(db, "ENTRA_ADMIN_GROUP_ID");
  const financeGroup = await getIntegration(db, "ENTRA_FINANCE_GROUP_ID");
  const adminGroupStatus = await integrationStatus(db, "ENTRA_ADMIN_GROUP_ID");
  const financeGroupStatus = await integrationStatus(db, "ENTRA_FINANCE_GROUP_ID");
  const runs = new Map((await db.select().from(jobRuns).orderBy(asc(jobRuns.job))).map((r) => [r.job, r]));
  const groupsSet = [adminGroup, financeGroup].filter(Boolean).length;

  const it = [
    { title: "Microsoft 365 sign-in", on: entraConfigured(), vars: ["ENTRA_TENANT_ID", "ENTRA_CLIENT_ID", "ENTRA_CLIENT_SECRET", "APP_URL"] },
    { title: "Microsoft 365 email", on: mailConfigured(), vars: ["MAIL_SENDER", "the three ENTRA_ variables"] },
    { title: "Google Document AI", note: "Alternative receipt reader, only used when there is no Gemini key.", on: documentAiConfigured(), vars: ["GOOGLE_CLOUD_PROJECT", "DOCAI_LOCATION", "DOCAI_EXPENSE_PROCESSOR_ID", "GOOGLE_SERVICE_ACCOUNT_JSON", "GOOGLE_APPLICATION_CREDENTIALS"] },
  ];

  return (
    <div className="max-w-5xl">
      <PageHeader title="Integrations" subtitle="Keys for the outside services the system uses. Keys are stored encrypted and never shown again." />
      <Flash error={sp.error} ok={sp.ok} />

      <ServiceCard
        icon={Sparkles}
        title="Google Gemini"
        description="Reads receipts and statements staff upload, fills in the claim lines, and suggests policy rules from a policy document."
        state={gemini.state}
        help={
          <ol className="list-decimal space-y-1.5 pl-5">
            <li>
              Open <a href="https://aistudio.google.com" target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">Google AI Studio</a> and sign in with the company Google account.
            </li>
            <li>Choose <b>Get API key</b> and create the key in a Google Cloud project with <b>billing turned on</b>. On the paid tier Google does not use your documents to improve its products; do not use the free tier for real receipts.</li>
            <li>Paste the key above, press <b>Save</b>, then <b>Test</b>.</li>
          </ol>
        }
      >
        <KeyRow
          name="GEMINI_API_KEY"
          label="API key"
          status={gemini}
          placeholder="AIza…"
          test={
            <form action={testGeminiAction}>
              <WorkingButton working="Testing the Gemini key" detail="Sending one tiny question to Google." variant="secondary" disabled={!gemini.readable}>Test Gemini</WorkingButton>
            </form>
          }
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
          <div className="min-w-0 flex-1 basis-48">
            <div className="text-sm font-medium text-slate-800">Model</div>
            <div className="text-xs text-slate-500">
              <span className="font-mono">{model}</span>
              {modelStatus.source === "saved" && !modelStatus.readable ? " (saved value unreadable, using the default)" : null}
              {modelStatus.source === "default" ? " (default)" : modelStatus.source === "environment" ? " (set by IT)" : ""}
            </div>
          </div>
          {modelStatus.source !== "environment" ? (
            <div className="flex flex-wrap items-center gap-2">
              <form action={saveKey} className="flex items-center gap-2">
                <input type="hidden" name="key" value="GEMINI_MODEL" />
                <Input name="value" placeholder="gemini-3.6-flash" aria-label="Gemini model" className="w-52" />
                <Button type="submit" variant="secondary">Change model</Button>
              </form>
              {modelStatus.source === "saved" ? (
                <form action={removeKey}>
                  <input type="hidden" name="key" value="GEMINI_MODEL" />
                  <Button type="submit" variant="ghost">Use default</Button>
                </form>
              ) : null}
            </div>
          ) : null}
        </div>
      </ServiceCard>

      <ServiceCard
        icon={MapIcon}
        title="Google Maps"
        description="Optional. Measures the distance from the default office to each client site and back. Without it, distances are typed in."
        state={maps.set ? maps.state : { label: "Not set up (optional)", color: "gray" }}
        help={
          <ol className="list-decimal space-y-1.5 pl-5">
            <li>Open the <a href="https://console.cloud.google.com" target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">Google Cloud console</a> in the company project.</li>
            <li>Enable the <b>Routes API</b>, then create an API key under <b>APIs and services → Credentials</b>. Restrict it to the Routes API.</li>
            <li>Paste the key above and press <b>Save</b>. Use <b>Test Maps</b> to try a sample route.</li>
          </ol>
        }
      >
        <KeyRow name="GOOGLE_MAPS_API_KEY" label="API key" status={maps} placeholder="AIza…"
          test={<form action={testMapsAction}>
            <WorkingButton working="Testing Google Maps" detail="Measuring a sample route." variant="secondary" disabled={!maps.readable}>Test Maps</WorkingButton>
          </form>}
        />
      </ServiceCard>

      <ServiceCard
        icon={Users}
        title="Microsoft groups for roles"
        description="People in these Microsoft groups become administrators or finance when they sign in. Needs group claims on the app registration."
        state={groupsSet ? { label: `${groupsSet} of 2 set`, color: "green" } : { label: "Not set up (optional)", color: "gray" }}
        helpLabel="Where to find the group id"
        help={<p>In the Microsoft Entra admin centre open <b>Groups</b>, pick the group and copy its <b>Object ID</b>. It looks like 1b2c3d4e-0000-1111-2222-333344445555.</p>}
      >
        {(
          [
            { key: "ENTRA_ADMIN_GROUP_ID", label: "Administrators group", value: adminGroup, status: adminGroupStatus },
            { key: "ENTRA_FINANCE_GROUP_ID", label: "Finance group", value: financeGroup, status: financeGroupStatus },
          ] as const
        ).map((g) => (
          <div key={g.key} className="px-5 py-4">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-medium text-slate-800">{g.label}</span>
              <span className="text-xs text-slate-500">{g.status.source === "environment" ? "Set by IT in the server settings file" : g.value ? "Set" : "Not set"}</span>
            </div>
            {g.status.source === "environment" ? null : (
              <div className="flex flex-wrap items-center gap-2">
                <form action={saveKey} className="flex min-w-0 flex-1 basis-80 items-center gap-2">
                  <input type="hidden" name="key" value={g.key} />
                  <Input name="value" autoComplete="off" defaultValue={g.value ?? ""} placeholder="Group object id" aria-label={`${g.label} object id`} className="flex-1" />
                  <Button type="submit" variant="secondary">Save</Button>
                </form>
                {g.value ? (
                  <form action={removeKey} className="ml-auto">
                    <input type="hidden" name="key" value={g.key} />
                    <ConfirmButton variant="ghost" message="Remove this group? Nobody gets this role from Microsoft any more; roles already given stay until an administrator changes them.">Remove</ConfirmButton>
                  </form>
                ) : null}
              </div>
            )}
          </div>
        ))}
      </ServiceCard>

      <HeaderCard
        icon={<CalendarClock aria-hidden="true" />}
        title="Daily jobs"
        description="Run once a day after 7am Malaysia time while the server is running. Running them now may send reminders (each person gets a given reminder only once)."
        actions={
          <form action={runJobsNow}>
            <WorkingButton working="Running the daily jobs" variant="secondary" size="sm">Run now</WorkingButton>
          </form>
        }
      >
        <Table head={["Job", "Last run", "Result"]}>
          {Object.entries(DAILY_JOBS).map(([key, def]) => {
            const r = runs.get(key);
            const failed = r?.lastResult?.startsWith("failed");
            return (
              <tr key={key}>
                <Td className="font-medium text-slate-800">{def.label}</Td>
                <Td className="whitespace-nowrap text-slate-600">{r ? fmtDate(r.lastRunOn) : "Never"}</Td>
                <Td>{!r ? <span className="text-slate-400">–</span> : failed ? <Badge color="red" dot>{r.lastResult}</Badge> : <span className="text-slate-600">{r.lastResult}</span>}</Td>
              </tr>
            );
          })}
        </Table>
      </HeaderCard>

      <HeaderCard
        icon={<ServerCog aria-hidden="true" />}
        title="Set up by IT"
        description="These are set in the server settings file (.env.local), not on this screen."
      >
        <ul className="divide-y divide-slate-100">
          {it.map((s) => (
            <li key={s.title} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3.5">
              <div className="min-w-0 flex-1 basis-64">
                <div className="text-sm font-medium text-slate-800">{s.title}</div>
                {s.note ? <div className="text-xs text-slate-500">{s.note}</div> : null}
                <div className="mt-1 text-xs text-slate-500">
                  {s.vars.map((v, i) => (
                    <span key={v}>
                      <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-700">{v}</code>
                      {i < s.vars.length - 1 ? " " : ""}
                    </span>
                  ))}
                </div>
              </div>
              <Badge color={s.on ? "green" : "gray"} dot>{s.on ? "Connected" : "Not set up"}</Badge>
            </li>
          ))}
        </ul>
      </HeaderCard>
    </div>
  );
}
