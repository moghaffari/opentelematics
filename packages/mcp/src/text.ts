import { redactVins } from '@opentelematics/core';

export const MAX_TEXT_LENGTH = 200;
/** Stored text can be long; only this much is cleaned, which keeps CPU time small. */
const MAX_INPUT_LENGTH = 4000;

// Control and format characters: C0/C1 controls, line and paragraph separators, and every
// Unicode format character (bidi controls, zero-width characters, soft hyphen, tag
// characters...), plus the combining grapheme joiner. Invisible characters cannot split a VIN.
const UNSAFE_CHARS = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u034F\p{Cf}]/gu;

// Internal ids are UUIDs; one typed into a note must not reach an answer.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// Any run of 17+ letters and digits with a digit in it, in any case: VINs, also
// lowercase or glued to a prefix ("VIN5YJ..."). Ordinary words have no digits.
const LONG_CODE = /[A-Za-z0-9]{17,}/g;
const hideCode = (run: string): string => (/[0-9]/.test(run) ? '[id]' : run);

// Groups in any case joined by single spaces, dashes, dots or underscores, as people
// write a VIN by hand ("5YJ YGDEE0 RF000001").
const GROUPED = /(?<![A-Za-z0-9])[A-HJ-NPR-Z0-9]{2,}(?:[ \-_.][A-HJ-NPR-Z0-9]{2,})+(?![A-Za-z0-9])/gi;

/** Replaces consecutive groups that join into exactly one VIN-shaped 17-character code. */
function hideGroupedVins(run: string): string {
  const parts = run.split(/([ \-_.])/);
  const groups = parts.filter((_, i) => i % 2 === 0);
  const hidden = new Set<number>();
  for (let start = 0; start < groups.length; start++) {
    let joined = '';
    for (let end = start; end < groups.length; end++) {
      joined += groups[end];
      if (joined.length > 17) break;
      const digits = joined.replace(/\D/g, '').length;
      if (end > start && joined.length === 17 && digits >= 4 && /[A-Z]/i.test(joined)) {
        for (let k = start; k <= end; k++) hidden.add(k);
        break;
      }
    }
  }
  if (hidden.size === 0) return run;
  const out: string[] = [];
  let inVin = false;
  groups.forEach((group, g) => {
    if (hidden.has(g)) {
      if (!inVin) {
        if (g > 0) out.push(parts[2 * g - 1]!);
        out.push('[VIN]');
      }
      inVin = true;
    } else {
      if (g > 0) out.push(parts[2 * g - 1]!);
      out.push(group);
      inVin = false;
    }
  });
  return out.join('');
}

/**
 * Free text made safe for an answer: one line, no VINs or UUIDs, at most 200 characters.
 * Text is NFKC-normalised first, so full-width letters count as normal letters.
 */
export function cleanText(s: string | null | undefined): string | null {
  if (s == null) return null;
  const normal = s
    .slice(0, MAX_INPUT_LENGTH)
    .normalize('NFKC')
    .replace(/\r\n|[\r\n]/g, ' ')
    .replace(UNSAFE_CHARS, '')
    .replace(UUID, '[id]');
  const oneLine = redactVins(normal)
    .replace(GROUPED, hideGroupedVins)
    .replace(LONG_CODE, hideCode)
    .replace(/\s+/g, ' ')
    .trim();
  if (!oneLine) return null;
  return Array.from(oneLine).slice(0, MAX_TEXT_LENGTH).join('');
}
