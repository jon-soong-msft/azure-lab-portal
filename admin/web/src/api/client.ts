/** Error thrown for any non-2xx answer from the backoffice API. */
export class ApiError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export interface ApiAuth {
  /** Returns a bearer token, or null when the API needs none (dev mode). */
  getToken: () => Promise<string | null>;
  /** Called when the API answers 401, for example to start an interactive sign-in. */
  onUnauthorized?: () => void;
}

export interface RequestOptions {
  signal?: AbortSignal;
  /** Send no Authorization header (public endpoints such as /config.json and /api/version). */
  anonymous?: boolean;
}

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

const noAuth: ApiAuth = { getToken: async () => null };
let currentAuth: ApiAuth = noAuth;

/** Sets how API calls are authenticated. Pass null for dev mode (no Authorization header). */
export function configureApi(auth: ApiAuth | null): void {
  currentAuth = auth ?? noAuth;
}

const statusMessages: Record<number, string> = {
  400: 'The request was not valid.',
  401: 'You are not signed in.',
  403: 'You do not have permission to do this.',
  404: 'Not found.',
  409: 'This action is not allowed in the current state.',
  502: 'An Azure or Microsoft Graph request failed. Try again in a moment.',
};

async function toApiError(response: Response): Promise<ApiError> {
  let message = '';
  let details: unknown;
  try {
    const text = await response.text();
    const type = response.headers.get('content-type') ?? '';
    if (text && type.includes('json')) {
      const body = JSON.parse(text) as { error?: unknown; message?: unknown; details?: unknown };
      if (typeof body.error === 'string') message = body.error;
      else if (typeof body.message === 'string') message = body.message;
      details = body.details;
    } else if (text && type.startsWith('text/plain') && text.length <= 500) {
      message = text.trim();
    }
  } catch {
    // Unreadable or malformed body: fall back to a message based on the status code.
  }
  const fallback = statusMessages[response.status] ?? `Request failed (${response.status}${response.statusText ? ` ${response.statusText}` : ''}).`;
  return new ApiError(response.status, message || fallback, details);
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

async function send(method: HttpMethod, path: string, body: unknown, options: RequestOptions, accept = 'application/json'): Promise<Response> {
  const headers: Record<string, string> = { Accept: accept };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (!options.anonymous) {
    const token = await currentAuth.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: options.signal,
      credentials: 'same-origin',
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ApiError(0, 'Could not reach the backoffice API. Check your connection and try again.');
  }

  if (!response.ok) {
    const error = await toApiError(response);
    if (response.status === 401 && !options.anonymous) currentAuth.onUnauthorized?.();
    throw error;
  }
  return response;
}

async function request<T>(method: HttpMethod, path: string, body: unknown, options: RequestOptions): Promise<T> {
  const response = await send(method, path, body, options);
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Fetches a file with the current credentials and saves it through the browser. */
async function download(path: string, filename: string, options: RequestOptions = {}): Promise<void> {
  const response = await send('GET', path, undefined, options, '*/*');
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Give the browser a moment to start the download before releasing the blob.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export const api = {
  get: <T>(path: string, options: RequestOptions = {}) => request<T>('GET', path, undefined, options),
  /** POST always sends a JSON body ({} by default) so the server can rely on req.body. */
  post: <T>(path: string, body: unknown = {}, options: RequestOptions = {}) => request<T>('POST', path, body, options),
  patch: <T>(path: string, body: unknown, options: RequestOptions = {}) => request<T>('PATCH', path, body, options),
  del: <T = void>(path: string, options: RequestOptions = {}) => request<T>('DELETE', path, undefined, options),
  download,
};

/** A readable message for any thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return 'Something went wrong.';
}
