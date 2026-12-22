import { describe, expect, it, vi } from 'vitest';
import {
  GitHubOAuthProvider,
  GoogleOAuthProvider,
  IdentityProviderRegistry,
  type IdentityProvider,
} from '../src/index.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Pluggable IdentityProviders (Google, GitHub, Registry)', () => {
  it('builds Google OAuth authorize URL and exchanges code for ExternalIdentity', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return jsonResponse({ access_token: 'goog-access-123' });
      }
      if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
        return jsonResponse({
          sub: '108293847561234',
          email: 'Sara@Example.com',
          email_verified: true,
          name: 'Sara Owner',
          picture: 'https://lh3.googleusercontent.com/avatar.png',
        });
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    const google = new GoogleOAuthProvider({
      clientId: 'google-cid',
      clientSecret: 'google-secret',
      fetchImpl: mockFetch,
    });

    const authUrl = new URL(
      google.buildAuthorizeUrl('state-xyz', 'https://app.example.com/api/auth/oauth/google/callback'),
    );
    expect(authUrl.origin).toBe('https://accounts.google.com');
    expect(authUrl.searchParams.get('client_id')).toBe('google-cid');
    expect(authUrl.searchParams.get('state')).toBe('state-xyz');
    expect(authUrl.searchParams.get('scope')).toContain('openid');

    const identity = await google.exchangeCode(
      'auth-code-1',
      'https://app.example.com/api/auth/oauth/google/callback',
    );
    expect(identity.providerId).toBe('google');
    expect(identity.subject).toBe('108293847561234');
    expect(identity.email).toBe('sara@example.com');
    expect(identity.emailVerified).toBe(true);
    expect(identity.name).toBe('Sara Owner');
    expect(identity.avatarUrl).toBe('https://lh3.googleusercontent.com/avatar.png');
  });

  it('exchanges GitHub OAuth code and selects primary verified email from /user/emails', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url === 'https://github.com/login/oauth/access_token') {
        return jsonResponse({ access_token: 'gho_token_abc' });
      }
      if (url === 'https://api.github.com/user') {
        return jsonResponse({
          id: 424242,
          login: 'alexdev',
          name: 'Alex HomeLab',
          email: null, // private email on profile
          avatar_url: 'https://avatars.githubusercontent.com/u/424242',
        });
      }
      if (url === 'https://api.github.com/user/emails') {
        return jsonResponse([
          { email: 'secondary@example.com', primary: false, verified: true },
          { email: 'Alex@HomeLab.io', primary: true, verified: true },
        ]);
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    const github = new GitHubOAuthProvider({
      clientId: 'gh-cid',
      clientSecret: 'gh-secret',
      fetchImpl: mockFetch,
    });

    const authUrl = new URL(
      github.buildAuthorizeUrl('state-gh', 'https://app.example.com/api/auth/oauth/github/callback'),
    );
    expect(authUrl.origin).toBe('https://github.com');
    expect(authUrl.searchParams.get('scope')).toContain('user:email');

    const identity = await github.exchangeCode(
      'gh-code-1',
      'https://app.example.com/api/auth/oauth/github/callback',
    );
    expect(identity.providerId).toBe('github');
    expect(identity.subject).toBe('424242');
    expect(identity.email).toBe('alex@homelab.io');
    expect(identity.emailVerified).toBe(true);
    expect(identity.name).toBe('Alex HomeLab');
  });

  it('rejects GitHub accounts without a primary verified email', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url === 'https://github.com/login/oauth/access_token') {
        return jsonResponse({ access_token: 'gho_token_abc' });
      }
      if (url === 'https://api.github.com/user') {
        return jsonResponse({ id: 999, login: 'unverified', email: 'unverified@example.com' });
      }
      if (url === 'https://api.github.com/user/emails') {
        return jsonResponse([
          { email: 'secondary@example.com', primary: false, verified: true },
          { email: 'unverified@example.com', primary: true, verified: false },
        ]);
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    const github = new GitHubOAuthProvider({
      clientId: 'gh-cid',
      clientSecret: 'gh-secret',
      fetchImpl: mockFetch,
    });
    await expect(
      github.exchangeCode('code', 'https://app.example.com/callback'),
    ).rejects.toThrow(/primary verified email/i);
  });

  it('registers multiple providers including future SAML 2.0 providers cleanly', () => {
    const registry = new IdentityProviderRegistry();
    registry.register(new GoogleOAuthProvider({ clientId: 'a', clientSecret: 'b' }));
    registry.register(new GitHubOAuthProvider({ clientId: 'c', clientSecret: 'd' }));

    const samlStub: IdentityProvider = {
      id: 'okta-saml',
      displayName: 'Okta SSO (SAML 2.0)',
      protocol: 'saml',
      buildAuthorizeUrl: (state, redirectUri) =>
        `https://corp.okta.com/app/sso/saml?RelayState=${encodeURIComponent(state)}&acs=${encodeURIComponent(redirectUri)}`,
      exchangeCode: async () => {
        throw new Error('Use parseAssertion for SAML 2.0');
      },
      parseAssertion: async () => ({
        providerId: 'okta-saml',
        subject: 'saml-user-1',
        email: 'omar@fleet.corp',
        emailVerified: true,
        name: 'Omar Fleet',
      }),
    };
    registry.register(samlStub);

    expect(registry.listPublicMetadata()).toEqual([
      { id: 'google', displayName: 'Google', protocol: 'oidc' },
      { id: 'github', displayName: 'GitHub', protocol: 'oauth2' },
      { id: 'okta-saml', displayName: 'Okta SSO (SAML 2.0)', protocol: 'saml' },
    ]);
    expect(() =>
      registry.register(new GoogleOAuthProvider({ clientId: 'a', clientSecret: 'b' })),
    ).toThrow();
  });

  it('uses PKCE, refuses redirects and sets a timeout on every sign-in request', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.includes('token')) return jsonResponse({ access_token: 'a' });
      if (url.endsWith('/user')) return jsonResponse({ id: 1, login: 'x' });
      if (url.endsWith('/emails')) {
        return jsonResponse([{ email: 'x@example.com', primary: true, verified: true }]);
      }
      return jsonResponse({ sub: '1', email: 'x@example.com', email_verified: true });
    };
    const config = { clientId: 'c', clientSecret: 's', fetchImpl: mockFetch };
    for (const provider of [new GoogleOAuthProvider(config), new GitHubOAuthProvider(config)]) {
      const url = new URL(
        provider.buildAuthorizeUrl('st', 'https://app.example.com/cb', { codeChallenge: 'chal' }),
      );
      expect(url.searchParams.get('code_challenge')).toBe('chal');
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      calls.length = 0;
      await provider.exchangeCode('code', 'https://app.example.com/cb', { codeVerifier: 'verif' });
      expect(new URLSearchParams(String(calls[0]!.init?.body)).get('code_verifier')).toBe('verif');
      for (const call of calls) {
        expect(call.init?.redirect).toBe('error');
        expect(call.init?.signal).toBeInstanceOf(AbortSignal);
      }
    }
  });
});
