"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { approvals, claims } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { audit, notify } from "@/lib/audit";
import { CONFLICT_MESSAGE, UserError, errorUrl, inTx, parseId, str } from "@/lib/finance/common";
import { nowTimestamp } from "@/lib/finance/now";

const back = "/processing";

function refreshPaymentViews() {
  revalidatePath(back);
  revalidatePath("/finance/gl-export");
  revalidatePath("/");
  revalidatePath("/claims");
  revalidatePath("/claims/[id]", "page");
}

export async function undoProcessed(formData: FormData) {
  const user = await requireAdmin();
  try {
    const id = parseId(formData.get("claimId"));
    if (!id) throw new UserError("That claim does not exist.");
    const reason = str(formData, "reason");
    if (!reason) throw new UserError("Please give a reason for undoing.");
    const db = await getDb();
    const [c] = await db.select().from(claims).where(eq(claims.id, id));
    if (!c || c.status !== "processed") throw new UserError("That claim is not marked as paid.");
    if (c.payrollRunId) throw new UserError("Reverse the whole payment run from its payment record.");
    await inTx(db, async (tx) => {
      const changed = await tx
        .update(claims)
        .set({ status: "approved", processedAt: null, paymentRef: null, processedById: null, updatedAt: nowTimestamp() })
        .where(and(eq(claims.id, id), eq(claims.status, "processed"), isNull(claims.payrollRunId)))
        .returning({ id: claims.id });
      if (changed.length !== 1) throw new UserError(CONFLICT_MESSAGE);
      await tx.insert(approvals).values({ claimId: id, actorId: user.id, action: "unprocess", comment: reason });
      await audit(tx, user.id, "claim", id, "unprocess", { status: "processed", processedAt: c.processedAt, paymentRef: c.paymentRef }, { status: "approved", reason });
      await notify(tx, c.claimantId, `The payment status of ${c.claimNo} was reversed and it is waiting for payment again. Reason: ${reason}`, `/claims/${id}`);
    });
    refreshPaymentViews();
  } catch (e) {
    redirect(errorUrl(back, e));
  }
  redirect(`${back}?done=Payment+undone`);
}
