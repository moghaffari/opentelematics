/**
 * Smartcar OAuth 2.0 helpers (strictly READ-ONLY scopes).
 * Uses ONLY Web-standard APIs (`URL`, `URLSearchParams`, `btoa`, `fetch`).
 */

export type SmartcarReadOnlyScope =
  | 'read_vehicle_info'
  | 'read_vin'
  | 'read_battery'
  | 'read_charge'
  | 'read_odometer'
  | 'read_location'
  | 'read_tires';

export const DEFAULT_SMARTCAR_SCOPES: readonly SmartcarReadOnlyScope[] = [
  'read_vehicle_info',
  'read_battery',
  'read_charge',
  'read_odometer',
  'read_location',
  'read_tires',
];

const ALLOWED_SMARTCAR_SCOPE_SET = new Set<string>([...DEFAULT_SMARTCAR_SCOPES, 'read_vin']);

export const SMARTCAR_CONNECT_URL = 'https://connect.smartcar.com/oauth/authorize';
export const SMARTCAR_TOKEN_URL = 'https://auth.smartcar.com/oauth/token';

export interface SmartcarAuthorizeUrlParams {
  clientId: string;
  redirectUri: string;
  state: string;
  scopes?: readonly SmartcarReadOnlyScope[];
  mode?: 'live' | 'test';
  singleSelect?: boolean;
  codeChallenge?: string;
}

export interface SmartcarTokenExchangeParams {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  codeVerifier?: string;
}

export interface SmartcarRefreshTokenParams {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export interface SmartcarTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
}

/**
 * Builds the Smartcar Connect OAuth 2.0 authorization URL with strictly read-only scopes.
 */
export function buildSmartcarAuthorizeUrl(params: SmartcarAuthorizeUrlParams): string {
  const rawScopes =
    params.scopes && params.scopes.length > 0 ? params.scopes : DEFAULT_SMARTCAR_SCOPES;
  const scopes = rawScopes.filter((s) => ALLOWED_SMARTCAR_SCOPE_SET.has(s));
  if (scopes.length === 0) {
    throw new Error('At least one valid read-only Smartcar scope is required');
  }

  const url = new URL(SMARTCAR_CONNECT_URL);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', scopes.join(' '));
  url.searchParams.set('state', params.state);
  url.searchParams.set('mode', params.mode ?? 'live');
  if (params.singleSelect !== undefined) {
    url.searchParams.set('single_select', String(params.singleSelect));
  }
  if (params.codeChallenge) {
    url.searchParams.set('code_challenge', params.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
  }
  return url.toString();
}

/**
 * Exchanges a Smartcar OAuth authorization code for access and refresh tokens.
 */
export async function exchangeSmartcarCode(
  params: SmartcarTokenExchangeParams,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<SmartcarTokenResponse> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
  });
  if (params.codeVerifier) {
    body.set('code_verifier', params.codeVerifier);
  }

  const credentials = btoa(`${params.clientId}:${params.clientSecret}`);
  const res = await fetchImpl(SMARTCAR_TOKEN_URL, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
  });

  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 512);
    throw new Error(`Smartcar OAuth token exchange failed (${res.status}): ${errText}`);
  }

  return (await res.json()) as SmartcarTokenResponse;
}

/**
 * Refreshes an expired Smartcar access token using a refresh token.
 */
export async function refreshSmartcarToken(
  params: SmartcarRefreshTokenParams,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<SmartcarTokenResponse> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: params.refreshToken,
  });

  const credentials = btoa(`${params.clientId}:${params.clientSecret}`);
  const res = await fetchImpl(SMARTCAR_TOKEN_URL, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
  });

  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 512);
    throw new Error(`Smartcar OAuth token refresh failed (${res.status}): ${errText}`);
  }

  return (await res.json()) as SmartcarTokenResponse;
}
