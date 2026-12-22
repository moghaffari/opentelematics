/**
 * BMW CarData sign-in: OAuth 2.0 device code flow with PKCE. The owner enters a short code on
 * BMW's site, so no redirect address or client secret is involved.
 * Uses only Web-standard APIs.
 */

export const BMW_DEVICE_CODE_URL = 'https://customer.bmwgroup.com/gcdm/oauth/device/code';
export const BMW_TOKEN_URL = 'https://customer.bmwgroup.com/gcdm/oauth/token';

/** Reading vehicle data only. Streaming is a separate BMW subscription and is not requested. */
export const BMW_SCOPES = ['authenticate_user', 'openid', 'cardata:api:read'] as const;

/** Refresh tokens last two weeks; each refresh returns a new one and restarts the clock. */
export const BMW_REFRESH_TOKEN_LIFETIME_MS = 14 * 24 * 60 * 60_000;

const TIMEOUT_MS = 10_000;

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);

export interface BmwTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  scope?: string;
}

export interface BmwDeviceFlow {
  userCode: string;
  deviceCode: string;
  /** BMW's sign-in page with the code already filled in. */
  verificationUrl: string;
  intervalSec: number;
  expiresInSec: number;
}

/** BMW refused a sign-in request; `code` is the OAuth error, such as `access_denied`. */
export class BmwOAuthError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    description?: string,
  ) {
    super(`BMW sign-in failed: ${code}${description ? ` (${description})` : ''}`);
    this.name = 'BmwOAuthError';
  }
}

async function postForm(
  url: string,
  form: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const parsed: unknown = await res.json().catch(() => null);
  return {
    status: res.status,
    body: parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {},
  };
}

function toError(status: number, body: Record<string, unknown>): BmwOAuthError {
  return new BmwOAuthError(
    typeof body.error === 'string' ? body.error.slice(0, 64) : `HTTP ${status}`,
    status,
    typeof body.error_description === 'string' ? body.error_description.slice(0, 256) : undefined,
  );
}

function parseTokens(status: number, body: Record<string, unknown>): BmwTokenResponse {
  if (typeof body.access_token !== 'string' || typeof body.refresh_token !== 'string') {
    throw new BmwOAuthError('incomplete_response', status);
  }
  return {
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    expires_in: typeof body.expires_in === 'number' ? body.expires_in : undefined,
    scope: typeof body.scope === 'string' ? body.scope : undefined,
  };
}

/** The owner opens this address and signs in there, so it must really be BMW's. */
function buildVerificationUrl(raw: unknown, userCode: string): string {
  let url: URL | null = null;
  try {
    url = new URL(String(raw));
  } catch {
    // Reported below
  }
  if (
    !url ||
    url.protocol !== 'https:' ||
    !(url.hostname === 'bmwgroup.com' || url.hostname.endsWith('.bmwgroup.com'))
  ) {
    throw new Error('BMW returned an unexpected sign-in address');
  }
  url.searchParams.set('user_code', userCode);
  return url.toString();
}

export async function startBmwDeviceFlow(
  params: { clientId: string; codeChallenge: string },
  fetchImpl: typeof fetch = defaultFetch,
): Promise<BmwDeviceFlow> {
  const { status, body } = await postForm(
    BMW_DEVICE_CODE_URL,
    {
      client_id: params.clientId,
      response_type: 'device_code',
      scope: BMW_SCOPES.join(' '),
      code_challenge: params.codeChallenge,
      code_challenge_method: 'S256',
    },
    fetchImpl,
  );
  if (status !== 200) throw toError(status, body);
  if (typeof body.user_code !== 'string' || typeof body.device_code !== 'string') {
    throw new BmwOAuthError('incomplete_response', status);
  }
  return {
    userCode: body.user_code,
    deviceCode: body.device_code,
    verificationUrl: buildVerificationUrl(body.verification_uri, body.user_code),
    intervalSec: typeof body.interval === 'number' && body.interval > 0 ? body.interval : 5,
    expiresInSec: typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 300,
  };
}

/** Asks once whether the owner has approved. Throws `BmwOAuthError` when the attempt is over. */
export async function pollBmwDeviceToken(
  params: { clientId: string; deviceCode: string; codeVerifier: string },
  fetchImpl: typeof fetch = defaultFetch,
): Promise<BmwTokenResponse | 'pending' | 'slow_down'> {
  const { status, body } = await postForm(
    BMW_TOKEN_URL,
    {
      client_id: params.clientId,
      device_code: params.deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      code_verifier: params.codeVerifier,
    },
    fetchImpl,
  );
  if (status === 200) return parseTokens(status, body);
  if (body.error === 'authorization_pending') return 'pending';
  if (body.error === 'slow_down' || status === 429) return 'slow_down';
  if (status >= 500) return 'pending';
  throw toError(status, body);
}

export async function refreshBmwToken(
  params: { clientId: string; refreshToken: string },
  fetchImpl: typeof fetch = defaultFetch,
): Promise<BmwTokenResponse> {
  const { status, body } = await postForm(
    BMW_TOKEN_URL,
    {
      grant_type: 'refresh_token',
      refresh_token: params.refreshToken,
      client_id: params.clientId,
    },
    fetchImpl,
  );
  if (status !== 200) throw toError(status, body);
  return parseTokens(status, body);
}
