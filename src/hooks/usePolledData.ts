import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client';
import { useLatestRef } from './useLatestRef';
import { useOnChange } from './useOnChange';

/**
 * Loads a page's data, and again every `intervalFor(data)` milliseconds while
 * the page is visible (null = not by itself). The data is replaced in place,
 * so filters and opened rows stay; a failed reload keeps the old data and only
 * sets `error`. `key` names what is loaded: another one starts over.
 */
export function usePolledData<T>(
  key: string,
  load: () => Promise<T>,
  intervalFor: (data: T) => number | null,
  failureMessage: string,
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [intervalMs, setIntervalMs] = useState<number | null>(null);
  const latest = useLatestRef({ load, intervalFor });
  const request = useRef(0);

  useOnChange(key, () => {
    setData(null);
    setError(null);
    setUpdatedAt(null);
    setIntervalMs(null);
  });

  const fetchNow = useCallback(() => {
    const id = ++request.current;
    // Ignores an answer once a newer request was made or the page left.
    const current = () => id === request.current;
    return latest.current
      .load()
      .then((next) => {
        if (!current()) return;
        setData(next);
        setUpdatedAt(Date.now());
        setIntervalMs(latest.current.intervalFor(next));
        setError(null);
      })
      .catch((err) => {
        if (current()) setError(err instanceof ApiError ? err.message : failureMessage);
      })
      .finally(() => {
        if (current()) setRefreshing(false);
      });
  }, [latest, failureMessage]);

  useEffect(() => {
    void fetchNow();
    const requests = request;
    return () => {
      requests.current += 1;
    };
  }, [key, fetchNow]);

  useEffect(() => {
    if (intervalMs === null) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void fetchNow();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, fetchNow]);

  const reload = useCallback(() => {
    setRefreshing(true);
    return fetchNow();
  }, [fetchNow]);

  return { data, error, updatedAt, refreshing, reload };
}
