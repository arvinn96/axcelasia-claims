import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { claims, jobCodes, type Claim, type JobCode, type User } from "@/db/schema";
import { audit } from "@/lib/audit";
import { jobPhase, membershipRole } from "@/lib/jobcodes";
import { nextClaimNo } from "@/lib/numbering";
import { canEditClaim } from "./access";
import { parseTarget } from "./inbox";

export type Resolved = {
  ok: true;
  /** The existing claim, or null when a new one will be started by create(). */
  claim: Claim | null;
  job: JobCode | null;
  benefit: boolean;
  /** Start the new draft (only call when everything else has been checked). */
  create: () => Promise<Claim>;
};

/** Turn the value of the "Add to a claim" select into a claim the user may add lines to, or a plan to start a new draft. */
export async function resolveTarget(db: DB, user: User, value: string): Promise<Resolved | { ok: false; error: string }> {
  const t = parseTarget(value);
  if (!t) return { ok: false, error: "Choose a claim to add this document to." };
  const none = async (): Promise<Claim> => {
    throw new Error("Claim already exists");
  };

  if (t.type === "claim") {
    const [claim] = await db.select().from(claims).where(eq(claims.id, t.claimId));
    if (!claim || !(await canEditClaim(db, user, claim))) return { ok: false, error: "You cannot add to that claim. Choose one of your draft or returned claims." };
    const [job] = claim.jobCodeId ? await db.select().from(jobCodes).where(eq(jobCodes.id, claim.jobCodeId)) : [];
    return { ok: true, claim, job: job ?? null, benefit: claim.jobCodeId === null, create: none };
  }

  if (t.type === "new-benefit") {
    return {
      ok: true,
      claim: null,
      job: null,
      benefit: true,
      create: async () => {
        const [c] = await db.insert(claims).values({ claimNo: await nextClaimNo(db), claimantId: user.id, jobCodeId: null, title: "Staff benefit claim", status: "draft" }).returning();
        await audit(db, user.id, "claim", c.id, "create", undefined, { claimNo: c.claimNo, claimantId: user.id, jobCodeId: null, from: "inbox" });
        return c;
      },
    };
  }

  const [job] = await db.select().from(jobCodes).where(eq(jobCodes.id, t.jobCodeId));
  if (!job || !(await membershipRole(db, user.id, job.id))) return { ok: false, error: "That job code is not one of your job codes." };
  const phase = jobPhase(job);
  if (phase !== "active" && phase !== "buffer") return { ok: false, error: `Job code ${job.code} is not open for claims (${phase.replace("_", " ")}).` };
  return {
    ok: true,
    claim: null,
    job,
    benefit: false,
    create: async () => {
      const [c] = await db.insert(claims).values({ claimNo: await nextClaimNo(db), claimantId: user.id, jobCodeId: job.id, title: null, status: "draft" }).returning();
      await audit(db, user.id, "claim", c.id, "create", undefined, { claimNo: c.claimNo, claimantId: user.id, jobCodeId: job.id, from: "inbox" });
      return c;
    },
  };
}

export const isChargeableJob = (job: JobCode | null) => !!job && job.billable && job.billingBasis !== "not_billable";
