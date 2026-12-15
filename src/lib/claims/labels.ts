import type { clientSites, JobCode } from "@/db/schema";

type ClientSite = typeof clientSites.$inferSelect;

/**
 * Name of a client site for text that is stored (line descriptions, check messages).
 * For a confidential job the client's name is replaced by the job's code name and the site's number.
 */
export function siteDisplayLabel(job: Pick<JobCode, "id" | "code" | "confidential" | "codeName"> | undefined, site: Pick<ClientSite, "id" | "label">, jobSites: Array<Pick<ClientSite, "id">>): string {
  if (!job?.confidential) return site.label;
  const n = [...jobSites].sort((a, b) => a.id - b.id).findIndex((s) => s.id === site.id) + 1;
  return `${job.codeName || job.code} site ${n || ""}`.trim();
}
