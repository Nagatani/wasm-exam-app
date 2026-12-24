import { useState, type FormEvent } from 'react';
import { Link } from '../lib/router';
import { requestPasswordReset, resetPasswordWithRecoveryCode } from '../api/auth';
import { ApiError } from '../api/client';
import { PasswordField } from '../components/PasswordField';

type ResetMode = 'recovery' | 'request';

export function ForgotPasswordPage() {
  const [mode, setMode] = useState<ResetMode | null>(null);

  // One number for both forms: going back to the other keeps it.
  const [studentNumber, setStudentNumber] = useState('');

  // Recovery-code form state
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryDone, setRecoveryDone] = useState(false);
  const [recoverySubmitting, setRecoverySubmitting] = useState(false);

  // Teacher-approval request form state
  const [reqError, setReqError] = useState<string | null>(null);
  const [reqDone, setReqDone] = useState(false);
  const [reqSubmitting, setReqSubmitting] = useState(false);

  async function handleRecoverySubmit(e: FormEvent) {
    e.preventDefault();
    setRecoveryError(null);
    if (newPassword.length < 8) {
      setRecoveryError('新しいパスワードは8文字以上で入力してください。');
      return;
    }
    if (newPassword !== confirmPassword) {
      setRecoveryError('新しいパスワード（確認）が一致しません。');
      return;
    }
    setRecoverySubmitting(true);
    try {
      await resetPasswordWithRecoveryCode(studentNumber.trim(), recoveryCode.trim(), newPassword);
      setRecoveryDone(true);
    } catch (err) {
      setRecoveryError(err instanceof ApiError ? err.message : 'パスワードの再設定に失敗しました。');
    } finally {
      setRecoverySubmitting(false);
    }
  }

  async function handleRequestSubmit(e: FormEvent) {
    e.preventDefault();
    setReqError(null);
    setReqSubmitting(true);
    try {
      await requestPasswordReset(studentNumber.trim());
      setReqDone(true);
    } catch (err) {
      setReqError(err instanceof ApiError ? err.message : '申請の送信に失敗しました。');
    } finally {
      setReqSubmitting(false);
    }
  }

  return (
    <div className="auth-bg flex min-h-screen items-center justify-center px-4 py-12">
      <div className="auth-card max-w-md">
        <div className="mb-5 text-center">
          <h1 className="page-title">パスワードの再設定</h1>
          <p className="mt-1 text-xs text-muted">
            事前に控えたリカバリーコードで再設定するか、担当の先生へ再発行を申請できます。
          </p>
        </div>

        {mode === null ? (
          <div role="group" aria-labelledby="recovery-question" className="space-y-3">
            <h2 id="recovery-question" className="text-center text-sm font-bold">
              リカバリーコードを控えていますか？
            </h2>
            <p className="text-xs text-muted">
              設定画面で発行した「XXXX-XXXX-XXXX」の形のコードです。発行した覚えがなければ、持っていません。
            </p>
            <button type="button" className="btn btn--outline btn--xl btn--block" onClick={() => setMode('recovery')}>
              はい、コードで再設定する
            </button>
            <button type="button" className="btn btn--outline btn--xl btn--block" onClick={() => setMode('request')}>
              いいえ、先生に再発行を申請する
            </button>
          </div>
        ) : mode === 'recovery' ? (
          recoveryDone ? (
            <div role="status" aria-live="polite" className="space-y-4 text-sm">
              <p className="callout callout--success p-3 text-default">
                パスワードを再設定しました。新しいパスワードでログインしてください。
              </p>
              <Link
                to="/login"
                className="btn btn--primary btn--xl btn--block block text-center"
              >
                ログイン画面へ戻る
              </Link>
            </div>
          ) : (
            <form onSubmit={handleRecoverySubmit}>
              <label className="field-label" htmlFor="recovery-student-id">
                学籍番号（教員ID）
              </label>
              <input
                id="recovery-student-id"
                className="input input--lg mb-3 w-full"
                value={studentNumber}
                onChange={(e) => setStudentNumber(e.target.value)}
                autoComplete="username"
                aria-invalid={Boolean(recoveryError)}
                aria-describedby={recoveryError ? 'recovery-error' : undefined}
                required
              />

              <label className="field-label" htmlFor="recovery-code">
                リカバリーコード
              </label>
              <input
                id="recovery-code"
                className="input input--lg mb-3 w-full font-mono uppercase"
                placeholder="XXXX-XXXX-XXXX"
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value)}
                autoComplete="one-time-code"
                aria-invalid={Boolean(recoveryError)}
                aria-describedby={recoveryError ? 'recovery-error' : undefined}
                required
              />

              <PasswordField
                id="recovery-new-password"
                label="新しいパスワード（8文字以上）"
                value={newPassword}
                onChange={setNewPassword}
                autoComplete="new-password"
                invalid={Boolean(recoveryError)}
                describedBy={recoveryError ? 'recovery-error' : undefined}
                required
              />

              <PasswordField
                id="recovery-confirm-password"
                label="新しいパスワード（確認）"
                value={confirmPassword}
                onChange={setConfirmPassword}
                autoComplete="new-password"
                invalid={Boolean(recoveryError)}
                describedBy={recoveryError ? 'recovery-error' : undefined}
                required
              />

              {recoveryError && (
                <p id="recovery-error" role="alert" className="mb-4 text-sm text-danger">
                  {recoveryError}
                </p>
              )}

              <button
                type="submit"
                disabled={recoverySubmitting}
                className="btn btn--primary btn--xl btn--block"
              >
                {recoverySubmitting ? '再設定中...' : 'パスワードを再設定する'}
              </button>
            </form>
          )
        ) : reqDone ? (
          <div role="status" aria-live="polite" className="space-y-4 text-sm">
            <p className="callout callout--success p-3 text-default">
              申請を受け付けました。授業中などに担当の先生へ伝え、新しい初期パスワードの発行を受けてください。
            </p>
            <Link
              to="/login"
              className="btn btn--primary btn--xl btn--block block text-center"
            >
              ログイン画面へ戻る
            </Link>
          </div>
        ) : (
          <form onSubmit={handleRequestSubmit}>
            <p className="mb-3 text-xs text-muted">
              リカバリーコードを持っていない生徒向けの申請です。担当の先生が管理者メニューから承認すると、新しい初期パスワードが発行されます（教員アカウントは管理者に問い合わせてください）。
            </p>

            <label className="field-label" htmlFor="req-student-id">
              学籍番号
            </label>
            <input
              id="req-student-id"
              className="input input--lg mb-4 w-full"
              value={studentNumber}
              onChange={(e) => setStudentNumber(e.target.value)}
              autoComplete="username"
              aria-invalid={Boolean(reqError)}
              aria-describedby={reqError ? 'req-error' : undefined}
              required
            />

            {reqError && (
              <p id="req-error" role="alert" className="mb-4 text-sm text-danger">
                {reqError}
              </p>
            )}

            <button
              type="submit"
              disabled={reqSubmitting}
              className="btn btn--primary btn--xl btn--block"
            >
              {reqSubmitting ? '送信中...' : '再発行を申請する'}
            </button>
          </form>
        )}

        {mode !== null && !recoveryDone && !reqDone && (
          <p className="mt-4 text-center text-sm">
            <button type="button" className="link" onClick={() => setMode(mode === 'recovery' ? 'request' : 'recovery')}>
              {mode === 'recovery' ? 'コードがないので、先生に申請する' : 'リカバリーコードがあるので、自分で再設定する'}
            </button>
          </p>
        )}

        <p className="mt-5 text-center text-sm text-muted">
          <Link to="/login" className="link font-semibold">
            ログイン画面に戻る
          </Link>
        </p>
      </div>
    </div>
  );
}
