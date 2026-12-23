import type { ReactNode } from 'react';
import { Navigate } from '../lib/router';
import { useLocation } from '../lib/routerContext';
import { useAuth } from '../contexts/useAuth';
import type { UserRole } from '../types/user';
import { loginPathFor } from '../lib/returnPath';
import { SessionExpiredDialog } from './SessionExpiredDialog';

interface ProtectedRouteProps {
  children: ReactNode;
  role?: UserRole;
  // Routes that stay reachable even when the account must change its password
  // (the change-password page itself).
  allowPasswordChangePending?: boolean;
}

export function ProtectedRoute({ children, role, allowPasswordChangePending }: ProtectedRouteProps) {
  const { profile, loading, unreachable, sessionExpired, retry } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-base text-muted">
        読み込み中...
      </div>
    );
  }

  if (!profile && unreachable) {
    return (
      <div className="page flex flex-col items-center justify-center gap-3 text-center">
        <p>サーバーに接続できませんでした。自動で再接続を試みています。</p>
        <button
          type="button"
          onClick={retry}
          className="btn btn--primary btn--lg text-sm"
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

  return (
    <>
      {children}
      {sessionExpired && <SessionExpiredDialog studentNumber={profile.studentNumber} />}
    </>
  );
}
