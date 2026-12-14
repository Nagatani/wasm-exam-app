import { useState, type FormEvent } from 'react';
import { useNavigate } from '../lib/routerContext';
import { changePassword } from '../api/auth';
import { ApiError } from '../api/client';
import { useAuth } from '../contexts/useAuth';
import { PasswordField } from '../components/PasswordField';
import { UserDrawer } from '../components/UserDrawer';

export function ChangePasswordPage() {
  const { profile, refresh } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const forced = profile?.mustChangePassword ?? false;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (next !== confirm) {
      setError('新しいパスワードが一致しません。');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await changePassword(current, next);
      await refresh();
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'パスワードの変更に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page flex items-center justify-center">
      <div className="card card--flush w-full max-w-sm p-6">
        <div className="mb-2 flex items-center justify-between">
          <h1 className="page-title">パスワードの変更</h1>
          <UserDrawer />
        </div>
        {forced && (
          <p className="callout callout--caution mb-4 p-2 text-sm text-caution">
            初回ログインです。配布された初期パスワードを、自分だけが知るパスワードに変更してください。
          </p>
        )}

        <form onSubmit={handleSubmit}>
          <PasswordField
            id="cur"
            label={forced ? '初期パスワード' : '現在のパスワード'}
            value={current}
            onChange={setCurrent}
            autoComplete="current-password"
            invalid={Boolean(error)}
            describedBy={error ? 'change-password-error' : undefined}
            required
          />
          <PasswordField
            id="new"
            label="新しいパスワード（8文字以上）"
            value={next}
            onChange={setNext}
            autoComplete="new-password"
            minLength={8}
            invalid={Boolean(error)}
            describedBy={error ? 'change-password-error' : undefined}
            required
          />
          <PasswordField
            id="cfm"
            label="新しいパスワード（確認）"
            value={confirm}
            onChange={setConfirm}
            autoComplete="new-password"
            minLength={8}
            invalid={Boolean(error)}
            describedBy={error ? 'change-password-error' : undefined}
            required
          />

          {error && (
            <p id="change-password-error" role="alert" className="mb-3 text-sm text-danger">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="btn btn--primary btn--lg btn--block"
          >
            {submitting ? '変更中...' : 'パスワードを変更'}
          </button>
        </form>
      </div>
    </div>
  );
}
