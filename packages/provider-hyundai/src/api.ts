export const HYUNDAI_API_BASE_URL = 'https://api.pleos.ai/v1';

export const HYUNDAI_BRANDS = ['hyundai', 'kia', 'genesis'] as const;
export type HyundaiBrand = (typeof HYUNDAI_BRANDS)[number];

export const HYUNDAI_BRAND_NAMES: Record<HyundaiBrand, string> = {
  hyundai: 'Hyundai',
  kia: 'Kia',
  genesis: 'Genesis',
};

const TIMEOUT_MS = 15_000;
/** Expired token, invalid token, invalid authorization header, unauthorized. */
const TOKEN_REFUSED = new Set(['40003', '40004', '4011', '401']);

/** The maker refused a request; `code` is its own error number, such as `4045`. */
export class HyundaiApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
  ) {
    super(`Vehicle Data API request failed (${code ?? `HTTP ${status}`})`);
    this.name = 'HyundaiApiError';
  }

  get tokenRefused(): boolean {
    return this.status === 401 || (this.code !== null && TOKEN_REFUSED.has(this.code));
  }
}

/** No token was given, so nothing was learned about any car. */
export class HyundaiTokenError extends HyundaiApiError {}

export interface HyundaiKey {
  brand: HyundaiBrand;
  clientId: string;
  clientSecret: string;
}

export interface HyundaiClientOptions {
  brand: HyundaiBrand;
  /** Called with the refused token when a new one is needed. */
  accessToken: (refusedToken?: string) => Promise<string>;
  fetch?: typeof fetch;
}

async function send<T>(
  path: string,
  init: RequestInit,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<T> {
  const res = await fetchImpl(`${HYUNDAI_API_BASE_URL}${path}`, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => null)) as {
    data?: T;
    error?: { code?: unknown };
  } | null;
  if (!res.ok || body?.error || !body?.data) {
    // Only the number: the path holds the VIN, and the maker's text may repeat what was sent
    const code = body?.error?.code;
    throw new HyundaiApiError(
      res.status,
      (typeof code === 'string' || typeof code === 'number') && /^\w{1,12}$/.test(String(code))
        ? String(code)
        : null,
    );
  }
  return body.data;
}

/** Exchanges the owner's key for an access token. There is no refresh token: ask again instead. */
export async function requestHyundaiToken(key: HyundaiKey, fetchImpl?: typeof fetch): Promise<string> {
  const { accessToken } = await send<{ accessToken?: string }>(
    '/auth/personal-token',
    {
      method: 'POST',
      headers: { Brand: key.brand, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ clientId: key.clientId, clientSecret: key.clientSecret }),
    },
    fetchImpl,
  ).catch((err: unknown) => {
    throw err instanceof HyundaiApiError ? new HyundaiTokenError(err.status, err.code) : err;
  });
  if (!accessToken) throw new Error('The Vehicle Data API returned no access token');
  return accessToken;
}

export async function getHyundaiData<T>(client: HyundaiClientOptions, path: string): Promise<T> {
  const request = (token: string) =>
    send<T>(
      path,
      { headers: { Authorization: `Bearer ${token}`, Brand: client.brand, Accept: 'application/json' } },
      client.fetch,
    );
  const token = await client.accessToken();
  try {
    return await request(token);
  } catch (err) {
    if (!(err instanceof HyundaiApiError) || !err.tokenRefused) throw err;
    return request(await client.accessToken(token));
  }
}
