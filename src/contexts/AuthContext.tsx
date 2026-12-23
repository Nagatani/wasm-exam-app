import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { fetchMe } from '../api/auth';
import { setSessionLostHandler } from '../api/client';
import type { UserProfile } from '../types/user';
import { AuthContext } from './authContextValue';

const RETRY_STEPS_MS = [2_000, 5_000, 10_000, 30_000];

// The hook lives in ./useAuth, the context object in ./authContextValue.
export function AuthProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  // The first /me failed for a reason other than "not signed in" (server
  // down, network blip). Not the same as logged out: ProtectedRoute shows a
  // retry screen instead of sending the user to the login page.
  const [unreachable, setUnreachable] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  // Bumped to load /me again: by the retry timer, or by `retry()`.
  const [loadCount, setLoadCount] = useState(0);
  const retryStepRef = useRef(0);

  const refresh = useCallback(
    () =>
      fetchMe().then((user) => {
        setProfile(user);
        setUnreachable(false);
        setSessionExpired(false);
      }),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    refresh()
      .then(() => {
        retryStepRef.current = 0;
      })
      .catch(() => {
        if (cancelled) return; // a newer load decides
        setUnreachable(true);
        const delay = RETRY_STEPS_MS[Math.min(retryStepRef.current, RETRY_STEPS_MS.length - 1)];
        retryStepRef.current += 1;
        timer = setTimeout(() => setLoadCount((n) => n + 1), delay);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [refresh, loadCount]);

  useEffect(() => {
    setSessionLostHandler(() => setSessionExpired(true));
    return () => setSessionLostHandler(null);
  }, []);

  const retry = useCallback(() => {
    retryStepRef.current = 0;
    setLoadCount((n) => n + 1);
  }, []);

  return (
    <AuthContext.Provider value={{ profile, loading, unreachable, sessionExpired, refresh, retry }}>
      {children}
    </AuthContext.Provider>
  );
}
