import { redactVins } from '@opentelematics/core';

export const MAX_TEXT_LENGTH = 200;

// C0 and C1 controls, line and paragraph separators, and bidi controls.
const UNSAFE_CHARS = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

// Internal ids are UUIDs; one typed into a note must not reach an answer.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Free text made safe for an answer: one line, no VINs or UUIDs, at most 200 characters. */
export function cleanText(s: string | null | undefined): string | null {
  if (s == null) return null;
  const oneLine = redactVins(s.replace(/\r\n|[\r\n]/g, ' ').replace(UNSAFE_CHARS, '').replace(UUID, '[id]'))
    .replace(/\s+/g, ' ')
    .trim();
  if (!oneLine) return null;
  return Array.from(oneLine).slice(0, MAX_TEXT_LENGTH).join('');
}
