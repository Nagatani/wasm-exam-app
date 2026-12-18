import { Navigate } from '../lib/router';
import { useNavigate } from '../lib/routerContext';
import { useAuth } from '../contexts/useAuth';
import { useLogout } from '../hooks/useLogout';
import { ChangePasswordForm } from '../components/ChangePasswordForm';

/**
 * The forced first-login password change (`mustChangePassword`; ProtectedRoute
 * sends every other page here until it's done). A standalone card like the
 * login page, deliberately without the app menu so the student can't wander
 * off first — only logout, for a shared PC or the wrong account. An ordinary
 * change lives in the settings page (/settings/password), so an account
 * without the flag is sent there.
 */
export function ChangePasswordPage() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const { logout, error: logoutError } = useLogout();

  if (profile && !profile.mustChangePassword) return <Navigate to="/settings/password" replace />;

  return (
    <div className="page flex items-center justify-center">
      <div className="card card--flush w-full max-w-sm p-6">
        <h1 className="page-title mb-2">パスワードの変更</h1>
        <p className="callout callout--caution mb-4 p-2 text-sm text-caution">
          初回ログインです。配布された初期パスワードを、自分だけが知るパスワードに変更してください。
        </p>
        <ChangePasswordForm forced onChanged={() => navigate('/', { replace: true })} />
        <div className="mt-4 text-center text-sm">
          <button type="button" className="link" onClick={() => void logout()}>
            ログアウト
          </button>
          {logoutError && (
            <p role="alert" className="mt-2 text-danger">
              {logoutError}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
