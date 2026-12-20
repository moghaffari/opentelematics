import { describe, expect, it } from 'vitest';
import { isUsableProductionSecret } from '../src/security/secrets.js';

describe('isUsableProductionSecret', () => {
  it('accepts a random 32-byte hex secret', () => {
    expect(
      isUsableProductionSecret('9f2c4e7ab1d05386c7e91f3a5b6d8024e1c3a597bd6f4082135c7e9ad0b4f628'),
    ).toBe(true);
  });

  it.each([undefined, '', '   ', 'too-short'])('rejects missing or short value %j', (value) => {
    expect(isUsableProductionSecret(value)).toBe(false);
  });

  it.each([
    'change-this-32-byte-encryption-key',
    'change-this-32-byte-session-secret',
    'replace-with-random-32-byte-hex-encryption-key',
    'replace-with-random-32-byte-hex-session-secret',
    'opentelematics-demo-ephemeral-encryption-key-not-for-prod',
    'demo-ephemeral-session-secret-not-for-production',
    '  CHANGE-THIS-32-byte-encryption-key ',
  ])('rejects publicly known placeholder %j', (value) => {
    expect(isUsableProductionSecret(value)).toBe(false);
  });
});
