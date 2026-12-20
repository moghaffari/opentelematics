/**
 * Tesla Fleet API OAuth 2.0 + PKCE helpers and partner account registration.
 * Strictly READ-ONLY telemetry scopes — no command or vehicle-control scopes.
 * Uses ONLY Web-standard APIs (`crypto.subtle`, `fetch`, `URL`, `URLSearchParams`).
 */

import { getAuthEndpoints, getRegionBaseUrl, type TeslaRegion } from './regions.js';

export type TeslaReadOnlyScope =
  | 'openid'
  | 'offline_access'
  | 'user_data'
  | 'vehicle_device_data'
  | 'vehicle_location'
  | 'energy_device_data';

/**
 * Opt-in Tesla scope required by Tesla Fleet API solely to read Supercharger
 * billing history (`GET /api/1/dx/charging/history`) and PDF invoices
 * (`GET /api/1/dx/charging/invoice/{id}`). OpenTelematics NEVER sends charging
 * commands even when this opt-in scope is granted.
 */
export const TESLA_CHARGING_BILLING_SCOPE = 'vehicle_charging_cmds' as const;

export type TeslaScope = TeslaReadOnlyScope | typeof TESLA_CHARGING_BILLING_SCOPE;

export const DEFAULT_TESLA_SCOPES: readonly TeslaReadOnlyScope[] = [
  'openid',
  'offline_access',
  'user_data',
  'vehicle_device_data',
  'vehicle_location',
];

const ALLOWED_TESLA_SCOPE_SET = new Set<string>([
  'openid',
  'offline_access',
  'user_data',
  'vehicle_device_data',
  'vehicle_location',
  'energy_device_data',
  TESLA_CHARGING_BILLING_SCOPE,
]);

const DEFAULT_OAUTH_TIMEOUT_MS = 10_000;

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
}

export interface TeslaAuthorizeUrlParams {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scopes?: readonly TeslaScope[];
  /** Opt-in: append `vehicle_charging_cmds` solely for reading Supercharger billing history & PDF invoices. */
  includeChargingBilling?: boolean;
  region?: TeslaRegion;
  locale?: string;
  promptMissingScopes?: boolean;
}

export interface TeslaTokenExchangeParams {
  clientId: string;
  clientSecret?: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  region?: TeslaRegion;
  audience?: string;
}

export interface TeslaRefreshTokenParams {
  clientId: string;
  refreshToken: string;
  region?: TeslaRegion;
}

export interface TeslaPartnerTokenParams {
  clientId: string;
  clientSecret: string;
  scopes?: readonly TeslaReadOnlyScope[];
  region?: TeslaRegion;
}

export interface TeslaTokenResponse {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in: number;
  token_type: string;
  scope?: string;
}

export interface TeslaPartnerRegistrationParams {
  partnerAccessToken: string;
  domain: string;
  region?: TeslaRegion;
}

export interface TeslaPartnerRegistrationResponse {
  response: {
    client_id?: string;
    name?: string;
    domain?: string;
    public_key?: string;
    created_at?: string;
    updated_at?: string;
    [key: string]: unknown;
  };
}

const textEncoder = new TextEncoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Generates an RFC 7636 PKCE verifier (43–128 chars) and S256 code challenge.
 */
export async function generatePkcePair(): Promise<PkcePair> {
  const randomBytes = crypto.getRandomValues(new Uint8Array(32));
  const codeVerifier = bytesToBase64Url(randomBytes);
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(codeVerifier));
  const codeChallenge = bytesToBase64Url(new Uint8Array(digest));
  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: 'S256',
  };
}

/**
 * Builds the Tesla OAuth 2.0 authorization URL with PKCE S256 and strictly read-only scopes.
 */
export function buildAuthorizeUrl(params: TeslaAuthorizeUrlParams): string {
  const region = params.region ?? 'na';
  const { authorizeUrl } = getAuthEndpoints(region);
  const rawScopes: TeslaScope[] =
    params.scopes && params.scopes.length > 0 ? [...params.scopes] : [...DEFAULT_TESLA_SCOPES];
  const baseScopes = rawScopes.filter((s) => ALLOWED_TESLA_SCOPE_SET.has(s));
  if (params.includeChargingBilling && !baseScopes.includes(TESLA_CHARGING_BILLING_SCOPE)) {
    baseScopes.push(TESLA_CHARGING_BILLING_SCOPE);
  }
  if (baseScopes.length === 0) {
    throw new Error('At least one valid Tesla scope is required');
  }
  const scopes = baseScopes;

  const url = new URL(authorizeUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', scopes.join(' '));
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (params.locale) {
    url.searchParams.set('locale', params.locale);
  }
  if (params.promptMissingScopes) {
    url.searchParams.set('prompt_missing_scopes', 'true');
  }
  return url.toString();
}

/**
 * Exchanges an OAuth authorization code + PKCE verifier for access & refresh tokens.
 */
export async function exchangeCodeForTokens(
  params: TeslaTokenExchangeParams,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<TeslaTokenResponse> {
  const region = params.region ?? 'na';
  const { tokenUrl } = getAuthEndpoints(region);
  const audience = params.audience ?? getRegionBaseUrl(region);

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: params.clientId,
    code: params.code,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
    audience,
  });
  if (params.clientSecret) {
    body.set('client_secret', params.clientSecret);
  }

  const res = await fetchImpl(tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(DEFAULT_OAUTH_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 512);
    throw new Error(`Tesla OAuth token exchange failed (${res.status}): ${errText}`);
  }

  return (await res.json()) as TeslaTokenResponse;
}

/**
 * Refreshes an expired Tesla Fleet API access token using a refresh token.
 */
export async function refreshAccessToken(
  params: TeslaRefreshTokenParams,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<TeslaTokenResponse> {
  const region = params.region ?? 'na';
  const { tokenUrl } = getAuthEndpoints(region);

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: params.clientId,
    refresh_token: params.refreshToken,
  });

  const res = await fetchImpl(tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(DEFAULT_OAUTH_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 512);
    throw new Error(`Tesla OAuth token refresh failed (${res.status}): ${errText}`);
  }

  return (await res.json()) as TeslaTokenResponse;
}

/**
 * Obtains a partner authentication token (`client_credentials`) required
 * to register a domain with Tesla Fleet API (`POST /api/1/partner_accounts`).
 */
export async function requestPartnerToken(
  params: TeslaPartnerTokenParams,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<TeslaTokenResponse> {
  const region = params.region ?? 'na';
  const { tokenUrl } = getAuthEndpoints(region);
  const audience = getRegionBaseUrl(region);
  const scopes =
    params.scopes && params.scopes.length > 0
      ? params.scopes
      : ['openid', 'user_data', 'vehicle_device_data', 'vehicle_location'];

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: params.clientId,
    client_secret: params.clientSecret,
    scope: scopes.join(' '),
    audience,
  });

  const res = await fetchImpl(tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(DEFAULT_OAUTH_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 512);
    throw new Error(`Tesla partner token request failed (${res.status}): ${errText}`);
  }

  return (await res.json()) as TeslaTokenResponse;
}

/**
 * Registers the developer's public key domain with Tesla Fleet API for a region.
 * Required even for read-only Fleet API access; the public key PEM must be hosted at
 * `https://<domain>/.well-known/appspecific/com.tesla.3p.public-key.pem`.
 */
export async function registerPartnerAccount(
  params: TeslaPartnerRegistrationParams,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<TeslaPartnerRegistrationResponse> {
  const region = params.region ?? 'na';
  const baseUrl = getRegionBaseUrl(region);
  const domain = normalizeDomain(params.domain);

  const res = await fetchImpl(`${baseUrl}/api/1/partner_accounts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.partnerAccessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ domain }),
    redirect: 'error',
    signal: AbortSignal.timeout(DEFAULT_OAUTH_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 512);
    throw new Error(`Tesla partner registration failed (${res.status}): ${errText}`);
  }

  return (await res.json()) as TeslaPartnerRegistrationResponse;
}

function normalizeDomain(domain: string): string {
  const trimmed = domain.trim();
  if (!trimmed) {
    throw new Error('Domain must be a non-empty hostname');
  }
  const withoutProtocol = trimmed.replace(/^https?:\/\//i, '');
  const hostname = withoutProtocol.split('/')[0]?.trim();
  if (!hostname) {
    throw new Error(`Invalid domain: "${domain}"`);
  }
  return hostname.toLowerCase();
}
