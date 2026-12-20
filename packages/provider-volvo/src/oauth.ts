/**
 * Volvo ID OAuth 2.0 + PKCE helpers (strictly READ-ONLY EU Data Act scopes).
 * Uses ONLY Web-standard APIs (`URL`, `URLSearchParams`, `btoa`, `fetch`, `AbortSignal`).
 */

export type VolvoReadOnlyScope =
  | 'openid'
  | 'conve:vehicle_relation'
  | 'conve:odometer_status'
  | 'conve:doors_status'
  | 'conve:windows_status'
  | 'conve:lock_status'
  | 'conve:tyre_status'
  | 'energy:state:read'
  | 'energy:capability:read';

export const DEFAULT_VOLVO_SCOPES: readonly VolvoReadOnlyScope[] = [
  'openid',
  'conve:vehicle_relation',
  'conve:odometer_status',
  'conve:doors_status',
  'conve:windows_status',
  'conve:lock_status',
  'conve:tyre_status',
  'energy:state:read',
  'energy:capability:read',
];

export const VOLVO_AUTHORIZE_URL = 'https://volvoid.eu.volvocars.com/as/authorization.oauth2';
export const VOLVO_TOKEN_URL = 'https://volvoid.eu.volvocars.com/as/token.oauth2';

const DEFAULT_TIMEOUT_MS = 10_000;

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);

export interface VolvoAuthorizeUrlParams {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scopes?: readonly VolvoReadOnlyScope[];
}

export interface VolvoTokenExchangeParams {
  clientId: string;
  clientSecret?: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}

export interface VolvoRefreshTokenParams {
  clientId: string;
  clientSecret?: string;
  refreshToken: string;
}

export interface VolvoTokenResponse {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in: number;
  token_type: string;
  scope?: string;
}

const ALLOWED_VOLVO_SCOPE_SET = new Set<string>(DEFAULT_VOLVO_SCOPES);

/**
 * Builds the Volvo ID OAuth 2.0 + PKCE authorization URL with strictly read-only scopes.
 */
export function buildVolvoAuthorizeUrl(params: VolvoAuthorizeUrlParams): string {
  const rawScopes =
    params.scopes && params.scopes.length > 0 ? params.scopes : DEFAULT_VOLVO_SCOPES;
  const scopes = rawScopes.filter((s) => ALLOWED_VOLVO_SCOPE_SET.has(s));
  if (scopes.length === 0) {
    throw new Error('At least one valid read-only Volvo scope is required');
  }

  const url = new URL(VOLVO_AUTHORIZE_URL);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', scopes.join(' '));
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

/**
 * Exchanges a Volvo ID OAuth authorization code + PKCE verifier for access & refresh tokens.
 */
export async function exchangeVolvoCode(
  params: VolvoTokenExchangeParams,
  fetchImpl: typeof fetch = defaultFetch,
): Promise<VolvoTokenResponse> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
  };

  if (params.clientSecret) {
    headers.Authorization = `Basic ${btoa(`${encodeURIComponent(params.clientId)}:${encodeURIComponent(params.clientSecret)}`)}`;
  } else {
    body.set('client_id', params.clientId);
  }

  const res = await fetchImpl(VOLVO_TOKEN_URL, {
    method: 'POST',
    headers,
    body: body.toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 512);
    throw new Error(`Volvo OAuth token exchange failed (${res.status}): ${errText}`);
  }

  return (await res.json()) as VolvoTokenResponse;
}

/**
 * Refreshes an expired Volvo ID access token using a refresh token.
 */
export async function refreshVolvoToken(
  params: VolvoRefreshTokenParams,
  fetchImpl: typeof fetch = defaultFetch,
): Promise<VolvoTokenResponse> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: params.refreshToken,
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
  };

  if (params.clientSecret) {
    headers.Authorization = `Basic ${btoa(`${encodeURIComponent(params.clientId)}:${encodeURIComponent(params.clientSecret)}`)}`;
  } else {
    body.set('client_id', params.clientId);
  }

  const res = await fetchImpl(VOLVO_TOKEN_URL, {
    method: 'POST',
    headers,
    body: body.toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 512);
    throw new Error(`Volvo OAuth token refresh failed (${res.status}): ${errText}`);
  }

  return (await res.json()) as VolvoTokenResponse;
}
