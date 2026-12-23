import { useEffect, useState, type FormEvent } from 'react';
import { Link } from '../lib/router';
import { useLocation, useNavigate } from '../lib/routerContext';
import { safeReturnPath } from '../lib/returnPath';
import { getSignupStatus, logIn } from '../api/auth';
import { ApiError } from '../api/client';
import { useAuth } from '../contexts/useAuth';
import { PasswordField } from '../components/PasswordField';

export function LoginPage() {
  const [studentId, setStudentId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { refresh } = useAuth();
  // Hide the signup link when the server has closed self-signup. Assume open
  // until told otherwise, so an unreachable server doesn't hide it.
  const [signupOpen, setSignupOpen] = useState(true);

  useEffect(() => {
    getSignupStatus()
      .then(({ signupOpen }) => setSignupOpen(signupOpen))
      .catch(() => {});
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await logIn(studentId, password);
      await refresh();
      // Back to the page that sent the user here (ProtectedRoute's ?next=).
      navigate(safeReturnPath(new URLSearchParams(location.search).get('next')));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ログインに失敗しました。');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-bg flex min-h-screen items-center justify-center px-4 py-12">
      <form
        onSubmit={handleSubmit}
        className="auth-card max-w-sm"
      >
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-tint text-xl font-bold text-accent">
            {'</>'}
          </div>
          <h1 className="page-title">プログラミング演習システム</h1>
        </div>

        <label className="field-label" htmlFor="studentId">
          学籍番号
        </label>
        <input
          id="studentId"
          className="input input--lg mb-4 w-full"
          value={studentId}
          onChange={(e) => setStudentId(e.target.value)}
          autoComplete="username"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'login-error' : undefined}
          required
        />

        <PasswordField
          id="password"
          label="パスワード"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          invalid={Boolean(error)}
          describedBy={error ? 'login-error' : undefined}
          required
        />

        {error && (
          <p id="login-error" role="alert" className="mb-4 text-sm text-danger">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="btn btn--primary btn--xl btn--block"
        >
          {submitting ? 'ログイン中...' : 'ログイン'}
        </button>

        <p className="mt-3 text-center text-xs text-muted">
          <Link to="/forgot-password" className="link font-semibold">
            パスワードを忘れた場合
          </Link>
        </p>

        {signupOpen ? (
          <p className="mt-4 text-center text-sm text-muted">
            アカウントをお持ちでない方は{' '}
            <Link to="/signup" className="link font-semibold">
              新規登録
            </Link>
          </p>
        ) : (
          <p className="mt-4 text-center text-xs text-muted">
            アカウントやパスワードが分からない場合は、担当の先生に問い合わせてください。
          </p>
        )}
      </form>
    </div>
  );
}
