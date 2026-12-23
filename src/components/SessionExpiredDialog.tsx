import { useRef, useState, type FormEvent } from 'react';
import { logIn } from '../api/auth';
import { ApiError } from '../api/client';
import { useAuth } from '../contexts/useAuth';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { PasswordField } from './PasswordField';

/**
 * Shown over the current page when the server no longer accepts the session
 * (expired, signed out by a teacher, password re-issued). The page stays
 * mounted, so nothing typed is lost: after logging in again as the same user
 * the exam's autosave simply succeeds on its next retry. It can't be
 * dismissed — nothing on the page works without a session.
 */
export function SessionExpiredDialog({ studentNumber }: { studentNumber: string }) {
  const { refresh } = useAuth();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const dialogRef = useRef<HTMLFormElement>(null);
  useDialogFocus(true, dialogRef, () => {});

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await logIn(studentNumber, password);
      await refresh(); // closes this dialog
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ログインに失敗しました。');
      setSubmitting(false);
    }
  }

  return (
    <div className="dialog-backdrop">
      <div className="absolute inset-0 bg-scrim" />
      <form
        ref={dialogRef}
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-expired-title"
        aria-describedby="session-expired-message"
        className="card relative w-full max-w-sm shadow-xl"
      >
        <h2 id="session-expired-title" className="mb-2 text-base font-bold">
          もう一度ログインしてください
        </h2>
        <p id="session-expired-message" className="mb-4 text-sm text-muted">
          ログインの有効期限が切れたか、ログアウトされました。入力中の内容はこの画面に残っています。ログインすると続きから再開できます。
        </p>
        <p className="mb-3 text-sm">
          学籍番号: <strong>{studentNumber}</strong>
        </p>
        <PasswordField
          id="session-password"
          label="パスワード"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          invalid={Boolean(error)}
          describedBy={error ? 'session-expired-error' : undefined}
          required
        />
        {error && (
          <p id="session-expired-error" role="alert" className="mb-3 text-sm text-danger">
            {error}
          </p>
        )}
        <button type="submit" disabled={submitting} className="btn btn--primary btn--lg btn--block">
          {submitting ? 'ログイン中...' : 'ログインして続ける'}
        </button>
        <p className="mt-3 text-xs text-muted">
          パスワードが再発行された場合は、新しい初期パスワードを入力してください。別の人が使う場合は、このタブを閉じてください。
        </p>
      </form>
    </div>
  );
}
