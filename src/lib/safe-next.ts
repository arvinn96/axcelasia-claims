/** Only allow returning to a page inside this system ("/claims/5"), never to another site ("//evil.com", "https://..."). */
export function safeNext(v: unknown): string {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") && !s.includes("://") ? s : "/";
}
