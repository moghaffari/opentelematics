/** 17 characters without I, O and Q. The letter requirement spares numeric vehicle ids. */
const VIN_PATTERN = /(?<![A-Za-z0-9])(?=[0-9]*[A-Z])[A-HJ-NPR-Z0-9]{17}(?![A-Za-z0-9])/gi;

/** True when the text holds something shaped like a VIN. */
export function containsVin(text: string): boolean {
  VIN_PATTERN.lastIndex = 0;
  const found = VIN_PATTERN.test(text);
  VIN_PATTERN.lastIndex = 0;
  return found;
}

export function redactVins(text: string): string {
  return text.replace(VIN_PATTERN, '[VIN]');
}

/** Error text for logs, which people paste into public bug reports. */
export function errorForLog(err: unknown): string {
  const parts: string[] = [];
  // A cause says why, for example behind "fetch failed". The limit guards against cycles.
  for (let e: unknown = err; e != null && parts.length < 5; ) {
    parts.push(e instanceof Error ? (e.stack ?? e.message) : String(e));
    e = e instanceof Error ? e.cause : null;
  }
  return redactVins(parts.join('\nCaused by: ') || String(err));
}
