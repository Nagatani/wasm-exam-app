import { useState, type FormEvent } from 'react';
import { Link } from '../lib/router';
import { requestPasswordReset, resetPasswordWithRecoveryCode } from '../api/auth';
import { ApiError } from '../api/client';
import { PasswordField } from '../components/PasswordField';

type ResetMode = 'recovery' | 'request';

export function ForgotPasswordPage() {
  const [mode, setMode] = useState<ResetMode>('recovery');

  // Recovery-code form state
  const [studentNumber, setStudentNumber] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryDone, setRecoveryDone] = useState(false);
  const [recoverySubmitting, setRecoverySubmitting] = useState(false);

  // Teacher-approval request form state
  const [reqStudentNumber, setReqStudentNumber] = useState('');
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
      await requestPasswordReset(reqStudentNumber.trim());
      setReqDone(true);
    } catch (err) {
      setReqError(err instanceof ApiError ? err.message : '申請の送信に失敗しました。');
    } finally {
      setReqSubmitting(false);
    }
  }

  return (
    <div className="auth-bg flex min-h-screen items-center justify-center px-4 py-12">
      <div className="relative w-full max-w-md rounded-2xl border border-mp-border/60 bg-mp-surface/85 p-8 shadow-2xl backdrop-blur-sm">
        <div className="mb-5 text-center">
          <h1 className="text-xl font-bold text-mp-cyan">パスワードの再設定</h1>
          <p className="mt-1 text-xs text-mp-muted">
            事前に控えたリカバリーコードで再設定するか、担当講師へ再発行を申請できます。
          </p>
        </div>

        <div
          role="group"
          aria-label="再設定の方法"
          className="mb-5 grid grid-cols-2 gap-1 rounded-lg border border-mp-border bg-mp-bg p-1"
        >
          <button
            type="button"
            aria-pressed={mode === 'recovery'}
            onClick={() => setMode('recovery')}
            className={`rounded-md px-2 py-1.5 text-xs font-bold transition ${
              mode === 'recovery'
                ? 'bg-mp-cyan text-mp-btn-fg'
                : 'text-mp-muted hover:text-mp-fg'
            }`}
          >
            リカバリーコードで再設定
          </button>
          <button
            type="button"
            aria-pressed={mode === 'request'}
            onClick={() => setMode('request')}
            className={`rounded-md px-2 py-1.5 text-xs font-bold transition ${
              mode === 'request'
                ? 'bg-mp-cyan text-mp-btn-fg'
                : 'text-mp-muted hover:text-mp-fg'
            }`}
          >
            講師に再発行を申請
          </button>
        </div>

        {mode === 'recovery' ? (
          recoveryDone ? (
            <div role="status" aria-live="polite" className="space-y-4 text-sm">
              <p className="rounded border border-mp-green/40 bg-mp-green/10 p-3 text-mp-fg">
                パスワードを再設定しました。新しいパスワードでログインしてください。
              </p>
              <Link
                to="/login"
                className="block w-full rounded-lg bg-mp-cyan py-2.5 text-center font-bold text-mp-btn-fg transition hover:opacity-90"
              >
                ログイン画面へ戻る
              </Link>
            </div>
          ) : (
            <form onSubmit={handleRecoverySubmit}>
              <label className="mb-1 block text-sm text-mp-muted" htmlFor="recovery-student-id">
                学籍番号（教員ID）
              </label>
              <input
                id="recovery-student-id"
                className="mb-3 w-full rounded-lg border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg transition focus:border-mp-cyan"
                value={studentNumber}
                onChange={(e) => setStudentNumber(e.target.value)}
                autoComplete="username"
                aria-invalid={Boolean(recoveryError)}
                aria-describedby={recoveryError ? 'recovery-error' : undefined}
                required
              />

              <label className="mb-1 block text-sm text-mp-muted" htmlFor="recovery-code">
                リカバリーコード
              </label>
              <input
                id="recovery-code"
                className="mb-3 w-full rounded-lg border border-mp-border bg-mp-bg px-3 py-2 font-mono text-mp-fg uppercase transition focus:border-mp-cyan"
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
                <p id="recovery-error" role="alert" className="mb-4 text-sm text-mp-red">
                  {recoveryError}
                </p>
              )}

              <button
                type="submit"
                disabled={recoverySubmitting}
                className="w-full rounded-lg bg-mp-cyan py-2.5 font-bold text-mp-btn-fg transition hover:opacity-90 disabled:opacity-50"
              >
                {recoverySubmitting ? '再設定中...' : 'パスワードを再設定する'}
              </button>
            </form>
          )
        ) : reqDone ? (
          <div role="status" aria-live="polite" className="space-y-4 text-sm">
            <p className="rounded border border-mp-green/40 bg-mp-green/10 p-3 text-mp-fg">
              申請を受け付けました。授業中などに担当の教員へ伝え、新しい初期パスワードの発行を受けてください。
            </p>
            <Link
              to="/login"
              className="block w-full rounded-lg bg-mp-cyan py-2.5 text-center font-bold text-mp-btn-fg transition hover:opacity-90"
            >
              ログイン画面へ戻る
            </Link>
          </div>
        ) : (
          <form onSubmit={handleRequestSubmit}>
            <p className="mb-3 text-xs text-mp-muted">
              リカバリーコードを持っていない生徒向けの申請です。担当教員が管理者メニューから承認すると、新しい初期パスワードが発行されます（教員アカウントは管理者に問い合わせてください）。
            </p>

            <label className="mb-1 block text-sm text-mp-muted" htmlFor="req-student-id">
              学籍番号
            </label>
            <input
              id="req-student-id"
              className="mb-4 w-full rounded-lg border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg transition focus:border-mp-cyan"
              value={reqStudentNumber}
              onChange={(e) => setReqStudentNumber(e.target.value)}
              autoComplete="username"
              aria-invalid={Boolean(reqError)}
              aria-describedby={reqError ? 'req-error' : undefined}
              required
            />

            {reqError && (
              <p id="req-error" role="alert" className="mb-4 text-sm text-mp-red">
                {reqError}
              </p>
            )}

            <button
              type="submit"
              disabled={reqSubmitting}
              className="w-full rounded-lg bg-mp-cyan py-2.5 font-bold text-mp-btn-fg transition hover:opacity-90 disabled:opacity-50"
            >
              {reqSubmitting ? '送信中...' : '再発行を申請する'}
            </button>
          </form>
        )}

        <p className="mt-5 text-center text-sm text-mp-muted">
          <Link to="/login" className="font-semibold text-mp-cyan hover:underline">
            ログイン画面に戻る
          </Link>
        </p>
      </div>
    </div>
  );
}
