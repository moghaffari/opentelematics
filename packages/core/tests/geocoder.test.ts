import { describe, expect, it, vi } from 'vitest';
import { NominatimGeocoder } from '../src/index.js';

describe('NominatimGeocoder', () => {
  it('reverse geocodes coordinates and caches by 4-decimal-place bucket', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          display_name: '1600 Amphitheatre Parkway, Mountain View, CA, USA',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const geocoder = new NominatimGeocoder({
      userAgent: 'OpenTelematics-Test/1.0',
      fetchImpl: mockFetch,
    });

    const addr1 = await geocoder.reverseGeocode(37.42201, -122.08401);
    expect(addr1).toBe('1600 Amphitheatre Parkway, Mountain View, CA, USA');
    expect(mockFetch).toHaveBeenCalledTimes(1);

    const [calledUrl, init] = mockFetch.mock.calls[0]!;
    expect(String(calledUrl)).toContain('https://nominatim.openstreetmap.org/reverse');
    expect(String(calledUrl)).toContain('format=jsonv2');
    expect((init?.headers as Record<string, string>)['User-Agent']).toBe(
      'OpenTelematics-Test/1.0',
    );

    // Same 4-decimal-place bucket (37.4220, -122.0840) -> served from cache
    const addr2 = await geocoder.reverseGeocode(37.42204, -122.08404);
    expect(addr2).toBe('1600 Amphitheatre Parkway, Mountain View, CA, USA');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(geocoder.cacheSize).toBe(1);
  });

  it('returns null gracefully on non-OK HTTP response or network failure', async () => {
    const failFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('rate limited', { status: 429 }));
    const geocoder = new NominatimGeocoder({ fetchImpl: failFetch });
    expect(await geocoder.reverseGeocode(37.7749, -122.4194)).toBeNull();
  });
});
