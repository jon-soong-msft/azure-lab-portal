import type { ReactElement } from 'react';
import { render, screen, within } from '@testing-library/react';
import type { ByRoleMatcher, ByRoleOptions } from '@testing-library/react';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import type { Mock } from 'vitest';
import { SessionContext, devAuth } from '../auth/session';
import type { Session } from '../auth/session';

export const testSession: Session = {
  config: {
    authMode: 'dev',
    tenantId: '',
    clientId: '',
    apiScope: '',
    portalUrl: 'https://portal.example.com',
    version: '1.2.3',
  },
  me: { name: 'Ada Instructor', upn: 'ada@contoso.com', oid: 'oid-ada', roles: ['Lab.Instructor'] },
  auth: devAuth,
};

export interface RenderOptions {
  /** Initial URL. */
  route?: string;
  /** Route pattern the element is mounted at. */
  path?: string;
  session?: Session;
}

/** Renders inside FluentProvider, a signed-in session and a MemoryRouter. */
export function renderWithProviders(ui: ReactElement, { route = '/', path = '*', session = testSession }: RenderOptions = {}) {
  return render(
    <FluentProvider theme={webLightTheme}>
      <SessionContext.Provider value={session}>
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route path={path} element={ui} />
          </Routes>
        </MemoryRouter>
      </SessionContext.Provider>
    </FluentProvider>,
  );
}

export interface MockResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface MockRequest {
  method: string;
  url: string;
  body: unknown;
  headers: Record<string, string>;
}

export type MockHandler = MockResponse | ((request: MockRequest) => MockResponse);

export type FetchMock = Mock<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>;

function toResponse({ status = 200, body, headers = {} }: MockResponse): Response {
  if (status === 204) return new Response(null, { status });
  return new Response(body === undefined ? '' : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

/**
 * Replaces global fetch with a router keyed by "METHOD /path?query".
 * Unknown requests answer 404 so a missing mock shows up as an error in the UI instead of hanging.
 */
export function mockFetch(routes: Record<string, MockHandler>): FetchMock {
  const fetchMock: FetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? `${input.pathname}${input.search}` : input.url;
    const method = (init.method ?? 'GET').toUpperCase();
    const handler = routes[`${method} ${url}`];
    if (!handler) return toResponse({ status: 404, body: { error: `No mock for ${method} ${url}` } });
    const request: MockRequest = {
      method,
      url,
      body: typeof init.body === 'string' && init.body ? JSON.parse(init.body) : undefined,
      headers: (init.headers ?? {}) as Record<string, string>,
    };
    return toResponse(typeof handler === 'function' ? handler(request) : handler);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Calls made with the given method and URL. */
export function callsTo(fetchMock: FetchMock, method: string, url: string): RequestInit[] {
  return fetchMock.mock.calls
    .filter(([input, init]) => String(input) === url && (init?.method ?? 'GET').toUpperCase() === method)
    .map(([, init]) => init ?? {});
}

/** The parsed JSON body of the last matching call. */
export function lastBody<T = unknown>(fetchMock: FetchMock, method: string, url: string): T {
  const calls = callsTo(fetchMock, method, url);
  const init = calls[calls.length - 1];
  if (!init) throw new Error(`No ${method} ${url} call`);
  return JSON.parse(String(init.body)) as T;
}

/** Replaces navigator.clipboard (after userEvent.setup(), which installs its own stub). */
export function mockClipboard() {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText } });
  return writeText;
}

/**
 * Finds the open Fluent dialog and returns queries scoped to it that include aria-hidden elements.
 * Fluent's focus manager (Tabster) marks a new modal aria-hidden until it activates it, which can take seconds in jsdom on a
 * busy machine. These tests cover the confirmation flow; the dialog's accessibility is Fluent's responsibility.
 */
export async function findDialog() {
  const dialog = await screen.findByRole('dialog', { hidden: true });
  const scoped = within(dialog);
  type RoleOptions = Omit<ByRoleOptions, 'hidden'>;
  return {
    element: dialog,
    getByRole: (role: ByRoleMatcher, options?: RoleOptions) => scoped.getByRole(role, { ...options, hidden: true }),
    findByRole: (role: ByRoleMatcher, options?: RoleOptions) => scoped.findByRole(role, { ...options, hidden: true }),
    findByText: scoped.findByText,
  };
}
