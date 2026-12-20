import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  buildTotpUri,
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpSecret,
  hashRecoveryCode,
  verifyRecoveryCode,
  verifyTotpCode,
  verifyTotpCodeWithStep,
} from '../src/index.js';

describe('RFC 6238 TOTP & Recovery Codes', () => {
  // RFC 6238 Appendix B SHA-1 test seed: ASCII "12345678901234567890"
  const RFC_SECRET_B32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

  it('encodes and decodes Base32 cleanly', () => {
    const raw = new TextEncoder().encode('12345678901234567890');
    expect(base32Encode(raw)).toBe(RFC_SECRET_B32);
    expect(new TextDecoder().decode(base32Decode(RFC_SECRET_B32))).toBe('12345678901234567890');
  });

  it('matches official RFC 6238 SHA-1 test vectors (8-digit & 6-digit)', async () => {
    expect(await generateTotpCode(RFC_SECRET_B32, 59_000, 30, 8)).toBe('94287082');
    expect(await generateTotpCode(RFC_SECRET_B32, 1_111_111_109_000, 30, 8)).toBe('07081804');
    expect(await generateTotpCode(RFC_SECRET_B32, 1_234_567_890_000, 30, 8)).toBe('89005924');
    expect(await generateTotpCode(RFC_SECRET_B32, 2_000_000_000_000, 30, 8)).toBe('69279037');

    // 6-digit default is the last 6 digits of the 8-digit code
    expect(await generateTotpCode(RFC_SECRET_B32, 59_000)).toBe('287082');
  });

  it('generates secrets, builds otpauth URI, and verifies codes within ±1 step window', async () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);

    const uri = buildTotpUri({
      secret,
      accountName: 'sara@example.com',
      issuer: 'OpenTelematics',
    });
    expect(uri).toContain('otpauth://totp/OpenTelematics:sara%40example.com?');
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain('issuer=OpenTelematics');
    expect(uri).toContain('digits=6');
    expect(uri).toContain('period=30');

    const now = 1_700_000_015_000; // mid-step
    const currentCode = await generateTotpCode(secret, now);
    const prevCode = await generateTotpCode(secret, now - 30_000);
    const nextCode = await generateTotpCode(secret, now + 30_000);
    const tooOldCode = await generateTotpCode(secret, now - 90_000);

    expect(await verifyTotpCode(secret, currentCode, { timestampMs: now })).toBe(true);
    expect(await verifyTotpCode(secret, prevCode, { timestampMs: now, window: 1 })).toBe(true);
    expect(await verifyTotpCode(secret, nextCode, { timestampMs: now, window: 1 })).toBe(true);
    expect(await verifyTotpCode(secret, tooOldCode, { timestampMs: now, window: 1 })).toBe(false);
    expect(await verifyTotpCode(secret, 'not-a-code', { timestampMs: now })).toBe(false);

    const stepResult = await verifyTotpCodeWithStep(secret, currentCode, { timestampMs: now });
    expect(stepResult.valid).toBe(true);
    expect(stepResult.matchedStep).toBe(Math.floor(now / 1000 / 30));

    const badStepResult = await verifyTotpCodeWithStep(secret, '000000', {
      timestampMs: now,
      window: 0,
    });
    if (currentCode !== '000000') {
      expect(badStepResult).toEqual({ valid: false, matchedStep: null });
    }
  });

  it('generates, hashes, and verifies 16-char (80-bit) one-time recovery codes', async () => {
    const codes = generateRecoveryCodes(8);
    expect(codes).toHaveLength(8);
    for (const c of codes) {
      expect(c).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    }

    const hashes = await Promise.all(codes.map((c) => hashRecoveryCode(c)));
    const target = codes[3]!;

    // Case-insensitive and dash-insensitive verification
    const match = await verifyRecoveryCode(target.toLowerCase().replace('-', ''), hashes);
    expect(match.valid).toBe(true);
    expect(match.matchedIndex).toBe(3);

    const miss = await verifyRecoveryCode('ZZZZ-ZZZZ', hashes);
    expect(miss.valid).toBe(false);
    expect(miss.matchedIndex).toBe(-1);
  });
});
