/** Minimum length for ENCRYPTION_KEY and SESSION_SECRET in production. */
export const MIN_SECRET_LENGTH = 32;

/**
 * Prefixes of every placeholder and demo fallback that has ever shipped in this public repo.
 * They are long enough to pass a length check but known to everyone.
 */
const PUBLIC_PLACEHOLDER_PREFIXES = [
  'change-this',
  'replace-with',
  'demo-ephemeral',
  'opentelematics-demo-ephemeral',
] as const;

/** True when `value` is long enough and is not a publicly known placeholder. */
export function isUsableProductionSecret(value: string | null | undefined): boolean {
  const secret = value?.trim().toLowerCase() ?? '';
  return (
    secret.length >= MIN_SECRET_LENGTH &&
    !PUBLIC_PLACEHOLDER_PREFIXES.some((prefix) => secret.startsWith(prefix))
  );
}

/** A warning, not an error: refusing to start would lock existing installs out of their data. */
export const SHARED_SECRET_WARNING =
  '[opentelematics] ENCRYPTION_KEY and SESSION_SECRET are the same. Give SESSION_SECRET its own random value; that only signs everyone out. Do not change ENCRYPTION_KEY, or saved car sign-ins cannot be read.';
