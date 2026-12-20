/**
 * Pure Web Crypto RFC 6238 TOTP (HMAC-SHA1) and Recovery Code utilities.
 * Uses ONLY `crypto.subtle` and `crypto.getRandomValues` — zero Node or Cloudflare imports.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // excludes ambiguous 0/O/1/I

const textEncoder = new TextEncoder();

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i]!;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]!;
  }

  return output;
}

export function base32Decode(input: string): Uint8Array {
  const cleaned = input.toUpperCase().replace(/[\s=-]+/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < cleaned.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]!);
    if (idx === -1) {
      throw new Error(`Invalid Base32 character: "${cleaned[i]}"`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return new Uint8Array(bytes);
}

function constantTimeStringEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Generates a cryptographically random Base32-encoded TOTP secret (default 160 bits / 20 bytes).
 */
export function generateTotpSecret(byteLength = 20): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return base32Encode(bytes);
}

export interface TotpUriOptions {
  secret: string;
  accountName: string;
  issuer: string;
  digits?: number;
  period?: number;
}

/**
 * Builds a standard `otpauth://totp/...` provisioning URI for authenticator apps.
 */
export function buildTotpUri(options: TotpUriOptions): string {
  const digits = options.digits ?? 6;
  const period = options.period ?? 30;
  const label = `${encodeURIComponent(options.issuer)}:${encodeURIComponent(options.accountName)}`;
  const params = new URLSearchParams({
    secret: options.secret.toUpperCase().replace(/[\s=-]+/g, ''),
    issuer: options.issuer,
    algorithm: 'SHA1',
    digits: String(digits),
    period: String(period),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

async function generateHotpFromBytes(
  secretBytes: Uint8Array,
  counter: bigint,
  digits = 6,
): Promise<string> {
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  view.setBigUint64(0, counter, false); // big-endian 64-bit unsigned integer

  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(secretBytes),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  );

  const hmac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counterBuf));
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);

  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, '0');
}

/**
 * Generates an RFC 6238 TOTP code (default 6 digits, 30-second time step, HMAC-SHA1).
 */
export async function generateTotpCode(
  secret: string,
  timestampMs: number = Date.now(),
  stepSec = 30,
  digits = 6,
): Promise<string> {
  const secretBytes = base32Decode(secret);
  const counter = BigInt(Math.floor(timestampMs / 1000 / stepSec));
  return generateHotpFromBytes(secretBytes, counter, digits);
}

export interface VerifyTotpOptions {
  /** Number of 30-second steps allowed before and after current step (default 1). */
  window?: number;
  timestampMs?: number;
  stepSec?: number;
  digits?: number;
}

export interface TotpStepVerificationResult {
  valid: boolean;
  /** Matched 30-second time step counter for replay prevention, or `null` if invalid. */
  matchedStep: number | null;
}

/**
 * Verifies a user-supplied TOTP code against a Base32 secret using constant-time comparison
 * across `[counter - window, counter + window]` and returns the matched step for replay protection.
 */
export async function verifyTotpCodeWithStep(
  secret: string,
  code: string,
  options: VerifyTotpOptions = {},
): Promise<TotpStepVerificationResult> {
  const window = Math.max(0, Math.floor(options.window ?? 1));
  const timestampMs = options.timestampMs ?? Date.now();
  const stepSec = options.stepSec ?? 30;
  const digits = options.digits ?? 6;

  const normalizedCode = code.replace(/\s+/g, '');
  if (!/^\d+$/.test(normalizedCode) || normalizedCode.length !== digits) {
    return { valid: false, matchedStep: null };
  }

  let secretBytes: Uint8Array;
  try {
    secretBytes = base32Decode(secret);
  } catch {
    return { valid: false, matchedStep: null };
  }

  const baseCounter = BigInt(Math.floor(timestampMs / 1000 / stepSec));
  let matchedStep: number | null = null;

  for (let delta = -window; delta <= window; delta += 1) {
    const candidateCounter = baseCounter + BigInt(delta);
    if (candidateCounter < 0n) continue;
    const expected = await generateHotpFromBytes(secretBytes, candidateCounter, digits);
    if (constantTimeStringEqual(normalizedCode, expected)) {
      matchedStep = Number(candidateCounter);
    }
  }

  return {
    valid: matchedStep !== null,
    matchedStep,
  };
}

/**
 * Verifies a user-supplied TOTP code against a Base32 secret using constant-time comparison
 * across `[counter - window, counter + window]`.
 */
export async function verifyTotpCode(
  secret: string,
  code: string,
  options: VerifyTotpOptions = {},
): Promise<boolean> {
  const result = await verifyTotpCodeWithStep(secret, code, options);
  return result.valid;
}

/**
 * Generates human-readable one-time MFA recovery codes (16 chars / 80 bits: `XXXX-XXXX-XXXX-XXXX`).
 */
export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const random = crypto.getRandomValues(new Uint8Array(16));
    let raw = '';
    for (let j = 0; j < 16; j += 1) {
      raw += RECOVERY_ALPHABET[random[j]! % RECOVERY_ALPHABET.length]!;
    }
    codes.push(
      `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`,
    );
  }
  return codes;
}

function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[\s-]+/g, '');
}

/**
 * Hashes a recovery code using SHA-256 (hex-encoded).
 */
export async function hashRecoveryCode(code: string): Promise<string> {
  const normalized = normalizeRecoveryCode(code);
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(normalized));
  return bytesToHex(new Uint8Array(digest));
}

export interface RecoveryCodeVerificationResult {
  valid: boolean;
  /** Index in `storedHashes` that matched (so the caller can remove/consume it), or `-1`. */
  matchedIndex: number;
}

/**
 * Verifies a recovery code against stored SHA-256 hashes using constant-time comparison.
 */
export async function verifyRecoveryCode(
  code: string,
  storedHashes: readonly string[],
): Promise<RecoveryCodeVerificationResult> {
  const candidateHash = await hashRecoveryCode(code);
  let matchedIndex = -1;

  for (let i = 0; i < storedHashes.length; i += 1) {
    if (constantTimeStringEqual(candidateHash, storedHashes[i]!)) {
      matchedIndex = i;
    }
  }

  return {
    valid: matchedIndex !== -1,
    matchedIndex,
  };
}
