export const MAX_ANSWER_BYTES = 8192;

const encoder = new TextEncoder();
const byteLength = (s: string): number => encoder.encode(s).length;

/**
 * The answer as JSON of at most 8 KB. Items are dropped from the end to fit,
 * and the answer then says `truncated: true`.
 */
export function serializeAnswer(answer: { items?: unknown[] } & Record<string, unknown>): string {
  const full = JSON.stringify(answer);
  if (byteLength(full) <= MAX_ANSWER_BYTES || !Array.isArray(answer.items)) return full;
  const items = answer.items;
  const withCount = (n: number): string =>
    JSON.stringify({ ...answer, items: items.slice(0, n), truncated: true });
  let lo = 0;
  let hi = items.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (byteLength(withCount(mid)) <= MAX_ANSWER_BYTES) lo = mid;
    else hi = mid - 1;
  }
  return withCount(lo);
}
