import { describe, expect, it, vi } from 'vitest';
import {
  NominatimGeocoder,
  NtfyNotifier,
  WebhookNotifier,
  validateOutboundUrl,
} from '../src/index.js';

describe('validateOutboundUrl (SSRF protection)', () => {
  it('allows valid public HTTPS URLs', () => {
    expect(validateOutboundUrl('https://hooks.example.com/abc').hostname).toBe('hooks.example.com');
    expect(validateOutboundUrl('https://hooks.example.com/abc?token=1').search).toBe('?token=1');
    expect(validateOutboundUrl('https://ntfy.sh', { allowQuery: false }).origin).toBe(
      'https://ntfy.sh',
    );
  });

  it.each([
    'http://hooks.example.com/abc',
    'ftp://hooks.example.com/abc',
    'https://user:pass@hooks.example.com/abc',
    'https://hooks.example.com/abc#frag',
    'https://localhost/hook',
    'https://sub.localhost/hook',
    'https://printer.local/hook',
    'https://metadata.internal/hook',
    'https://127.0.0.1/hook',
    'https://127.0.0.2/hook',
    'https://169.254.169.254/latest/meta-data/',
    'https://10.0.0.1/hook',
    'https://172.16.0.1/hook',
    'https://192.168.1.1/hook',
    'https://100.64.0.1/hook',
    'https://0.0.0.0/hook',
    'https://[::1]/hook',
    'https://[fc00::1]/hook',
    'https://[fd12:3456::1]/hook',
    'https://[fe80::1]/hook',
    'https://[::ffff:127.0.0.1]/hook',
    'https://192.0.0.1/hook',
    'https://198.18.0.1/hook',
    'https://198.19.255.1/hook',
    'https://[100::1]/hook',
    'https://[fec0::1]/hook',
  ])('blocks unsafe URL: %s', (badUrl) => {
    expect(() => validateOutboundUrl(badUrl)).toThrow();
  });

  it('rejects query strings when allowQuery is false', () => {
    expect(() =>
      validateOutboundUrl('https://ntfy.sh/?evil=1', { allowQuery: false }),
    ).toThrow();
  });

  it('enforces SSRF checks, redirect: error, and AbortSignal in Notifiers & Geocoder', async () => {
    expect(() => new WebhookNotifier({ url: 'http://127.0.0.1/hook' })).toThrow();
    expect(() => new NtfyNotifier({ baseUrl: 'https://169.254.169.254', topic: 'car' })).toThrow();
    expect(() => new NtfyNotifier({ topic: '../evil' })).toThrow();
    expect(() => new NominatimGeocoder({ baseUrl: 'http://10.0.0.1/reverse' })).toThrow();

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 200 }));
    const webhook = new WebhookNotifier({
      url: 'https://hooks.example.com/ok',
      fetchImpl: mockFetch,
    });
    await webhook.send({ title: 'T', body: 'B', severity: 'info' });
    const [, init] = mockFetch.mock.calls[0]!;
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('blocks NAT64 (64:ff9b::), 6to4 (2002::), and IPv4-compatible IPv6 prefixes', () => {
    expect(() => validateOutboundUrl('https://[64:ff9b::127.0.0.1]/')).toThrow();
    expect(() => validateOutboundUrl('https://[2002:7f00:1::]/')).toThrow();
    expect(() => validateOutboundUrl('https://[::7f00:1]/')).toThrow();
  });
});
