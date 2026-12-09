import { InteractionRequiredAuthError } from '@azure/msal-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicConfig } from '../api/types';
import { SignInRedirectError, startEntraAuth } from './entra';

interface FakeAccount {
  homeAccountId: string;
  username: string;
}

const msal = vi.hoisted(() => ({
  accounts: [] as FakeAccount[],
  redirectResult: null as { account: FakeAccount } | null,
  silentResult: (): Promise<{ accessToken: string }> => Promise.resolve({ accessToken: 'token-1' }),
  instances: [] as {
    config: unknown;
    loginRedirect: ReturnType<typeof vi.fn>;
    acquireTokenSilent: ReturnType<typeof vi.fn>;
    acquireTokenRedirect: ReturnType<typeof vi.fn>;
    logoutRedirect: ReturnType<typeof vi.fn>;
  }[],
}));

vi.mock('@azure/msal-browser', () => {
  class InteractionRequiredAuthError extends Error {}
  class PublicClientApplication {
    private active: FakeAccount | null = null;
    initialize = vi.fn(async () => {});
    handleRedirectPromise = vi.fn(async () => msal.redirectResult);
    loginRedirect = vi.fn(async () => {});
    acquireTokenSilent = vi.fn(() => msal.silentResult());
    acquireTokenRedirect = vi.fn(async () => {});
    logoutRedirect = vi.fn(async () => {});
    constructor(public config: unknown) {
      msal.instances.push(this);
    }
    getActiveAccount() {
      return this.active;
    }
    setActiveAccount(account: FakeAccount | null) {
      this.active = account;
    }
    getAllAccounts() {
      return msal.accounts;
    }
  }
  return { PublicClientApplication, InteractionRequiredAuthError, CacheLookupPolicy: { AccessTokenAndRefreshToken: 2 } };
});

const config: PublicConfig = {
  authMode: 'entra',
  tenantId: 'tenant-1',
  clientId: 'client-1',
  apiScope: 'api://lab-backoffice/Lab.Manage',
  portalUrl: 'https://portal.example.com',
  version: '1.0.0',
};
const ada: FakeAccount = { homeAccountId: 'ada-home', username: 'ada@contoso.com' };

beforeEach(() => {
  msal.accounts = [];
  msal.redirectResult = null;
  msal.silentResult = () => Promise.resolve({ accessToken: 'token-1' });
  msal.instances = [];
});

describe('startEntraAuth', () => {
  it('configures MSAL for the tenant and redirects to sign in when nobody is signed in', async () => {
    const { auth, signedIn } = await startEntraAuth(config);
    const instance = msal.instances[0];

    expect(instance.config).toEqual({
      auth: { clientId: 'client-1', authority: 'https://login.microsoftonline.com/tenant-1', redirectUri: window.location.origin },
      cache: { cacheLocation: 'sessionStorage' },
    });
    expect(signedIn).toBe(false);

    await auth.login();
    await auth.login();
    expect(instance.loginRedirect).toHaveBeenCalledOnce();
    expect(instance.loginRedirect).toHaveBeenCalledWith({ scopes: ['api://lab-backoffice/Lab.Manage'] });
  });

  it('acquires API tokens silently for the signed-in account', async () => {
    msal.accounts = [ada];
    const { auth, signedIn } = await startEntraAuth(config);

    expect(signedIn).toBe(true);
    await expect(auth.getToken()).resolves.toBe('token-1');
    expect(msal.instances[0].acquireTokenSilent).toHaveBeenCalledWith({
      scopes: ['api://lab-backoffice/Lab.Manage'],
      account: ada,
      cacheLookupPolicy: 2, // AccessTokenAndRefreshToken: no hidden iframe (CSP frame-ancestors 'none')
    });
  });

  it('falls back to acquireTokenRedirect when interaction is required', async () => {
    msal.accounts = [ada];
    msal.silentResult = () => Promise.reject(new InteractionRequiredAuthError('interaction_required', 'Sign in again'));
    const { auth } = await startEntraAuth(config);

    await expect(auth.getToken()).rejects.toBeInstanceOf(SignInRedirectError);
    expect(msal.instances[0].acquireTokenRedirect).toHaveBeenCalledWith({ scopes: ['api://lab-backoffice/Lab.Manage'], account: ada });
  });

  it('signs in again on 401, but not right after a sign-in (no redirect loop)', async () => {
    msal.accounts = [ada];
    const cached = await startEntraAuth(config);
    await cached.auth.reauthenticate();
    expect(msal.instances[0].loginRedirect).toHaveBeenCalledOnce();

    msal.redirectResult = { account: ada };
    const fresh = await startEntraAuth(config);
    await expect(fresh.auth.reauthenticate()).rejects.toThrow(/rejected your token/);
    expect(msal.instances[1].loginRedirect).not.toHaveBeenCalled();
  });

  it('signs out with a redirect back to the app', async () => {
    msal.accounts = [ada];
    const { auth } = await startEntraAuth(config);
    await auth.signOut();
    expect(msal.instances[0].logoutRedirect).toHaveBeenCalledWith({ account: ada, postLogoutRedirectUri: window.location.origin });
  });
});
