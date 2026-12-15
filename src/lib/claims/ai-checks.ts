import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { attachments, categorySubtypes, checks, claimLines, claims, clientSites, clients, expenseCategories, jobCodes, policyRules, policyVersions, streams } from "@/db/schema";
import { fmtDate } from "@/lib/dates";
import { geminiReady, askGeminiJson } from "@/lib/google/gemini";
import { GeminiError } from "@/lib/google/gemini-parse";
import { buildChecksPrompt, parseChecksResponse, relevantSections, type CheckContext, type PolicyClause } from "@/lib/google/gemini-checks";
import { readStored } from "@/lib/storage";
import { storedReading } from "./receipt-reading";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekdayName = (d: string) => WEEKDAYS[new Date(d + "T00:00:00Z").getUTCDay()];

/**
 * AI policy-fit and job-fit checks for every line of a claim, written as checks with source "ai".
 * Never blocks and never throws: when Gemini is not set up nothing happens; when it fails the claim gets one quiet
 * amber "AI check unavailable" note. Returns what happened so the "Re-check" button can say so.
 */
export async function runAiChecks(db: DB, claimId: number): Promise<"done" | "unavailable" | "not_set_up" | "nothing"> {
  try {
    if (!(await geminiReady(db))) return "not_set_up";
    const [claim] = await db.select().from(claims).where(eq(claims.id, claimId));
    if (!claim) return "nothing";
    const lines = await db.select().from(claimLines).where(eq(claimLines.claimId, claimId)).orderBy(asc(claimLines.expenseDate), asc(claimLines.id));
    if (!lines.length) {
      await db.delete(checks).where(and(eq(checks.claimId, claimId), eq(checks.source, "ai")));
      return "nothing";
    }
    const cats = new Map((await db.select().from(expenseCategories)).map((c) => [c.id, c]));
    const subs = new Map((await db.select().from(categorySubtypes)).map((s) => [s.id, s]));
    const atts = await db.select().from(attachments).where(and(eq(attachments.claimId, claimId), eq(attachments.status, "linked")));

    // The policy version(s) in force for these lines.
    const versionIds = [...new Set(lines.map((l) => l.policyVersionId).filter((x): x is number => !!x))];
    const versions = versionIds.length ? await db.select().from(policyVersions).where(inArray(policyVersions.id, versionIds)) : [];
    const rules = versionIds.length ? await db.select().from(policyRules).where(and(inArray(policyRules.policyVersionId, versionIds), eq(policyRules.proposed, false))) : [];
    const usedCats = new Set(lines.map((l) => l.categoryId));
    const clauses: PolicyClause[] = [];
    for (const v of versions) if (v.notes?.trim()) clauses.push({ clauseRef: null, category: "General", text: v.notes.trim().slice(0, 1500) });
    for (const r of rules) {
      if (!usedCats.has(r.categoryId)) continue;
      const text = (r.sourceText ?? r.notes ?? "").trim();
      if (text || r.clauseRef) clauses.push({ clauseRef: r.clauseRef, category: cats.get(r.categoryId)?.name ?? "", text: (text || `${r.ruleType.replace(/_/g, " ")}${r.amount !== null ? ` ${r.amount}` : ""}`).slice(0, 800) });
    }

    // The uploaded policy document: text files are sent as relevant sections, a PDF is attached for Gemini to read.
    let documentExcerpt: string | null = null;
    let pdf: Buffer | undefined;
    const withFile = versions.find((v) => v.filePath);
    if (withFile?.filePath) {
      try {
        const buf = await readStored(withFile.filePath);
        const name = (withFile.fileName ?? withFile.filePath).toLowerCase();
        if (/\.pdf$/.test(name)) pdf = buf;
        else if (/\.(txt|md|csv)$/.test(name)) {
          const keywords = [...usedCats].flatMap((id) => (cats.get(id)?.name ?? "").split(/\s+/));
          documentExcerpt = relevantSections(buf.toString("utf8"), keywords);
        }
      } catch {
        /* the stored file may be missing; the clauses still go */
      }
    }

    let job: CheckContext["job"] = null;
    if (claim.jobCodeId) {
      const [j] = await db.select().from(jobCodes).where(eq(jobCodes.id, claim.jobCodeId));
      if (j) {
        const [cl] = await db.select({ name: clients.name }).from(streams).innerJoin(clients, eq(clients.id, streams.clientId)).where(eq(streams.id, j.streamId));
        const sites = await db.select().from(clientSites).where(eq(clientSites.jobCodeId, j.id));
        // Confidential jobs: no client name and no addresses leave the building.
        job = j.confidential
          ? { code: j.code, name: j.codeName ?? j.code, client: null, sites: [] }
          : { code: j.code, name: j.name, client: cl?.name ?? null, sites: sites.map((s) => `${s.label}, ${s.address}`.slice(0, 200)) };
      }
    }

    const ctx: CheckContext = {
      policyTitle: versions.length ? versions.map((v) => `${v.title} (version ${v.versionNo}, effective ${fmtDate(v.effectiveFrom)})`).join("; ") : "no published policy version found",
      clauses: clauses.slice(0, 60),
      documentExcerpt,
      job,
      lines: lines.map((l) => {
        const cat = cats.get(l.categoryId);
        return {
          lineId: l.id,
          date: l.expenseDate,
          weekday: weekdayName(l.expenseDate),
          category: cat?.name ?? "Unknown",
          subtype: l.subtypeId ? (subs.get(l.subtypeId)?.name ?? null) : null,
          amountRm: l.amountMyr,
          claimableRm: l.amountClaimable,
          quantity: cat && cat.unit !== "amount" && l.quantity != null ? `${l.quantity} ${cat.unit}` : null,
          description: l.description,
          calcNote: l.calcNote,
          receipts: atts
            .filter((a) => a.claimLineId === l.id)
            .map((a) => storedReading(a.extracted).facts)
            .filter((f): f is NonNullable<typeof f> => !!f)
            .slice(0, 3)
            .map((f) => ({ supplier: f.supplier ?? null, total: f.total ?? null, currency: f.currency ?? null, date: f.date ?? null, description: f.description ?? null })),
        };
      }),
    };

    let rows: Array<typeof checks.$inferInsert>;
    try {
      const body = await askGeminiJson(db, buildChecksPrompt(ctx), pdf);
      const parsed = parseChecksResponse(body, lines.map((l) => l.id));
      rows = [];
      for (const p of parsed) {
        if (p.policyFit) rows.push({ claimId, claimLineId: p.lineId, checkType: "policy_fit", result: p.policyFit.result, message: p.policyFit.reason, clauseRef: p.policyFit.clause, source: "ai" });
        if (p.jobFit && claim.jobCodeId) rows.push({ claimId, claimLineId: p.lineId, checkType: "job_fit", result: p.jobFit.result, message: p.jobFit.reason, clauseRef: null, source: "ai" });
      }
      if (!rows.length) throw new GeminiError("No usable answer.");
    } catch {
      rows = [{ claimId, claimLineId: null, checkType: "policy_fit", result: "amber", message: "AI check unavailable.", clauseRef: null, source: "ai" }];
    }
    await db.delete(checks).where(and(eq(checks.claimId, claimId), eq(checks.source, "ai")));
    await db.insert(checks).values(rows);
    return rows.length === 1 && rows[0].message === "AI check unavailable." ? "unavailable" : "done";
  } catch {
    return "unavailable";
  }
}
