import { useEffect, useRef } from 'react';

/**
 * Calls `callback` every `intervalMs` milliseconds, waiting for the previous call to settle first.
 * Pass null to pause. Ticks are skipped while the page is hidden.
 */
export function usePolling(callback: () => unknown, intervalMs: number | null): void {
  const latest = useRef(callback);
  useEffect(() => {
    latest.current = callback;
  });

  useEffect(() => {
    if (intervalMs === null || intervalMs <= 0) return;
    let stopped = false;
    let timer: number | undefined;
    const tick = async () => {
      if (document.visibilityState !== 'hidden') {
        try {
          await latest.current();
        } catch {
          // The callback reports its own errors; keep polling.
        }
      }
      if (!stopped) timer = window.setTimeout(tick, intervalMs);
    };
    timer = window.setTimeout(tick, intervalMs);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [intervalMs]);
}
