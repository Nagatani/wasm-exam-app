import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client';

// Waits before loading a page's data again after a connection or server
// failure (the last one repeats).
const LOAD_RETRY_STEPS_MS = [2_000, 5_000, 10_000, 30_000] as const;

/**
 * Loading a page's data again: `loadCount` goes into the loading effect's
 * dependencies. After a failure the page says so with `loadFailed(err)`: no
 * answer, or a server-side failure, is tried again by itself after a while.
 */
export function useLoadRetry() {
  const [loadCount, setLoadCount] = useState(0);
  const failuresRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const retryNow = useCallback(() => {
    clearTimeout(timerRef.current);
    setLoadCount((n) => n + 1);
  }, []);

  const loadFailed = useCallback(
    (err: unknown) => {
      clearTimeout(timerRef.current);
      if (!(err instanceof ApiError) || (err.status !== 0 && err.status < 500)) return;
      const step = Math.min(failuresRef.current, LOAD_RETRY_STEPS_MS.length - 1);
      failuresRef.current += 1;
      timerRef.current = setTimeout(retryNow, LOAD_RETRY_STEPS_MS[step]);
    },
    [retryNow],
  );

  // Loaded, or the page moved on to something else.
  const cancelRetry = useCallback(() => {
    clearTimeout(timerRef.current);
    failuresRef.current = 0;
  }, []);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  return { loadCount, retryNow, loadFailed, cancelRetry };
}
