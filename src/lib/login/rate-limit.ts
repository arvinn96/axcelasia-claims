/**
 * Small in-memory sliding-window counter (per server process). Used to slow down password guessing per IP
 * address and per unknown username. Railway runs one instance, so per-process is enough; with several
 * instances each keeps its own count (the per-person lockout in the database still applies everywhere).
 */
export function createLimiter({ max, windowMs, maxKeys = 10_000 }: { max: number; windowMs: number; maxKeys?: number }) {
  const hits = new Map<string, number[]>();
  const recent = (key: string, now: number) => (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  return {
    /** True when the key has reached the limit inside the window. */
    blocked(key: string, now = Date.now()): boolean {
      return recent(key, now).length >= max;
    },
    record(key: string, now = Date.now()): void {
      const list = recent(key, now);
      list.push(now);
      hits.set(key, list);
      if (hits.size > maxKeys) {
        // Drop the oldest keys so memory stays bounded.
        for (const k of hits.keys()) {
          hits.delete(k);
          if (hits.size <= maxKeys / 2) break;
        }
      }
    },
    reset(key: string): void {
      hits.delete(key);
    },
    clear(): void {
      hits.clear();
    },
  };
}
