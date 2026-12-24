import { useState } from 'react';
import { logOut } from '../api/auth';
import { useAuth } from '../contexts/useAuth';
import { useNavigate } from '../lib/routerContext';
import { clearActivityQueues, flushActivity } from './useActivityLog';
import { clearBackups } from '../lib/localBackup';
import { clearPlaygrounds } from '../lib/playground';

/**
 * Logout as the drawers do it: let the page persist or confirm first
 * (`beforeNavigate`), drop the browser-local code backups, end the session,
 * then go to the login page. `logout()` resolves to what happened: 'done',
 * 'cancelled' by the page, or 'failed' (the server couldn't be reached —
 * `error` says so).
 */
export function useLogout(beforeNavigate?: () => Promise<boolean>) {
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  async function logout(): Promise<'done' | 'cancelled' | 'failed'> {
    setError(null);
    if (beforeNavigate && !(await beforeNavigate())) return 'cancelled';
    // Don't leave unsaved answers behind for the next person on a shared PC
    // — even if the server can't be reached.
    clearBackups();
    clearPlaygrounds();
    try {
      // At most a moment: a dead connection must not hold up the logout.
      await Promise.race([flushActivity(), new Promise((resolve) => setTimeout(resolve, 2_000))]);
      await logOut();
      clearActivityQueues();
    } catch {
      // The session is still valid on the server: say so instead of looking
      // logged out (on a shared PC the next person would inherit it).
      setError('ログアウトできませんでした。通信状況を確認して、もう一度お試しください。');
      return 'failed';
    }
    // Straight to the login page (not ?next= this page: on a shared PC the
    // next person shouldn't land on it).
    navigate('/login');
    await refresh().catch(() => {});
    return 'done';
  }

  return { logout, error };
}
