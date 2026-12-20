/**
 * Web-standard ECDSA/ECDH P-256 keypair utilities for Tesla Fleet API
 * virtual key registration (`/.well-known/appspecific/com.tesla.3p.public-key.pem`)
 * and Vehicle Command Protocol signing.
 */

export const WELL_KNOWN_PUBLIC_KEY_PATH =
  '/.well-known/appspecific/com.tesla.3p.public-key.pem';

export interface TeslaKeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
  privateKeyJwk: JsonWebKey;
  publicKeyRawHex: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function wrapPem(label: string, derBytes: Uint8Array): string {
  const b64 = bytesToBase64(derBytes);
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 64) {
    lines.push(b64.slice(i, i + 64));
  }
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

function stripPem(pem: string): Uint8Array {
  const stripped = pem
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, '')
    .replace(/-----END [A-Z0-9 ]+-----/g, '')
    .replace(/\s+/g, '');
  return base64ToBytes(stripped);
}

/**
 * Generates an extractable ECDSA P-256 keypair and exports:
 * - SPKI PEM public key (ready to host at `/.well-known/appspecific/com.tesla.3p.public-key.pem`)
 * - PKCS#8 PEM private key
 * - JWK private key (compact, ideal for encrypted storage)
 * - Uncompressed raw public key hex (65 bytes, `04 || X || Y`)
 */
export async function generateTeslaKeyPair(): Promise<TeslaKeyPair> {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );

  const [publicKeyPem, privateKeyPem, privateKeyJwk, rawPub] = await Promise.all([
    exportPublicKeyToPem(keyPair.publicKey),
    exportPrivateKeyToPem(keyPair.privateKey),
    exportPrivateKeyToJwk(keyPair.privateKey),
    crypto.subtle.exportKey('raw', keyPair.publicKey),
  ]);

  return {
    publicKeyPem,
    privateKeyPem,
    privateKeyJwk,
    publicKeyRawHex: bytesToHex(new Uint8Array(rawPub)),
  };
}

export async function exportPublicKeyToPem(publicKey: CryptoKey): Promise<string> {
  const spki = await crypto.subtle.exportKey('spki', publicKey);
  return wrapPem('PUBLIC KEY', new Uint8Array(spki));
}

export async function exportPrivateKeyToPem(privateKey: CryptoKey): Promise<string> {
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', privateKey);
  return wrapPem('PRIVATE KEY', new Uint8Array(pkcs8));
}

export async function exportPrivateKeyToJwk(privateKey: CryptoKey): Promise<JsonWebKey> {
  return crypto.subtle.exportKey('jwk', privateKey);
}

export async function importPrivateKeyFromJwk(
  jwk: JsonWebKey,
  mode: 'ecdsa' | 'ecdh' = 'ecdsa',
): Promise<CryptoKey> {
  // Strip key_ops so WebCrypto accepts importing the same P-256 JWK for either ECDSA or ECDH.
  const { key_ops: _ignored, ...cleanJwk } = jwk;
  if (mode === 'ecdh') {
    return crypto.subtle.importKey(
      'jwk',
      cleanJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits'],
    );
  }
  return crypto.subtle.importKey(
    'jwk',
    cleanJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign'],
  );
}

export async function importPrivateKeyFromPem(
  pem: string,
  mode: 'ecdsa' | 'ecdh' = 'ecdsa',
): Promise<CryptoKey> {
  const der = stripPem(pem);
  if (mode === 'ecdh') {
    return crypto.subtle.importKey(
      'pkcs8',
      toArrayBuffer(der),
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits'],
    );
  }
  return crypto.subtle.importKey(
    'pkcs8',
    toArrayBuffer(der),
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign'],
  );
}

export async function importPublicKeyFromPem(
  pem: string,
  mode: 'ecdsa' | 'ecdh' = 'ecdsa',
): Promise<CryptoKey> {
  const der = stripPem(pem);
  if (mode === 'ecdh') {
    return crypto.subtle.importKey(
      'spki',
      toArrayBuffer(der),
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      [],
    );
  }
  return crypto.subtle.importKey(
    'spki',
    toArrayBuffer(der),
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['verify'],
  );
}

export async function importPublicKeyFromRaw(
  rawBytes: Uint8Array,
  mode: 'ecdsa' | 'ecdh' = 'ecdh',
): Promise<CryptoKey> {
  if (mode === 'ecdh') {
    return crypto.subtle.importKey(
      'raw',
      toArrayBuffer(rawBytes),
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      [],
    );
  }
  return crypto.subtle.importKey(
    'raw',
    toArrayBuffer(rawBytes),
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['verify'],
  );
}

export async function exportPublicKeyRaw(publicKey: CryptoKey): Promise<Uint8Array> {
  const raw = await crypto.subtle.exportKey('raw', publicKey);
  return new Uint8Array(raw);
}
