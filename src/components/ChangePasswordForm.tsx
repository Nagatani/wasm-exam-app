import { useState, type FormEvent } from 'react';
import { changePassword } from '../api/auth';
import { ApiError } from '../api/client';
import { useAuth } from '../contexts/useAuth';
import { PasswordField } from './PasswordField';

/**
 * The password change form, shared by the settings page's パスワードの変更
 * (an ordinary change) and the forced first-login change (`forced`: the
 * current password is the distributed initial one, just typed to log in, so
 * it is asked for only once the server wants it — some minutes later).
 * `onChanged` runs after the change and the profile refresh.
 */
export function ChangePasswordForm({
  forced = false,
  onChanged,
}: {
  forced?: boolean;
  onChanged: () => void;
}) {
  const { refresh } = useAuth();
  const [askCurrent, setAskCurrent] = useState(!forced);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (next !== confirm) {
      setError('新しいパスワードが一致しません。');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await changePassword(askCurrent ? current : undefined, next);
      await refresh();
      setCurrent('');
      setNext('');
      setConfirm('');
      onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setAskCurrent(true);
      setError(err instanceof ApiError ? err.message : 'パスワードの変更に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      {askCurrent && (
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
      )}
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
        className={forced ? 'btn btn--primary btn--lg btn--block' : 'btn btn--primary'}
      >
        {submitting ? '変更中...' : 'パスワードを変更'}
      </button>
    </form>
  );
}
