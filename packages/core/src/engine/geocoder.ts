/**
 * Pluggable Reverse Geocoder (OpenStreetMap Nominatim default).
 * Uses ONLY Web-standard APIs (`fetch`, `URL`) — zero Node or Cloudflare imports.
 */

import { validateOutboundUrl } from '../security/url-validator.js';

export interface ReverseGeocoder {
  reverseGeocode(lat: number, lon: number): Promise<string | null>;
}

export interface NominatimGeocoderOptions {
  /** Base reverse endpoint URL (default: `https://nominatim.openstreetmap.org/reverse`). */
  baseUrl?: string;
  /** Descriptive User-Agent required by OSM Nominatim usage policy. */
  userAgent?: string;
  /** Maximum in-memory coordinate-bucket cache entries (default: 500). */
  maxCacheEntries?: number;
  /** Injectable `fetch` implementation for testing. */
  fetchImpl?: typeof fetch;
}

interface NominatimResponse {
  display_name?: string;
  address?: {
    house_number?: string;
    road?: string;
    city?: string;
    town?: string;
    village?: string;
    state?: string;
    country?: string;
  };
}

/**
 * OpenStreetMap Nominatim reverse geocoder with in-memory 4-decimal-place
 * (~11m) coordinate-bucket caching to respect OSM rate limits.
 */
export class NominatimGeocoder implements ReverseGeocoder {
  private readonly baseUrl: string;
  private readonly userAgent: string;
  private readonly maxCacheEntries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly cache = new Map<string, string | null>();

  constructor(options: NominatimGeocoderOptions = {}) {
    const rawBase = options.baseUrl ?? 'https://nominatim.openstreetmap.org/reverse';
    this.baseUrl = validateOutboundUrl(rawBase, { allowQuery: false }).toString();
    this.userAgent = options.userAgent ?? 'OpenTelematics/0.1 (self-hosted telemetry)';
    this.maxCacheEntries = Math.max(1, options.maxCacheEntries ?? 500);
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  private bucketKey(lat: number, lon: number): string {
    return `${lat.toFixed(4)},${lon.toFixed(4)}`;
  }

  async reverseGeocode(lat: number, lon: number): Promise<string | null> {
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      return null;
    }

    const key = this.bucketKey(lat, lon);
    if (this.cache.has(key)) {
      return this.cache.get(key) ?? null;
    }

    try {
      const url = validateOutboundUrl(this.baseUrl, { allowQuery: false });
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('lat', String(lat));
      url.searchParams.set('lon', String(lon));
      url.searchParams.set('zoom', '18');
      url.searchParams.set('addressdetails', '1');

      const res = await this.fetchImpl(url.toString(), {
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: {
          Accept: 'application/json',
          'User-Agent': this.userAgent,
        },
      });

      if (!res.ok) {
        return null;
      }

      const data = (await res.json()) as NominatimResponse;
      let formatted: string | null = data.display_name?.trim() || null;

      if (!formatted && data.address) {
        const a = data.address;
        const street = [a.house_number, a.road].filter(Boolean).join(' ');
        const locality = a.city ?? a.town ?? a.village;
        const parts = [street, locality, a.state, a.country].filter(Boolean);
        formatted = parts.length > 0 ? parts.join(', ') : null;
      }

      if (this.cache.size >= this.maxCacheEntries) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey !== undefined) {
          this.cache.delete(oldestKey);
        }
      }
      this.cache.set(key, formatted);
      return formatted;
    } catch {
      return null;
    }
  }

  clearCache(): void {
    this.cache.clear();
  }

  get cacheSize(): number {
    return this.cache.size;
  }
}
