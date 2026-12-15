import { parseId } from "@/lib/finance/common";
import { getDb } from "@/db";
import { requireFinance } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { today } from "@/lib/dates";
import { logView } from "@/lib/views";
import { projectSummary } from "@/lib/finance/summary";
import { projectWorkbook } from "@/lib/finance/project-xlsx";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ jobId: string }> }) {
  const user = await requireFinance();
  const id = parseId((await ctx.params).jobId) ?? 0;
  const db = await getDb();
  const s = id > 0 ? await projectSummary(db, id) : null;
  if (!s) return new Response("Not found", { status: 404 });
  const buf = await projectWorkbook(db, user, s);
  await logView(db, user.id, "project_summary", id);
  await audit(db, user.id, "project_summary", id, "export_excel", undefined, { jobCode: s.job.code, lineCount: s.b.lines.length });
  const name = `${s.job.code} expenses ${today()}.xlsx`.replace(/[^A-Za-z0-9._ -]+/g, "-");
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
