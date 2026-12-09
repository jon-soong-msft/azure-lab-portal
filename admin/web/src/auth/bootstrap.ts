import { ApiError, api, configureApi } from '../api/client';
import type { Me, PublicConfig } from '../api/types';
import { SignInRedirectError, startEntraAuth } from './entra';
import { devAuth } from './session';
import type { Auth, Session } from './session';

export type BootResult =
  | { status: 'ready'; session: Session }
  /** A sign-in redirect is under way. */
  | { status: 'signing-in' }
  /** Signed in, but without the Lab.Instructor role. */
  | { status: 'forbidden'; auth: Auth };

async function startSession(): Promise<BootResult> {
  const config = await api.get<PublicConfig>('/config.json', { anonymous: true });

  let auth: Auth = devAuth;
  if (config.authMode === 'entra') {
    const entra = await startEntraAuth(config);
    auth = entra.auth;
    if (!entra.signedIn) {
      await auth.login();
      return { status: 'signing-in' };
    }
    configureApi({
      getToken: auth.getToken,
      // Fire and forget: the failing call still reports its own 401 to the page.
      onUnauthorized: () => void auth.reauthenticate().catch(() => {}),
    });
  } else {
    configureApi(null);
  }

  try {
    const me = await api.get<Me>('/api/me');
    return { status: 'ready', session: { config, auth, me } };
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) return { status: 'forbidden', auth };
    if (error instanceof SignInRedirectError) return { status: 'signing-in' };
    if (error instanceof ApiError && error.status === 401 && auth.mode === 'entra') {
      // Throws instead of redirecting again when the user has only just signed in (avoids a sign-in loop).
      await auth.reauthenticate();
      return { status: 'signing-in' };
    }
    throw error;
  }
}

let pending: Promise<BootResult> | null = null;

/** Starts the session once per page load (StrictMode runs effects twice; MSAL must only initialise once). */
export function startSessionOnce(): Promise<BootResult> {
  pending ??= startSession().catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}

/** Forgets the cached session so the next call starts over (retry button, tests). */
export function resetSession(): void {
  pending = null;
}
