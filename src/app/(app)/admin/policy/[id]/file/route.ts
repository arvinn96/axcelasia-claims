import { parseId } from "@/lib/finance/common";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { policyVersions } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { readStored } from "@/lib/storage";

/** Download the uploaded policy document. Administrators only. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return new Response("Sign in first", { status: 401 });
  if (!user.isAdmin) return new Response("Not allowed", { status: 403 });
  const db = await getDb();
  const [v] = await db.select().from(policyVersions).where(eq(policyVersions.id, (parseId((await ctx.params).id) ?? 0)));
  if (!v || !v.filePath) return new Response("Not found", { status: 404 });
  const data = await readStored(v.filePath);
  const name = (v.fileName ?? "policy").replace(/["\r\n]/g, "");
  return new Response(new Uint8Array(data), {
    headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `inline; filename="${name}"` },
  });
}
