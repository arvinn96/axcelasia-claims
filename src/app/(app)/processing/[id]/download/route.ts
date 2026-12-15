import { eq, isNull, and } from "drizzle-orm";
import { getDb } from "@/db";
import { payrollRuns } from "@/db/schema";
import { requirePayroll } from "@/lib/auth";
import { nowTimestamp } from "@/lib/dates";
import { audit } from "@/lib/audit";
import { inTx, parseId } from "@/lib/finance/common";
import { canManagePayrollRun, payrollCsv, payrollRef } from "@/lib/finance/payroll";
import { csvResponse } from "@/lib/finance/csv";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requirePayroll();
  const id = parseId((await params).id);
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin && (!host || !["http://" + host, "https://" + host].includes(origin))) return new Response("Invalid request origin.", { status: 403 });
  if (!id) return new Response("Payment run not found.", { status: 404 });
  const run = await inTx(await getDb(), async (tx) => {
    const [r] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, id)).for("update");
    if (!r || r.voidedAt || !canManagePayrollRun(r, user)) return null;
    const downloadedAt = nowTimestamp();
    await tx.update(payrollRuns).set({ downloadedAt }).where(and(eq(payrollRuns.id, id), isNull(payrollRuns.downloadedAt)));
    await audit(tx, user.id, "payroll_run", id, "download", undefined, { downloadedAt });
    return r;
  });
  if (!run) return new Response("Payment run not found.", { status: 404 });
  const response = csvResponse(`${payrollRef(run.id)}.csv`, payrollCsv(run));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
