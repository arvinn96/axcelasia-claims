function initials(value: string) {
  return value.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function jobCodePrefix(clientCode: string, clientName: string): string {
  return (initials(clientCode) + initials(clientName) + "XXX").slice(0, 3);
}

export function firstAvailableJobCode(prefix: string, usedCodes: Iterable<string>): string {
  const taken = new Set<number>();
  for (const code of usedCodes) {
    if (!code.toUpperCase().startsWith(prefix + "-")) continue;
    const suffix = code.slice(prefix.length + 1);
    if (/^\d+$/.test(suffix)) taken.add(Number(suffix));
  }
  let sequence = 1;
  while (taken.has(sequence)) sequence++;
  return `${prefix}-${String(sequence).padStart(3, "0")}`;
}
