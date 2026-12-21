import { redactVins } from '@opentelematics/core';

export const MAX_TEXT_LENGTH = 200;

// C0 and C1 controls, line and paragraph separators, and bidi controls.
// Zero-width characters too, so they cannot split a VIN.
const UNSAFE_CHARS =
  /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;

// Internal ids are UUIDs; one typed into a note must not reach an answer.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// Any run of 17+ letters and digits with a digit in it, in any case: VINs, also
// lowercase or glued to a prefix ("VIN5YJ..."). Ordinary words have no digits.
const LONG_CODE = /[A-Za-z0-9]{17,}/g;
const hideCode = (run: string): string => (/[0-9]/.test(run) ? '[id]' : run);

/** Free text made safe for an answer: one line, no VINs or UUIDs, at most 200 characters. */
export function cleanText(s: string | null | undefined): string | null {
  if (s == null) return null;
  const oneLine = redactVins(s.replace(/\r\n|[\r\n]/g, ' ').replace(UNSAFE_CHARS, '').replace(UUID, '[id]'))
    .replace(LONG_CODE, hideCode)
    .replace(/\s+/g, ' ')
    .trim();
  if (!oneLine) return null;
  return Array.from(oneLine).slice(0, MAX_TEXT_LENGTH).join('');
}
