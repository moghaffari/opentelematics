/**
 * Pluggable Identity Provider abstraction for OpenTelematics portal authentication.
 * Supports OAuth 2.0 (GitHub), OIDC (Google & future generic OIDC), and is designed
 * to accommodate SAML 2.0 providers without changing core auth flows.
 *
 * Uses ONLY Web-standard APIs (`fetch`, `URL`, `URLSearchParams`).
 */

export type IdentityProtocol = 'oauth2' | 'oidc' | 'saml';

export interface ExternalIdentity {
  providerId: string;
  subject: string;
  email: string;
  emailVerified?: boolean;
  name?: string | null;
  avatarUrl?: string | null;
  raw?: Record<string, unknown>;
}

export interface IdentityProviderMetadata {
  id: string;
  displayName: string;
  protocol: IdentityProtocol;
}

export interface IdentityProvider extends IdentityProviderMetadata {
  /** Builds the redirect URL to initiate authentication at the external IdP. */
  buildAuthorizeUrl(state: string, redirectUri: string, pkce?: { codeChallenge: string }): string;
  /** Exchanges an authorization code for a verified `ExternalIdentity` (OAuth 2.0 / OIDC). */
  exchangeCode(
    code: string,
    redirectUri: string,
    pkce?: { codeVerifier: string },
  ): Promise<ExternalIdentity>;
  /** Optional hook for future SAML 2.0 HTTP-POST ACS assertion validation. */
  parseAssertion?(samlResponse: string, relayState?: string): Promise<ExternalIdentity>;
}

export interface OAuthProviderConfig {
  clientId: string;
  clientSecret: string;
  scopes?: string[];
  fetchImpl?: typeof fetch;
}

/** Sign-in requests carry client secrets and tokens: never follow a redirect, never hang. */
function hardenedFetch(
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
): typeof fetch {
  return (input, init) =>
    fetchImpl(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(10_000) });
}

// ---------------------------------------------------------------------------
// Google OAuth 2.0 / OIDC
// ---------------------------------------------------------------------------

interface GoogleTokenResponse {
  access_token?: string;
  id_token?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

interface GoogleUserInfoResponse {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

export class GoogleOAuthProvider implements IdentityProvider {
  readonly id = 'google';
  readonly displayName = 'Google';
  readonly protocol: IdentityProtocol = 'oidc';

  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly scopes: string[];
  private readonly fetchImpl: typeof fetch;

  constructor(config: OAuthProviderConfig) {
    this.clientId = config.clientId;
    this.clientSecret = config.clientSecret;
    this.scopes = config.scopes ?? ['openid', 'email', 'profile'];
    this.fetchImpl = hardenedFetch(config.fetchImpl);
  }

  buildAuthorizeUrl(
    state: string,
    redirectUri: string,
    pkce?: { codeChallenge: string },
  ): string {
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', this.scopes.join(' '));
    url.searchParams.set('state', state);
    if (pkce) {
      url.searchParams.set('code_challenge', pkce.codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
    }
    url.searchParams.set('access_type', 'online');
    url.searchParams.set('prompt', 'select_account');
    return url.toString();
  }

  async exchangeCode(
    code: string,
    redirectUri: string,
    pkce?: { codeVerifier: string },
  ): Promise<ExternalIdentity> {
    const body = new URLSearchParams({
      code,
      client_id: this.clientId,
      client_secret: this.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });

    if (pkce) body.set('code_verifier', pkce.codeVerifier);

    const tokenRes = await this.fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });

    if (!tokenRes.ok) {
      throw new Error(`Google token exchange failed (${tokenRes.status})`);
    }

    const tokenData = (await tokenRes.json()) as GoogleTokenResponse;
    if (!tokenData.access_token) {
      throw new Error(
        `Google token exchange did not return access_token: ${tokenData.error_description ?? tokenData.error ?? 'unknown'}`,
      );
    }

    const userRes = await this.fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: 'application/json',
      },
    });

    if (!userRes.ok) {
      throw new Error(`Google userinfo request failed (${userRes.status})`);
    }

    const userInfo = (await userRes.json()) as GoogleUserInfoResponse;
    if (!userInfo.sub || !userInfo.email) {
      throw new Error('Google userinfo missing required sub or email');
    }

    return {
      providerId: this.id,
      subject: userInfo.sub,
      email: userInfo.email.toLowerCase(),
      emailVerified: Boolean(userInfo.email_verified),
      name: userInfo.name ?? null,
      avatarUrl: userInfo.picture ?? null,
      raw: userInfo as unknown as Record<string, unknown>,
    };
  }
}

// ---------------------------------------------------------------------------
// GitHub OAuth 2.0
// ---------------------------------------------------------------------------

interface GitHubTokenResponse {
  access_token?: string;
  token_type?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GitHubUserResponse {
  id?: number;
  login?: string;
  name?: string | null;
  email?: string | null;
  avatar_url?: string | null;
}

interface GitHubEmailEntry {
  email: string;
  primary: boolean;
  verified: boolean;
}

export class GitHubOAuthProvider implements IdentityProvider {
  readonly id = 'github';
  readonly displayName = 'GitHub';
  readonly protocol: IdentityProtocol = 'oauth2';

  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly scopes: string[];
  private readonly fetchImpl: typeof fetch;

  constructor(config: OAuthProviderConfig) {
    this.clientId = config.clientId;
    this.clientSecret = config.clientSecret;
    this.scopes = config.scopes ?? ['read:user', 'user:email'];
    this.fetchImpl = hardenedFetch(config.fetchImpl);
  }

  buildAuthorizeUrl(
    state: string,
    redirectUri: string,
    pkce?: { codeChallenge: string },
  ): string {
    const url = new URL('https://github.com/login/oauth/authorize');
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('scope', this.scopes.join(' '));
    url.searchParams.set('state', state);
    if (pkce) {
      url.searchParams.set('code_challenge', pkce.codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
    }
    return url.toString();
  }

  async exchangeCode(
    code: string,
    redirectUri: string,
    pkce?: { codeVerifier: string },
  ): Promise<ExternalIdentity> {
    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      code,
      redirect_uri: redirectUri,
    });

    if (pkce) body.set('code_verifier', pkce.codeVerifier);

    const tokenRes = await this.fetchImpl('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });

    if (!tokenRes.ok) {
      throw new Error(`GitHub token exchange failed (${tokenRes.status})`);
    }

    const tokenData = (await tokenRes.json()) as GitHubTokenResponse;
    if (!tokenData.access_token) {
      throw new Error(
        `GitHub token exchange did not return access_token: ${tokenData.error_description ?? tokenData.error ?? 'unknown'}`,
      );
    }

    const apiHeaders = {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'OpenTelematics',
    };

    const userRes = await this.fetchImpl('https://api.github.com/user', { headers: apiHeaders });
    if (!userRes.ok) {
      throw new Error(`GitHub /user request failed (${userRes.status})`);
    }
    const user = (await userRes.json()) as GitHubUserResponse;
    if (user.id === undefined || user.id === null) {
      throw new Error('GitHub /user response missing id');
    }

    const emailsRes = await this.fetchImpl('https://api.github.com/user/emails', {
      headers: apiHeaders,
    });
    if (!emailsRes.ok) {
      throw new Error(`GitHub /user/emails request failed (${emailsRes.status})`);
    }

    const emails = (await emailsRes.json()) as GitHubEmailEntry[];
    const primaryVerified = emails.find((e) => e.primary && e.verified);
    if (!primaryVerified?.email) {
      throw new Error('GitHub account has no primary verified email address');
    }

    return {
      providerId: this.id,
      subject: String(user.id),
      email: primaryVerified.email.toLowerCase(),
      emailVerified: true,
      name: user.name ?? user.login ?? null,
      avatarUrl: user.avatar_url ?? null,
      raw: user as unknown as Record<string, unknown>,
    };
  }
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export class IdentityProviderRegistry {
  private readonly providers = new Map<string, IdentityProvider>();

  register(provider: IdentityProvider): void {
    if (this.providers.has(provider.id)) {
      throw new Error(`IdentityProvider "${provider.id}" is already registered`);
    }
    this.providers.set(provider.id, provider);
  }

  unregister(providerId: string): boolean {
    return this.providers.delete(providerId);
  }

  get(providerId: string): IdentityProvider | undefined {
    return this.providers.get(providerId);
  }

  getOrThrow(providerId: string): IdentityProvider {
    const provider = this.providers.get(providerId);
    if (!provider) {
      throw new Error(`IdentityProvider "${providerId}" is not registered`);
    }
    return provider;
  }

  has(providerId: string): boolean {
    return this.providers.has(providerId);
  }

  list(): IdentityProvider[] {
    return Array.from(this.providers.values());
  }

  listPublicMetadata(): IdentityProviderMetadata[] {
    return this.list().map((p) => ({
      id: p.id,
      displayName: p.displayName,
      protocol: p.protocol,
    }));
  }
}
