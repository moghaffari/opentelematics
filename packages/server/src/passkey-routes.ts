import { signSessionToken, type Passkey, type SessionPayload, type User } from '@opentelematics/core';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { isoBase64URL, isoUint8Array } from '@simplewebauthn/server/helpers';
import type { Context, Hono } from 'hono';
import type { AppEnv, AuthUserView, ServerDeps } from './types.js';

const RP_NAME = 'OpenTelematics';
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_SEC = 86_400;
const MAX_PASSKEYS_PER_USER = 10;
const MAX_NAME_LENGTH = 64;
/** ES256 and RS256. Every passkey device supports at least one of them. */
const ALGORITHMS = [-7, -257];

/** The website a passkey belongs to. */
export interface PasskeySite {
  rpId: string;
  origin: string;
}

/**
 * Passkeys belong to one host name, so it must not come from a request header an attacker can
 * choose. That leaves PUBLIC_BASE_URL, or localhost. Browsers also refuse IP addresses and plain http.
 */
export function passkeySite(
  c: Context<AppEnv>,
  publicOrigin: string | undefined,
  demoMode: boolean,
): PasskeySite | null {
  if (demoMode) return null;
  if (publicOrigin) {
    const { hostname, protocol } = new URL(publicOrigin);
    const isIp = hostname.startsWith('[') || /^[\d.]+$/.test(hostname);
    if (isIp || (protocol !== 'https:' && hostname !== 'localhost')) return null;
    return { rpId: hostname, origin: publicOrigin };
  }
  const requested = new URL(c.req.url);
  if (requested.hostname !== 'localhost') return null;
  // A dev server on another port passes requests on with its own origin
  const origin = c.req.header('Origin');
  if (origin && /^http:\/\/localhost(:\d+)?$/.test(origin)) return { rpId: 'localhost', origin };
  return { rpId: 'localhost', origin: requested.origin };
}

export interface PasskeyRouteTools {
  siteFor: (c: Context<AppEnv>) => PasskeySite | null;
  limitMfaAttempts: (c: Context<AppEnv>, userId: string) => Promise<Response | null>;
  checkCurrentMfaCode: (
    user: User,
    code: string,
    now: number,
  ) => Promise<'ok' | 'invalid' | 'replayed'>;
  recordAudit: (
    c: Context<AppEnv>,
    action: string,
    resource: string,
    detail?: string | null,
    overrideUser?: { id?: string | null; email?: string | null },
  ) => Promise<void>;
  toUserView: (user: User) => AuthUserView;
  nowFn: () => number;
}

const toView = ({ id, name, createdAt, lastUsedAt }: Passkey) => ({ id, name, createdAt, lastUsedAt });

function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, MAX_NAME_LENGTH);
}

/** The challenge a device's answer says it signed. The signature check proves it later. */
function answeredChallenge(response: unknown): string | null {
  try {
    const { clientDataJSON } = (response as RegistrationResponseJSON).response;
    const { challenge } = JSON.parse(isoBase64URL.toUTF8String(clientDataJSON)) as {
      challenge?: unknown;
    };
    return typeof challenge === 'string' && challenge ? challenge : null;
  } catch {
    return null;
  }
}

export function registerPasskeyRoutes(
  app: Hono<AppEnv>,
  deps: ServerDeps,
  { siteFor, limitMfaAttempts, checkCurrentMfaCode, recordAudit, toUserView, nowFn }: PasskeyRouteTools,
): void {
  const { storage } = deps;

  const unavailable = (c: Context<AppEnv>) =>
    c.json(
      {
        error: 'PASSKEYS_UNAVAILABLE',
        message: 'Passkeys need an https address with a domain name, set as PUBLIC_BASE_URL',
      },
      404,
    );
  const notFound = (c: Context<AppEnv>) =>
    c.json({ error: 'PASSKEY_NOT_FOUND', message: 'Passkey not found' }, 404);

  const issueSession = (user: User, now: number) =>
    signSessionToken<SessionPayload>(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        authProvider: user.authProvider,
        mfaVerified: true,
      },
      deps.sessionSecret,
      SESSION_TTL_SEC,
      now,
    );

  /** The signed-in user, once a new authenticator or recovery code has confirmed it is them. */
  async function confirmedUser(c: Context<AppEnv>, purpose: string): Promise<User | Response> {
    const userId = c.get('userId')!;
    const limited = await limitMfaAttempts(c, userId);
    if (limited) return limited;
    const user = await storage.getUserById(userId);
    if (!user) return c.json({ error: 'USER_NOT_FOUND', message: 'User not found' }, 404);
    const body = (await c.req.json().catch(() => null)) as { code?: unknown } | null;
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    const check = await checkCurrentMfaCode(user, code, nowFn());
    if (check === 'ok') return user;
    return c.json(
      check === 'replayed'
        ? {
            error: 'TOTP_REPLAYED',
            message: 'That code was already used. Wait for the next one and try again.',
          }
        : {
            error: 'INVALID_MFA_CODE',
            message: `${purpose} needs a current code from your authenticator app, or a recovery code`,
          },
      401,
    );
  }

  // --- Signing in (no session yet) ---

  app.post('/api/auth/passkeys/login/options', async (c) => {
    const site = siteFor(c);
    if (!site) return unavailable(c);
    const options = await generateAuthenticationOptions({
      rpID: site.rpId,
      userVerification: 'required',
      timeout: CHALLENGE_TTL_MS,
    });
    const now = nowFn();
    await storage.savePasskeyChallenge(options.challenge, null, now + CHALLENGE_TTL_MS, now);
    return c.json(options);
  });

  app.post('/api/auth/passkeys/login/verify', async (c) => {
    const site = siteFor(c);
    if (!site) return unavailable(c);
    const rejected = () =>
      c.json(
        {
          error: 'PASSKEY_REJECTED',
          message: 'This passkey was not accepted. Try again, or sign in with your password.',
        },
        401,
      );

    const body = (await c.req.json().catch(() => null)) as { response?: unknown } | null;
    const response = body?.response as AuthenticationResponseJSON | null | undefined;
    const challenge = answeredChallenge(response);
    const now = nowFn();
    // Used up before anything else is checked, so a failed answer cannot be tried again
    if (!challenge || !(await storage.consumePasskeyChallenge(challenge, null, now))) {
      return rejected();
    }
    if (typeof response?.id !== 'string') return rejected();
    const passkey = await storage.getPasskeyByCredentialId(response.id);
    const user = passkey && (await storage.getUserById(passkey.userId));
    if (!passkey || !user) return rejected();
    const handle = response.response.userHandle;
    if (handle && handle !== isoBase64URL.fromUTF8String(user.id)) return rejected();

    let counter: number;
    try {
      const result = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: site.origin,
        expectedRPID: site.rpId,
        requireUserVerification: true,
        credential: {
          id: passkey.credentialId,
          publicKey: isoBase64URL.toBuffer(passkey.publicKey),
          counter: passkey.counter,
          transports: passkey.transports as AuthenticatorTransport[],
        },
      });
      if (!result.verified) return rejected();
      counter = result.authenticationInfo.newCounter;
    } catch {
      return rejected();
    }
    const use = { previousCounter: passkey.counter, counter, usedAt: now };
    if (!(await storage.recordPasskeyUse(passkey.id, use))) return rejected();

    await recordAudit(c, 'auth.passkey_login', `user:${user.id}`, `Signed in with passkey "${passkey.name}"`, {
      id: user.id,
      email: user.email,
    });
    return c.json({
      token: await issueSession(user, now),
      user: toUserView(user),
      mfaVerified: true,
    });
  });

  // --- Managing your own passkeys (full session) ---

  app.get('/api/auth/passkeys', async (c) => {
    const passkeys = await storage.listPasskeys(c.get('userId')!);
    return c.json({ passkeys: passkeys.map(toView) });
  });

  app.post('/api/auth/passkeys/register/options', async (c) => {
    const site = siteFor(c);
    if (!site) return unavailable(c);
    const existing = await storage.listPasskeys(c.get('userId')!);
    if (existing.length >= MAX_PASSKEYS_PER_USER) {
      return c.json(
        {
          error: 'TOO_MANY_PASSKEYS',
          message: `You can have up to ${MAX_PASSKEYS_PER_USER} passkeys. Remove one first.`,
        },
        409,
      );
    }
    const user = await confirmedUser(c, 'Adding a passkey');
    if (user instanceof Response) return user;

    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: site.rpId,
      userID: isoUint8Array.fromUTF8String(user.id),
      userName: user.email,
      userDisplayName: user.displayName,
      timeout: CHALLENGE_TTL_MS,
      attestationType: 'none',
      supportedAlgorithmIDs: ALGORITHMS,
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: existing.map((p) => ({
        id: p.credentialId,
        transports: p.transports as AuthenticatorTransport[],
      })),
    });
    const now = nowFn();
    await storage.savePasskeyChallenge(options.challenge, user.id, now + CHALLENGE_TTL_MS, now);
    return c.json(options);
  });

  app.post('/api/auth/passkeys/register/verify', async (c) => {
    const site = siteFor(c);
    if (!site) return unavailable(c);
    const rejected = () =>
      c.json(
        { error: 'PASSKEY_REJECTED', message: 'The passkey could not be added. Please try again.' },
        400,
      );

    const userId = c.get('userId')!;
    const body = (await c.req.json().catch(() => null)) as {
      name?: unknown;
      response?: unknown;
    } | null;
    const response = body?.response as RegistrationResponseJSON | null | undefined;
    const challenge = answeredChallenge(response);
    const now = nowFn();
    if (!response || !challenge || !(await storage.consumePasskeyChallenge(challenge, userId, now))) {
      return rejected();
    }

    let passkey: Passkey;
    try {
      const result = await verifyRegistrationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: site.origin,
        expectedRPID: site.rpId,
        requireUserVerification: true,
        supportedAlgorithmIDs: ALGORITHMS,
      });
      if (!result.verified) return rejected();
      const { credential } = result.registrationInfo;
      passkey = {
        id: crypto.randomUUID(),
        userId,
        name: cleanName(body?.name) || 'Passkey',
        credentialId: credential.id,
        publicKey: isoBase64URL.fromBuffer(credential.publicKey),
        counter: credential.counter,
        transports: (credential.transports ?? []).filter((t) => typeof t === 'string').slice(0, 10),
        createdAt: now,
        lastUsedAt: null,
      };
    } catch {
      return rejected();
    }
    if (await storage.getPasskeyByCredentialId(passkey.credentialId)) return rejected();
    await storage.insertPasskey(passkey);
    await recordAudit(c, 'auth.passkey_add', `passkey:${passkey.id}`, `Added passkey "${passkey.name}"`);
    return c.json({ passkey: toView(passkey) }, 201);
  });

  app.patch('/api/auth/passkeys/:id', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null;
    const name = cleanName(body?.name);
    if (!name) return c.json({ error: 'INVALID_NAME', message: 'Enter a name for the passkey' }, 400);
    const id = c.req.param('id');
    if (!(await storage.renamePasskey(id, c.get('userId')!, name))) return notFound(c);
    await recordAudit(c, 'auth.passkey_rename', `passkey:${id}`, `Renamed passkey to "${name}"`);
    return c.json({ ok: true, name });
  });

  app.post('/api/auth/passkeys/:id/remove', async (c) => {
    const id = c.req.param('id');
    const passkey = (await storage.listPasskeys(c.get('userId')!)).find((p) => p.id === id);
    if (!passkey) return notFound(c);
    const user = await confirmedUser(c, 'Removing a passkey');
    if (user instanceof Response) return user;
    const now = nowFn();
    if (!(await storage.deletePasskey(id, user.id, now))) return notFound(c);
    await recordAudit(c, 'auth.passkey_remove', `passkey:${id}`, `Removed passkey "${passkey.name}"`);
    // Whoever holds the lost device may be signed in, so every older session has just ended
    return c.json({ ok: true, token: await issueSession(user, now) });
  });
}
