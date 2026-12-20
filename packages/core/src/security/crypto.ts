/**
 * Web-standard cryptographic utilities (AES-256-GCM, PBKDF2-SHA256, HMAC-SHA256).
 * Uses ONLY `crypto.subtle` and `crypto.getRandomValues` — works identically
 * in Cloudflare Workers, browsers, and Node.js 24+.
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const AES_GCM_VERSION = 'v1';
const AES_GCM_IV_BYTES = 12;
const PBKDF2_DEFAULT_ITERATIONS = 100_000;
const PBKDF2_SALT_BYTES = 16;
const PBKDF2_HASH_BITS = 256;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  if (!secret || secret.length < 8) {
    throw new Error('Encryption secret must be at least 8 characters');
  }
  const secretHash = await crypto.subtle.digest('SHA-256', textEncoder.encode(secret));
  return crypto.subtle.importKey('raw', secretHash, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  if (!secret || secret.length < 8) {
    throw new Error('Signing secret must be at least 8 characters');
  }
  return crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

/**
 * Encrypts UTF-8 plaintext using AES-256-GCM with a random 96-bit IV.
 * Output format: `v1.<base64url(iv)>.<base64url(ciphertext+tag)>`.
 */
export async function encryptAesGcm(plaintext: string, secret: string): Promise<string> {
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    textEncoder.encode(plaintext),
  );
  return `${AES_GCM_VERSION}.${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(encrypted))}`;
}

/**
 * Decrypts a payload produced by `encryptAesGcm`.
 */
export async function decryptAesGcm(encoded: string, secret: string): Promise<string> {
  const parts = encoded.split('.');
  if (parts.length !== 3 || parts[0] !== AES_GCM_VERSION) {
    throw new Error('Invalid encrypted payload format');
  }
  const iv = base64UrlToBytes(parts[1]!);
  const ciphertext = base64UrlToBytes(parts[2]!);
  if (iv.length !== AES_GCM_IV_BYTES) {
    throw new Error('Invalid AES-GCM IV length');
  }
  const key = await deriveAesKey(secret);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(ciphertext),
  );
  return textDecoder.decode(decrypted);
}

/**
 * Hashes a password with PBKDF2-SHA256 and a random 128-bit salt.
 * Output format: `pbkdf2_sha256$<iterations>$<base64url(salt)>$<base64url(hash)>`.
 */
export async function hashPassword(
  password: string,
  iterations: number = PBKDF2_DEFAULT_ITERATIONS,
): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(PBKDF2_SALT_BYTES));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    PBKDF2_HASH_BITS,
  );
  return `pbkdf2_sha256$${iterations}$${bytesToBase64Url(salt)}$${bytesToBase64Url(new Uint8Array(derived))}`;
}

/**
 * Verifies a password against a stored PBKDF2-SHA256 hash using constant-time comparison.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') {
    return false;
  }
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) {
    return false;
  }

  try {
    const salt = base64UrlToBytes(parts[2]!);
    const expected = base64UrlToBytes(parts[3]!);
    if (salt.length === 0 || expected.length === 0) {
      return false;
    }

    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      textEncoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits'],
    );
    const derived = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: toArrayBuffer(salt), iterations, hash: 'SHA-256' },
      keyMaterial,
      expected.length * 8,
    );
    return constantTimeEqual(new Uint8Array(derived), expected);
  } catch {
    return false;
  }
}

export interface SessionPayload extends Record<string, unknown> {
  sub: string;
  email?: string;
  role?: string;
  authProvider?: string;
  /** Unique JWT ID used for server-side token revocation. */
  jti?: string;
  /**
   * Mandatory MFA gate: tokens with `mfaVerified: false` may ONLY access
   * `/api/auth/mfa/*` enrollment/verification endpoints and NEVER vehicle data.
   */
  mfaVerified: boolean;
}

export interface SessionTokenClaims extends SessionPayload {
  jti: string;
  iat: number;
  exp: number;
}

/**
 * Signs a compact HMAC-SHA256 session token (JWT-compatible HS256 format).
 * Automatically attaches a unique `jti` if not already present.
 */
export async function signSessionToken<T extends Record<string, unknown> = SessionPayload>(
  payload: T,
  secret: string,
  ttlSec = 86_400,
  nowMs: number = Date.now(),
): Promise<string> {
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + Math.max(1, Math.floor(ttlSec));
  const jti =
    typeof payload.jti === 'string' && payload.jti.length > 0
      ? payload.jti
      : crypto.randomUUID();
  const header = bytesToBase64Url(textEncoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = bytesToBase64Url(textEncoder.encode(JSON.stringify({ ...payload, jti, iat, exp })));
  const signingInput = `${header}.${body}`;

  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, textEncoder.encode(signingInput));
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

/**
 * Verifies an HMAC-SHA256 session token, asserts header (`alg === 'HS256' && typ === 'JWT'`),
 * and checks expiration. Returns the decoded claims or `null` if invalid/expired.
 */
export async function verifySessionToken<T extends Record<string, unknown> = SessionPayload>(
  token: string,
  secret: string,
  nowMs: number = Date.now(),
): Promise<(T & { jti: string; iat: number; exp: number }) | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerPart, payloadPart, sigPart] = parts;
  if (!headerPart || !payloadPart || !sigPart) return null;

  try {
    const header = JSON.parse(textDecoder.decode(base64UrlToBytes(headerPart))) as {
      alg?: unknown;
      typ?: unknown;
    };
    if (header.alg !== 'HS256' || header.typ !== 'JWT') {
      return null;
    }

    const key = await importHmacKey(secret);
    const signingInput = `${headerPart}.${payloadPart}`;
    const signature = base64UrlToBytes(sigPart);

    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      toArrayBuffer(signature),
      textEncoder.encode(signingInput),
    );
    if (!valid) return null;

    const claims = JSON.parse(textDecoder.decode(base64UrlToBytes(payloadPart))) as T & {
      jti: string;
      iat: number;
      exp: number;
    };

    const nowSec = Math.floor(nowMs / 1000);
    if (typeof claims.exp !== 'number' || claims.exp <= nowSec) {
      return null;
    }

    return claims;
  } catch {
    return null;
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Hashes a raw token string using SHA-256 (hex-encoded) via Web Crypto.
 */
export async function hashToken(rawToken: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(rawToken));
  return bytesToHex(new Uint8Array(digest));
}

export interface GeneratedPersonalAccessToken {
  rawToken: string;
  tokenPrefix: string;
  tokenHash: string;
}

/**
 * Generates a cryptographically random Personal Access Token (`ot_pat_<64 hex>`),
 * returning the one-time raw token, display prefix, and SHA-256 hash for storage.
 */
export async function generatePersonalAccessToken(): Promise<GeneratedPersonalAccessToken> {
  const randomBytes = crypto.getRandomValues(new Uint8Array(32));
  const rawToken = `ot_pat_${bytesToHex(randomBytes)}`;
  const tokenPrefix = rawToken.slice(0, 15);
  const tokenHash = await hashToken(rawToken);
  return { rawToken, tokenPrefix, tokenHash };
}
