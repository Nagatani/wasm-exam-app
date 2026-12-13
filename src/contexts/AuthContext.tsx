import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { fetchMe } from '../api/auth';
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
  const retryStepRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    const user = await fetchMe();
    setProfile(user);
    setUnreachable(false);
  }, []);

  const initialLoad = useCallback(async () => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
    try {
      await refresh();
      retryStepRef.current = 0;
    } catch {
      setUnreachable(true);
      const delay = RETRY_STEPS_MS[Math.min(retryStepRef.current, RETRY_STEPS_MS.length - 1)];
      retryStepRef.current += 1;
      retryTimerRef.current = setTimeout(() => void initialLoad(), delay);
    } finally {
      setLoading(false);
    }
  }, [refresh]);

  useEffect(() => {
    void initialLoad();
    return () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, [initialLoad]);

  const retry = useCallback(() => {
    retryStepRef.current = 0;
    void initialLoad();
  }, [initialLoad]);

  return (
    <AuthContext.Provider value={{ profile, loading, unreachable, refresh, retry }}>
      {children}
    </AuthContext.Provider>
  );
}
