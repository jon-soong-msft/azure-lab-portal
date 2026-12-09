import type { PublicConfig } from '../api/types';
import type { Auth } from './session';

const FRESH_SIGN_IN_MS = 2 * 60_000;

/** Thrown after a sign-in redirect has started; the page is about to navigate away. */
export class SignInRedirectError extends Error {
  constructor() {
    super('Redirecting to sign in…');
    this.name = 'SignInRedirectError';
  }
}

export interface EntraStart {
  auth: Auth;
  /** False when nobody is signed in yet; call auth.login() to redirect to Entra ID. */
  signedIn: boolean;
}

/**
 * Initialises MSAL, completes a pending redirect sign-in and returns token helpers for the API scope.
 * Only full-page redirects are used (no popups or hidden iframes), so the app origin itself can be the
 * redirect URI with MSAL v5: handleRedirectPromise processes the response without a redirect-bridge page.
 * MSAL is loaded on demand so dev mode never downloads it.
 */
export async function startEntraAuth(config: PublicConfig): Promise<EntraStart> {
  const { PublicClientApplication, InteractionRequiredAuthError, CacheLookupPolicy } = await import('@azure/msal-browser');
  const msal = new PublicClientApplication({
    auth: {
      clientId: config.clientId,
      authority: `https://login.microsoftonline.com/${config.tenantId}`,
      redirectUri: window.location.origin,
    },
    cache: { cacheLocation: 'sessionStorage' },
  });
  await msal.initialize();
  const result = await msal.handleRedirectPromise();
  const account = result?.account ?? msal.getActiveAccount() ?? msal.getAllAccounts()[0] ?? null;
  if (account) msal.setActiveAccount(account);
  // When this page load just completed a sign-in, a 401 means the API rejects fresh tokens (misconfiguration).
  const signedInAt = result ? Date.now() : 0;

  const scopes = [config.apiScope];
  // Only one interactive redirect may run at a time (parallel API calls can all hit 401).
  let redirecting: Promise<void> | null = null;
  const redirectOnce = (start: () => Promise<void>) => (redirecting ??= start());
  const login = () => redirectOnce(() => msal.loginRedirect({ scopes }));

  const auth: Auth = {
    mode: 'entra',
    login,
    async reauthenticate() {
      if (Date.now() - signedInAt < FRESH_SIGN_IN_MS) {
        throw new Error(
          'You are signed in, but the backoffice API rejected your token. Check the API app registration and scope, then try again.',
        );
      }
      await login();
    },
    async getToken() {
      const active = msal.getActiveAccount();
      if (!active) {
        await login();
        throw new SignInRedirectError();
      }
      try {
        const { accessToken } = await msal.acquireTokenSilent({
          scopes,
          account: active,
          // The backoffice is served with CSP frame-ancestors 'none', so MSAL's hidden-iframe renewal cannot
          // work: use cached and refresh tokens only, and redirect when interaction is required.
          cacheLookupPolicy: CacheLookupPolicy.AccessTokenAndRefreshToken,
        });
        return accessToken;
      } catch (error) {
        if (error instanceof InteractionRequiredAuthError) {
          await redirectOnce(() => msal.acquireTokenRedirect({ scopes, account: active }));
          throw new SignInRedirectError();
        }
        throw error;
      }
    },
    signOut: () =>
      msal.logoutRedirect({
        account: msal.getActiveAccount() ?? undefined,
        postLogoutRedirectUri: window.location.origin,
      }),
  };
  return { auth, signedIn: account !== null };
}
