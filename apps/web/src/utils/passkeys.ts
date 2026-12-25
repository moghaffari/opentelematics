import {
  WebAuthnError,
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import { api, ApiError } from '../api/client';
import type { AuthProvidersResponse, MfaVerifyResponse, PasskeyMeta } from '../types';
import { IS_STATIC_DEMO } from './env';

/** Whether this browser, at this address, can use the server's passkeys. */
export function passkeysUsable(providers: AuthProvidersResponse): boolean {
  return (
    !IS_STATIC_DEMO &&
    Boolean(providers.passkeyHost) &&
    providers.passkeyHost === window.location.hostname &&
    browserSupportsWebAuthn()
  );
}

export async function signInWithPasskey(): Promise<MfaVerifyResponse> {
  const optionsJSON = await api.passkeyLoginOptions();
  return api.passkeyLoginVerify(await startAuthentication({ optionsJSON }));
}

export async function addPasskey(code: string, name: string): Promise<PasskeyMeta> {
  const optionsJSON = await api.passkeyRegisterOptions(code);
  const response = await startRegistration({ optionsJSON });
  return (await api.passkeyRegisterVerify(name, response)).passkey;
}

export function passkeyErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof WebAuthnError && err.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') {
    return 'This device already has a passkey for your account.';
  }
  // Browsers do not say whether the prompt was closed, timed out or found no passkey
  if (err instanceof Error && err.name === 'NotAllowedError') {
    return 'The passkey prompt was closed or timed out. Please try again.';
  }
  return fallback;
}

/** A first guess at a name, which the user can change. */
export function suggestedPasskeyName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  return 'My device';
}
