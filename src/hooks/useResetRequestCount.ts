import { useEffect, useState } from 'react';
import { listPasswordResetRequests } from '../api/students';

const REFRESH_MS = 60_000;

/** Pending password-reset requests, reloaded every minute while `active` (teachers only). */
export function useResetRequestCount(active: boolean): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!active) return;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      listPasswordResetRequests()
        .then(({ requests }) => setCount(requests.length))
        .catch(() => {}); // A badge only; the admin page reports errors.
    };
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, [active]);

  return count;
}
