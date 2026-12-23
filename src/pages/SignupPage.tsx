import { useEffect, useState, type FormEvent } from 'react';
import { Link } from '../lib/router';
import { useNavigate } from '../lib/routerContext';
import { getSignupStatus, signUp } from '../api/auth';
import { ApiError } from '../api/client';
import { useAuth } from '../contexts/useAuth';
import { PasswordField } from '../components/PasswordField';

export function SignupPage() {
  const [studentId, setStudentId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const [signupOpen, setSignupOpen] = useState(true);

  useEffect(() => {
    getSignupStatus()
      .then(({ signupOpen }) => setSignupOpen(signupOpen))
      .catch(() => {});
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (password !== passwordConfirm) {
      setError('パスワードが一致しません。');
      return;
    }

    setSubmitting(true);
    try {
      await signUp(studentId, password, displayName.trim());
      // role は常にサーバー側で "STUDENT" 固定として作成される。
      await refresh();
      navigate('/');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '登録に失敗しました。');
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
          <h1 className="page-title">新規登録</h1>
        </div>

        {!signupOpen && (
          <p className="callout callout--caution mb-4 rounded-lg p-3 text-sm text-default">
            新規登録は現在受け付けていません。アカウントの発行は担当の先生に依頼してください。
          </p>
        )}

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
          aria-describedby={error ? 'signup-error' : undefined}
          required
        />

        <label className="field-label" htmlFor="displayName">
          氏名
        </label>
        <input
          id="displayName"
          className="input input--lg mb-4 w-full"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          autoComplete="name"
          maxLength={100}
          aria-describedby="displayName-help"
          required
        />
        <p id="displayName-help" className="mb-4 text-xs text-muted">
          先生の成績一覧に表示されます。あとから自分では変更できません。
        </p>

        <PasswordField
          id="password"
          label="パスワード"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          minLength={8}
          invalid={Boolean(error)}
          describedBy={error ? 'signup-error' : undefined}
          required
        />

        <PasswordField
          id="passwordConfirm"
          label="パスワード（確認）"
          value={passwordConfirm}
          onChange={setPasswordConfirm}
          autoComplete="new-password"
          minLength={8}
          invalid={Boolean(error)}
          describedBy={error ? 'signup-error' : undefined}
          required
        />

        {error && (
          <p id="signup-error" role="alert" className="mb-4 text-sm text-danger">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting || !signupOpen}
          className="btn btn--primary btn--xl btn--block"
        >
          {submitting ? '登録中...' : '登録する'}
        </button>

        <p className="mt-4 text-center text-sm text-muted">
          既にアカウントをお持ちの方は{' '}
          <Link to="/login" className="link font-semibold">
            ログイン
          </Link>
        </p>
      </form>
    </div>
  );
}
