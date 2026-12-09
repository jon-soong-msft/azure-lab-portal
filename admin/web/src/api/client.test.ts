import { afterEach, describe, expect, it, vi } from 'vitest';
import { callsTo, lastBody, mockFetch } from '../test/utils';
import { ApiError, api, configureApi } from './client';

afterEach(() => configureApi(null));

function headersOf(init: RequestInit): Record<string, string> {
  return init.headers as Record<string, string>;
}

describe('api client', () => {
  it('sends no Authorization header in dev mode', async () => {
    const fetchMock = mockFetch({ 'GET /api/labs': { body: [] } });
    configureApi(null);

    await expect(api.get('/api/labs')).resolves.toEqual([]);

    const [init] = callsTo(fetchMock, 'GET', '/api/labs');
    expect(headersOf(init).Authorization).toBeUndefined();
    expect(headersOf(init).Accept).toBe('application/json');
  });

  it('adds the bearer token when a token provider is configured (Entra mode)', async () => {
    const fetchMock = mockFetch({ 'GET /api/me': { body: { name: 'Ada' } }, 'GET /api/version': { body: { version: '1.0.0' } } });
    configureApi({ getToken: async () => 'token-123' });

    await api.get('/api/me');
    await api.get('/api/version', { anonymous: true });

    expect(headersOf(callsTo(fetchMock, 'GET', '/api/me')[0]).Authorization).toBe('Bearer token-123');
    expect(headersOf(callsTo(fetchMock, 'GET', '/api/version')[0]).Authorization).toBeUndefined();
  });

  it('throws an ApiError with the server message and status', async () => {
    mockFetch({ 'POST /api/labs/lab-1/actions/open': { status: 409, body: { error: 'Action open is not allowed in state deleting', details: { state: 'deleting' } } } });

    const error = await api.post('/api/labs/lab-1/actions/open').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, message: 'Action open is not allowed in state deleting', details: { state: 'deleting' } });
  });

  it('falls back to a status message when the body has no error', async () => {
    mockFetch({ 'GET /api/platform': { status: 502, body: {} } });
    await expect(api.get('/api/platform')).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/Azure/) });
  });

  it('reports 401 to the auth layer so it can sign in again', async () => {
    mockFetch({ 'GET /api/labs': { status: 401, body: { error: 'Not signed in' } } });
    const onUnauthorized = vi.fn();
    configureApi({ getToken: async () => 'expired', onUnauthorized });

    await expect(api.get('/api/labs')).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('sends JSON bodies (an empty object for bare POSTs) and handles 204', async () => {
    const fetchMock = mockFetch({
      'POST /api/templates/t1/archive': { status: 204 },
      'PATCH /api/labs/lab-1': { body: { id: 'lab-1' } },
    });

    await expect(api.post('/api/templates/t1/archive')).resolves.toBeUndefined();
    await api.patch('/api/labs/lab-1', { name: 'New name' });

    expect(lastBody(fetchMock, 'POST', '/api/templates/t1/archive')).toEqual({});
    expect(lastBody(fetchMock, 'PATCH', '/api/labs/lab-1')).toEqual({ name: 'New name' });
    expect(headersOf(callsTo(fetchMock, 'PATCH', '/api/labs/lab-1')[0])['Content-Type']).toBe('application/json');
  });

  it('wraps network failures in an ApiError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(api.get('/api/labs')).rejects.toMatchObject({ name: 'ApiError', status: 0 });
  });
});
