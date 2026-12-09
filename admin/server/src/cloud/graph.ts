import { randomBytes } from 'node:crypto';
import type { TokenCredential } from '@azure/identity';
import type { LabAccount } from './cloud';

export class GraphError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

const GRAPH = 'https://graph.microsoft.com/v1.0';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** App-only Microsoft Graph client for lab accounts, run as the backoffice managed identity. */
export class Graph {
  constructor(private credential: TokenCredential, private fetchImpl: typeof fetch = fetch) {}

  async call<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.credential.getToken('https://graph.microsoft.com/.default');
      if (!token) throw new GraphError('Could not get a Microsoft Graph token', 401);
      const res = await this.fetchImpl(path.startsWith('http') ? path : `${GRAPH}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token.token}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      // New users take a moment to replicate; Graph also throttles with 429.
      if ((res.status === 429 || res.status >= 500 || (res.status === 404 && attempt < 3 && method !== 'DELETE')) && attempt < 5) {
        await sleep((Number(res.headers.get('retry-after')) || 2 ** attempt * 2) * 1000);
        continue;
      }
      const text = await res.text();
      const json = text ? JSON.parse(text) : undefined;
      if (!res.ok) {
        const err = (json as { error?: { code?: string; message?: string } })?.error;
        throw new GraphError(err?.message ?? `Microsoft Graph returned ${res.status}`, res.status, err?.code);
      }
      return json as T;
    }
  }

  async auMembers(auId: string): Promise<LabAccount[]> {
    const accounts: LabAccount[] = [];
    let next: string | undefined = `/directory/administrativeUnits/${auId}/members/microsoft.graph.user?$select=id,userPrincipalName,displayName,accountEnabled&$top=999`;
    while (next) {
      const page: { value: { id: string; userPrincipalName: string; displayName?: string; accountEnabled?: boolean }[]; '@odata.nextLink'?: string } = await this.call('GET', next);
      for (const u of page.value) accounts.push({ objectId: u.id, upn: u.userPrincipalName, displayName: u.displayName, accountEnabled: u.accountEnabled });
      next = page['@odata.nextLink'];
    }
    return accounts;
  }

  async createUser(upn: string, displayName: string): Promise<LabAccount> {
    const password = `${randomBytes(18).toString('base64url')}aA1!`;
    const user = await this.call<{ id: string; userPrincipalName: string }>('POST', '/users', {
      accountEnabled: false,
      displayName,
      mailNickname: upn.split('@')[0].replace(/[^A-Za-z0-9._-]/g, ''),
      userPrincipalName: upn,
      // Attendees sign in with a Temporary Access Pass; nobody ever sees this password.
      passwordProfile: { forceChangePasswordNextSignIn: false, password },
    });
    return { objectId: user.id, upn: user.userPrincipalName, displayName, accountEnabled: false };
  }

  async addToAdministrativeUnit(auId: string, objectId: string): Promise<void> {
    try {
      await this.call('POST', `/directory/administrativeUnits/${auId}/members/$ref`, { '@odata.id': `${GRAPH}/directoryObjects/${objectId}` });
    } catch (e) {
      // Already a member.
      if (!(e instanceof GraphError && e.status === 400 && /already exist/i.test(e.message))) throw e;
    }
  }

  async deleteUser(objectId: string): Promise<void> {
    try {
      await this.call('DELETE', `/users/${objectId}`);
    } catch (e) {
      if (!(e instanceof GraphError && e.status === 404)) throw e;
    }
  }

  updateUser(objectId: string, patch: Record<string, unknown>): Promise<unknown> {
    return this.call('PATCH', `/users/${objectId}`, patch);
  }

  async deleteTaps(objectId: string): Promise<void> {
    const existing = await this.call<{ value: { id: string }[] }>('GET', `/users/${objectId}/authentication/temporaryAccessPassMethods`);
    for (const m of existing.value) await this.call('DELETE', `/users/${objectId}/authentication/temporaryAccessPassMethods/${m.id}`);
  }

  async issueTap(objectId: string, minutes: number): Promise<{ tap: string; expiresAt: string }> {
    await this.deleteTaps(objectId);
    const created = await this.call<{ temporaryAccessPass: string; startDateTime?: string; lifetimeInMinutes: number }>(
      'POST',
      `/users/${objectId}/authentication/temporaryAccessPassMethods`,
      { lifetimeInMinutes: minutes, isUsableOnce: false },
    );
    const start = created.startDateTime ? Date.parse(created.startDateTime) : Date.now();
    return { tap: created.temporaryAccessPass, expiresAt: new Date(start + created.lifetimeInMinutes * 60_000).toISOString() };
  }

  async revokeSessions(objectId: string): Promise<void> {
    await this.call('POST', `/users/${objectId}/revokeSignInSessions`);
  }
}
