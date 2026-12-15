import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { attachments, claims } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { canViewClaim } from "@/lib/approvers";
import { readStored } from "@/lib/storage";
import { logView } from "@/lib/views";

const INLINE_SAFE = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);

/** Download an attachment. Only people allowed to see its claim (or the uploader) can open it. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return new Response("Sign in first", { status: 401 });
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return new Response("Not found", { status: 404 });
  const db = await getDb();
  const [a] = await db.select().from(attachments).where(eq(attachments.id, id));
  if (!a) return new Response("Not found", { status: 404 });
  let allowed = a.uploaderId === user.id || user.isAdmin || user.isFinance;
  if (!allowed && a.claimId) {
    const [c] = await db.select().from(claims).where(eq(claims.id, a.claimId));
    allowed = !!c && (await canViewClaim(db, user, c));
  }
  if (!allowed) return new Response("Not allowed", { status: 403 });
  await logView(db, user.id, "attachment", a.id);
  let data: Buffer;
  try {
    data = await readStored(a.filePath);
  } catch {
    return new Response("File missing", { status: 404 });
  }
  const mime = a.mime && INLINE_SAFE.has(a.mime) ? a.mime : "application/octet-stream";
  const disposition = mime === "application/octet-stream" ? "attachment" : "inline";
  const ascii = a.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "");
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": mime,
      "Content-Disposition": `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.fileName)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
      "Cache-Control": "private, no-store",
    },
  });
}
