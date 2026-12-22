import { describe, expect, it } from 'vitest';
import { errorForLog, redactVins } from '../src/index.js';

// Made up, and split so the leak check does not take it for a real one
const VIN = 'YV1TEST00' + 'X1234567';

describe('VIN redaction', () => {
  it('removes VINs from URLs, vehicle ids and JSON', () => {
    expect(redactVins(`GET https://api.example.com/vehicles/${VIN}/doors failed`)).toBe(
      'GET https://api.example.com/vehicles/[VIN]/doors failed',
    );
    expect(redactVins(`volvo-${VIN}: {"vin":"${VIN}"}`)).toBe('volvo-[VIN]: {"vin":"[VIN]"}');
  });

  it('removes VINs written in lower or mixed case', () => {
    expect(redactVins(`GET /vehicles/${VIN.toLowerCase()}/state failed`)).toBe('GET /vehicles/[VIN]/state failed');
    expect(redactVins(`car ${VIN.slice(0, 9).toLowerCase()}${VIN.slice(9)}`)).toBe('car [VIN]');
  });

  it('keeps numeric vehicle ids and longer identifiers', () => {
    const text = 'tesla-14925799771238890 request 0A1B2C3D4E5F60718293A4B5C6D7E8F9';
    expect(redactVins(text)).toBe(text);
  });

  it('cleans the message and stack of errors', () => {
    const log = errorForLog(new Error(`Volvo GET /vehicles/${VIN}/state failed (500)`));
    expect(log).toContain('/vehicles/[VIN]/state failed (500)');
    expect(log).not.toContain(VIN);
  });

  it('keeps the cause of an error', () => {
    const log = errorForLog(new Error('fetch failed', { cause: new Error(`no route to ${VIN}`) }));
    expect(log).toContain('fetch failed');
    expect(log).toContain('no route to [VIN]');
    expect(errorForLog(undefined)).toBe('undefined');
  });
});
