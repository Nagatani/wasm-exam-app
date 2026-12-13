import type { ReactNode } from 'react';
import { Navigate } from '../lib/router';
import { useLocation } from '../lib/routerContext';
import { useAuth } from '../contexts/useAuth';
import type { UserRole } from '../types/user';
import { loginPathFor } from '../lib/returnPath';

interface ProtectedRouteProps {
  children: ReactNode;
  role?: UserRole;
  // Routes that stay reachable even when the account must change its password
  // (the change-password page itself).
  allowPasswordChangePending?: boolean;
}

export function ProtectedRoute({ children, role, allowPasswordChangePending }: ProtectedRouteProps) {
  const { profile, loading, unreachable, retry } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-mp-bg text-mp-muted">
        読み込み中...
      </div>
    );
  }

  if (!profile && unreachable) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-mp-bg p-6 text-center text-mp-fg">
        <p>サーバーに接続できませんでした。自動で再接続を試みています。</p>
        <button
          type="button"
          onClick={retry}
          className="rounded bg-mp-cyan px-4 py-2 text-sm font-bold text-mp-btn-fg"
        >
          今すぐ再接続する
        </button>
      </div>
    );
  }

  if (!profile) {
    return <Navigate to={loginPathFor(location.pathname + location.search)} replace />;
  }

  if (
    profile.mustChangePassword &&
    !allowPasswordChangePending &&
    location.pathname !== '/change-password'
  ) {
    return <Navigate to="/change-password" replace />;
  }

  if (role && profile.role !== role) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}
