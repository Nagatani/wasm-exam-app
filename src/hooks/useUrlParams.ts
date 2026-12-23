import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate } from '../lib/routerContext';

/**
 * The page's query string as its state (filters, order), so a reload or a
 * shared link shows the same thing. `set` merges a patch ('' removes a key)
 * without adding a history entry.
 */
export function useUrlParams(): [URLSearchParams, (patch: Record<string, string>) => void] {
  const { search } = useLocation();
  const navigate = useNavigate();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const set = useCallback(
    (patch: Record<string, string>) => {
      const next = new URLSearchParams(window.location.search);
      for (const [key, value] of Object.entries(patch)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      const query = next.toString();
      navigate(`${window.location.pathname}${query ? `?${query}` : ''}`, { replace: true });
    },
    [navigate],
  );
  return [params, set];
}
