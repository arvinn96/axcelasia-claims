import type { BadgeColor } from "@/components/ui";
import type { JobPhase } from "@/lib/jobcodes";

/** Badge colour for a job code phase. Closed is not a problem, so it is grey rather than red. */
export const PHASE_COLOR: Record<JobPhase, BadgeColor> = { draft: "gray", not_started: "blue", active: "green", buffer: "amber", closed: "gray" };
