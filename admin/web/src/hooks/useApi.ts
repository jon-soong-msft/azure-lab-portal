import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { usePolling } from './usePolling';

export interface ApiResource<T> {
  data: T | undefined;
  error: Error | undefined;
  /** True until the first answer (or error) for the current path. */
  loading: boolean;
  /** When the data was last refreshed successfully (epoch ms). */
  updatedAt: number | undefined;
  reload: () => Promise<void>;
  setData: (data: T) => void;
}

interface ResourceState<T> {
  path: string | null;
  data?: T;
  error?: Error;
  updatedAt?: number;
  settled: boolean;
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** Loads `path` with GET (pass null to skip) and optionally re-polls it every `pollMs`. */
export function useApi<T>(path: string | null, options: { pollMs?: number | null } = {}): ApiResource<T> {
  const [state, setState] = useState<ResourceState<T>>({ path, settled: false });
  const latestRequest = useRef(0);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    if (path === null) return;
    const requestId = ++latestRequest.current;
    try {
      const data = await api.get<T>(path);
      if (mounted.current && requestId === latestRequest.current) {
        setState({ path, data, settled: true, updatedAt: Date.now() });
      }
    } catch (error) {
      if (mounted.current && requestId === latestRequest.current) {
        // Keep the last good data so a failed refresh doesn't blank the page.
        setState((previous) => ({ ...(previous.path === path ? previous : { path }), error: toError(error), settled: true }));
      }
    }
  }, [path]);

  useEffect(() => {
    void reload();
  }, [reload]);

  usePolling(reload, path === null ? null : (options.pollMs ?? null));

  const setData = useCallback((data: T) => setState({ path, data, settled: true, updatedAt: Date.now() }), [path]);

  const current: ResourceState<T> = state.path === path ? state : { path, settled: false };
  return {
    data: current.data,
    error: current.error,
    loading: path !== null && !current.settled,
    updatedAt: current.updatedAt,
    reload,
    setData,
  };
}
