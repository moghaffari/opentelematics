import { describe, expect, it } from 'vitest';
import {
  decryptAesGcm,
  encryptAesGcm,
  generatePersonalAccessToken,
  hashPassword,
  hashToken,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from '../src/index.js';

describe('Web Crypto security utilities', () => {
  const secret = 'super-secret-master-key-for-opentelematics-2026';

  it('round-trips AES-256-GCM encryption with unique random IVs', async () => {
    const payload = JSON.stringify({
      accessToken: 'eyJhbGciOiJSUzI1NiJ9.token',
      refreshToken: 'rt_1234567890_unicode_🚗',
      privateKeyPem: '-----BEGIN EC PRIVATE KEY-----\nMHcCAQEE\n-----END EC PRIVATE KEY-----',
    });

    const enc1 = await encryptAesGcm(payload, secret);
    const enc2 = await encryptAesGcm(payload, secret);

    expect(enc1).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(enc1).not.toBe(enc2); // fresh random IV every time

    const dec1 = await decryptAesGcm(enc1, secret);
    const dec2 = await decryptAesGcm(enc2, secret);
    expect(dec1).toBe(payload);
    expect(dec2).toBe(payload);

    // Wrong key must fail
    await expect(decryptAesGcm(enc1, 'wrong-secret-key-1234')).rejects.toThrow();

    // Tampered ciphertext must fail
    const tampered = enc1.slice(0, -4) + 'AAAA';
    await expect(decryptAesGcm(tampered, secret)).rejects.toThrow();
  });

  it('hashes and verifies passwords with PBKDF2-SHA256', async () => {
    const hash = await hashPassword('CorrectHorseBatteryStaple!', 20_000);
    expect(hash.startsWith('pbkdf2_sha256$20000$')).toBe(true);

    expect(await verifyPassword('CorrectHorseBatteryStaple!', hash)).toBe(true);
    expect(await verifyPassword('WrongPassword!', hash)).toBe(false);
    expect(await verifyPassword('anything', 'invalid-format')).toBe(false);
    expect(await verifyPassword('anything', 'pbkdf2_sha256$2000000$AAAA$BBBB')).toBe(false);
    expect(await verifyPassword('anything', 'pbkdf2_sha256$20000$!!!bad!!!$BBBB')).toBe(false);
  });

  it('signs and verifies HMAC-SHA256 session tokens with mfaVerified and expiration', async () => {
    const now = 1_700_000_000_000;
    const preMfaToken = await signSessionToken(
      { sub: 'user-1', role: 'owner', authProvider: 'google', mfaVerified: false },
      secret,
      300,
      now,
    );

    const preClaims = await verifySessionToken(preMfaToken, secret, now + 1000);
    expect(preClaims).not.toBeNull();
    expect(preClaims?.sub).toBe('user-1');
    expect(preClaims?.mfaVerified).toBe(false);

    const verifiedToken = await signSessionToken(
      { sub: 'user-1', role: 'owner', authProvider: 'google', mfaVerified: true },
      secret,
      3600,
      now,
    );
    const claims = await verifySessionToken(verifiedToken, secret, now + 1000);
    expect(claims?.mfaVerified).toBe(true);
    expect(claims?.role).toBe('owner');
    expect(typeof claims?.jti).toBe('string');
    expect(claims?.jti.length).toBeGreaterThan(10);

    // Non-HS256 header must be rejected
    const fakeHeader = btoa(JSON.stringify({ alg: 'none', typ: 'JWT' }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
    const [, bodyPart, sigPart] = verifiedToken.split('.');
    expect(await verifySessionToken(`${fakeHeader}.${bodyPart}.${sigPart}`, secret, now + 1000)).toBeNull();

    // Expired token returns null
    const expired = await verifySessionToken(verifiedToken, secret, now + 3_700_000);
    expect(expired).toBeNull();

    // Wrong secret returns null
    const wrongSecret = await verifySessionToken(verifiedToken, 'another-secret-key', now + 1000);
    expect(wrongSecret).toBeNull();
  });

  it('generates and hashes Personal Access Tokens (ot_pat_*)', async () => {
    const pat = await generatePersonalAccessToken();
    expect(pat.rawToken).toMatch(/^ot_pat_[0-9a-f]{64}$/);
    expect(pat.tokenPrefix).toBe(pat.rawToken.slice(0, 15));
    expect(pat.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashToken(pat.rawToken)).toBe(pat.tokenHash);
    expect(await hashToken('ot_pat_different')).not.toBe(pat.tokenHash);
  });
});
