import type { TokenCredential } from '@azure/identity';

export class ArmError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

const ARM = 'https://management.azure.com';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ArmRequest {
  apiVersion: string;
  body?: unknown;
  query?: Record<string, string>;
}

/** Minimal Azure Resource Manager client: bearer auth, error mapping, and long-running operation polling. */
export class Arm {
  constructor(private credential: TokenCredential, private fetchImpl: typeof fetch = fetch) {}

  private async headers(): Promise<Record<string, string>> {
    const token = await this.credential.getToken(`${ARM}/.default`);
    if (!token) throw new ArmError('Could not get an Azure Resource Manager token', 401);
    return { Authorization: `Bearer ${token.token}`, 'Content-Type': 'application/json' };
  }

  url(path: string, req: ArmRequest): string {
    const u = new URL(path.startsWith('http') ? path : `${ARM}${path}`);
    u.searchParams.set('api-version', req.apiVersion);
    for (const [k, v] of Object.entries(req.query ?? {})) u.searchParams.set(k, v);
    return u.toString();
  }

  async raw(method: string, url: string, body?: unknown): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetchImpl(url, { method, headers: await this.headers(), body: body === undefined ? undefined : JSON.stringify(body) });
      // Throttling and transient gateway errors: back off and retry a few times.
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        const retryAfter = Number(res.headers.get('retry-after')) || 2 ** attempt * 2;
        await sleep(Math.min(60, retryAfter) * 1000);
        continue;
      }
      return res;
    }
  }

  async request<T = unknown>(method: string, path: string, req: ArmRequest): Promise<{ status: number; headers: Headers; body: T }> {
    const res = await this.raw(method, this.url(path, req), req.body);
    const text = await res.text();
    const body = (text ? JSON.parse(text) : undefined) as T;
    if (!res.ok) throw toError(res.status, body);
    return { status: res.status, headers: res.headers, body };
  }

  async get<T = unknown>(path: string, apiVersion: string, query?: Record<string, string>): Promise<T | undefined> {
    try {
      return (await this.request<T>('GET', path, { apiVersion, query })).body;
    } catch (e) {
      if (e instanceof ArmError && e.status === 404) return undefined;
      throw e;
    }
  }

  /** Follows nextLink pages and concatenates `value` arrays. */
  async list<T = unknown>(path: string, apiVersion: string, query?: Record<string, string>): Promise<T[]> {
    const items: T[] = [];
    let next: string | undefined = this.url(path, { apiVersion, query });
    while (next) {
      const res = await this.raw('GET', next);
      const body = (await res.json()) as { value?: T[]; nextLink?: string };
      if (!res.ok) throw toError(res.status, body);
      items.push(...(body.value ?? []));
      next = body.nextLink;
    }
    return items;
  }

  /** Starts an operation and waits until Azure reports it finished. */
  async lro<T = unknown>(method: string, path: string, req: ArmRequest, timeoutMs = 30 * 60_000): Promise<T | undefined> {
    const first = await this.raw(method, this.url(path, req), req.body);
    const text = await first.text();
    const body = text ? JSON.parse(text) : undefined;
    if (!first.ok) {
      if (method === 'DELETE' && first.status === 404) return undefined;
      throw toError(first.status, body);
    }
    if (first.status !== 202 && first.status !== 201) return body as T;
    const asyncUrl = first.headers.get('azure-asyncoperation');
    const locationUrl = first.headers.get('location');
    if (!asyncUrl && !locationUrl) return body as T;
    const deadline = Date.now() + timeoutMs;
    let delay = (Number(first.headers.get('retry-after')) || 5) * 1000;
    while (Date.now() < deadline) {
      await sleep(Math.min(delay, 15_000));
      if (asyncUrl) {
        const res = await this.raw('GET', asyncUrl);
        const op = (await res.json().catch(() => ({}))) as { status?: string; error?: { code?: string; message?: string } };
        if (!res.ok) throw toError(res.status, op);
        if (op.status === 'Succeeded') return locationUrl ? (await this.followLocation<T>(locationUrl)) : (body as T);
        if (op.status === 'Failed' || op.status === 'Canceled') throw new ArmError(op.error?.message ?? `Operation ${op.status}`, 500, op.error?.code);
      } else if (locationUrl) {
        const res = await this.raw('GET', locationUrl);
        if (res.status === 202) {
          delay = (Number(res.headers.get('retry-after')) || 5) * 1000;
          continue;
        }
        const t = await res.text();
        const result = t ? JSON.parse(t) : undefined;
        if (!res.ok) throw toError(res.status, result);
        return result as T;
      }
    }
    throw new ArmError(`Timed out waiting for ${method} ${path}`, 504);
  }

  private async followLocation<T>(url: string): Promise<T | undefined> {
    const res = await this.raw('GET', url);
    const t = await res.text();
    return (t ? JSON.parse(t) : undefined) as T;
  }
}

function toError(status: number, body: unknown): ArmError {
  const err = (body as { error?: { code?: string; message?: string } })?.error;
  return new ArmError(err?.message ?? `Azure returned ${status}`, status, err?.code);
}
