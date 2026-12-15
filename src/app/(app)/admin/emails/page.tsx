import { desc, sql } from "drizzle-orm";
import { Mail } from "lucide-react";
import { getDb } from "@/db";
import { emailOutbox } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { entraConfigured, mailConfigured, appUrl } from "@/lib/microsoft/config";
import { Badge, Card, CellText, EmptyState, Notice, PageHeader, Stat, StatGrid, Table, Td } from "@/components/ui";
import { WorkingButton } from "@/components/WorkingButton";
import { fmtTimestamp } from "@/lib/timestamps";
import { sendTestEmail, sendNow, retryFailed } from "./actions";

const STATUS: Record<string, { label: string; color: "green" | "blue" | "red" | "gray" }> = {
  sent: { label: "Sent", color: "green" },
  pending: { label: "Waiting", color: "blue" },
  failed: { label: "Failed", color: "red" },
  not_configured: { label: "Not sent", color: "gray" },
};

export default async function EmailsPage({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  await requireAdmin();
  const { done } = await searchParams;
  const db = await getDb();
  const counts = await db.select({ status: emailOutbox.status, n: sql<number>`count(*)::int` }).from(emailOutbox).groupBy(emailOutbox.status);
  const c = (s: string) => counts.find((x) => x.status === s)?.n ?? 0;
  const rows = await db.select().from(emailOutbox).orderBy(desc(emailOutbox.id)).limit(150);
  const on = mailConfigured();
  return (
    <>
      <PageHeader
        title="Email log"
        subtitle="Every notification is also emailed: submissions, decisions, payments and advances. Check here that they go out."
        actions={
          <>
            {c("failed") ? (
              <form action={retryFailed}><WorkingButton working="Queuing failed emails" variant="secondary">Retry failed</WorkingButton></form>
            ) : null}
            <form action={sendTestEmail}><WorkingButton working="Sending a test email" variant="secondary">Send me a test email</WorkingButton></form>
            <form action={sendNow}><WorkingButton working="Sending waiting emails" variant={on ? "primary" : "secondary"}>Send waiting emails</WorkingButton></form>
          </>
        }
      />
      {done ? <Notice tone="success">{done}</Notice> : null}
      {on ? (
        <Notice tone="success">Emails are sent through Microsoft 365 from <b>{process.env.MAIL_SENDER}</b>. Links in emails point to {appUrl()}.</Notice>
      ) : (
        <Notice tone="warn" title="Email sending is not set up">
          Emails are recorded here but not sent. {entraConfigured() ? "Add MAIL_SENDER (the shared mailbox)" : "Add the Microsoft 365 settings (ENTRA_TENANT_ID, ENTRA_CLIENT_ID, ENTRA_CLIENT_SECRET) and MAIL_SENDER"} to the server settings file to switch it on.
        </Notice>
      )}
      <StatGrid cols={4}>
        <Stat label="Sent" value={c("sent")} tone={c("sent") ? "good" : "default"} />
        <Stat label="Waiting to send" value={c("pending")} />
        <Stat label="Failed" value={c("failed")} tone={c("failed") ? "attention" : "default"} />
        <Stat label="Not sent (email not set up)" value={c("not_configured")} tone="muted" />
      </StatGrid>
      <Card flush title="Latest emails" description="The most recent 150.">
        {rows.length === 0 ? (
          <div className="p-5"><EmptyState icon={Mail} title="No emails yet">Emails appear here as soon as someone submits, approves or pays a claim.</EmptyState></div>
        ) : (
          <Table head={["Email", { label: "To", className: "hidden md:table-cell" }, "Status", { label: "Created", className: "hidden sm:table-cell" }]}>
            {rows.map((m) => {
              const st = STATUS[m.status] ?? { label: m.status, color: "gray" as const };
              return (
                <tr key={m.id}>
                  <Td className="max-w-xl">
                    <CellText primary={m.subject} secondary={<span className="md:hidden">{m.toAddress}</span>} />
                    {m.lastError ? <div className="mt-1 text-xs text-red-700">{m.lastError}</div> : null}
                  </Td>
                  <Td className="hidden text-slate-600 md:table-cell">{m.toAddress}</Td>
                  <Td>
                    <Badge color={st.color} dot>{st.label}</Badge>
                    {m.sentAt ? <div className="mt-0.5 text-xs text-slate-500">{fmtTimestamp(m.sentAt)}</div> : null}
                  </Td>
                  <Td className="hidden whitespace-nowrap text-slate-600 sm:table-cell">{fmtTimestamp(m.createdAt)}</Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </>
  );
}
