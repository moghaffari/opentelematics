export type TeslaRegion = 'na' | 'eu' | 'cn';

export interface TeslaAuthEndpoints {
  authorizeUrl: string;
  tokenUrl: string;
}

export const TESLA_REGION_BASE_URLS: Record<TeslaRegion, string> = {
  na: 'https://fleet-api.prd.na.vn.cloud.tesla.com',
  eu: 'https://fleet-api.prd.eu.vn.cloud.tesla.com',
  cn: 'https://fleet-api.prd.cn.vn.cloud.tesla.cn',
};

export const TESLA_AUTH_ENDPOINTS: Record<TeslaRegion, TeslaAuthEndpoints> = {
  na: {
    authorizeUrl: 'https://auth.tesla.com/oauth2/v3/authorize',
    tokenUrl: 'https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token',
  },
  eu: {
    authorizeUrl: 'https://auth.tesla.com/oauth2/v3/authorize',
    tokenUrl: 'https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token',
  },
  cn: {
    authorizeUrl: 'https://auth.tesla.cn/oauth2/v3/authorize',
    tokenUrl: 'https://fleet-auth.prd.vn.cloud.tesla.cn/oauth2/v3/token',
  },
};

const EU_COUNTRY_CODES = new Set([
  'AT', 'BE', 'BG', 'CH', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR',
  'GB', 'GR', 'HR', 'HU', 'IE', 'IL', 'IS', 'IT', 'JO', 'LI', 'LT', 'LU',
  'LV', 'MT', 'NL', 'NO', 'PL', 'PT', 'QA', 'RO', 'SE', 'SI', 'SK', 'TR',
  'AE', 'UK',
]);

export function getRegionBaseUrl(region: TeslaRegion): string {
  return TESLA_REGION_BASE_URLS[region];
}

export function getAuthEndpoints(region: TeslaRegion): TeslaAuthEndpoints {
  return TESLA_AUTH_ENDPOINTS[region];
}

export function detectRegionFromCountry(countryCode: string): TeslaRegion {
  const code = countryCode.trim().toUpperCase();
  if (code === 'CN') return 'cn';
  if (EU_COUNTRY_CODES.has(code)) return 'eu';
  return 'na';
}

export function detectRegionFromUrl(url: string): TeslaRegion | null {
  const lower = url.toLowerCase();
  if (lower.includes('.eu.vn.cloud.tesla.com')) return 'eu';
  if (lower.includes('.cn.vn.cloud.tesla.cn')) return 'cn';
  if (lower.includes('.na.vn.cloud.tesla.com')) return 'na';
  return null;
}

/**
 * Extracts a target Tesla region from an HTTP 421 Misdirected Request response
 * or error body returned by the Fleet API when querying the wrong regional endpoint.
 */
export function detectRegionFromErrorBody(bodyText: string): TeslaRegion | null {
  const fromUrl = detectRegionFromUrl(bodyText);
  if (fromUrl) return fromUrl;

  const lower = bodyText.toLowerCase();
  if (lower.includes('region "eu"') || lower.includes('region eu')) return 'eu';
  if (lower.includes('region "cn"') || lower.includes('region cn')) return 'cn';
  if (lower.includes('region "na"') || lower.includes('region na')) return 'na';
  return null;
}

interface TeslaRegionResponse {
  response?: {
    region?: string;
    fleet_api_base_url?: string;
  };
}

/**
 * Auto-detects the account's Tesla Fleet API region by calling `/api/1/users/region`.
 * Handles HTTP 421 redirects cleanly and falls back to `preferredRegion` on ambiguity.
 */
export async function autoDetectRegion(
  accessToken: string,
  fetchImpl: typeof fetch = globalThis.fetch,
  preferredRegion: TeslaRegion = 'na',
): Promise<TeslaRegion> {
  const baseUrl = getRegionBaseUrl(preferredRegion);
  const res = await fetchImpl(`${baseUrl}/api/1/users/region`, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 421) {
    const bodyText = (await res.text().catch(() => '')).slice(0, 512);
    const redirected = detectRegionFromErrorBody(bodyText);
    if (redirected) return redirected;
    throw new Error(`Tesla Fleet API returned 421 Misdirected Request: ${bodyText}`);
  }

  if (!res.ok) {
    const bodyText = (await res.text().catch(() => '')).slice(0, 512);
    throw new Error(`Failed to detect Tesla region (${res.status}): ${bodyText}`);
  }

  const data = (await res.json()) as TeslaRegionResponse;
  const fromUrl = data.response?.fleet_api_base_url
    ? detectRegionFromUrl(data.response.fleet_api_base_url)
    : null;
  if (fromUrl) return fromUrl;

  const regionStr = data.response?.region?.toLowerCase();
  if (regionStr === 'na' || regionStr === 'eu' || regionStr === 'cn') {
    return regionStr;
  }

  return preferredRegion;
}
