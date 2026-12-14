import { lazy, Suspense, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from '../lib/router';
import { useAuth } from '../contexts/useAuth';
import { BackHeader } from '../components/BackHeader';
import { ThemeToggle } from '../components/ThemeToggle';
import { PasswordField } from '../components/PasswordField';
import { EditorSettingsSection } from '../components/EditorSettingsSection';
import { getRecoveryCodesStatus, regenerateRecoveryCodes } from '../api/auth';
import { ApiError } from '../api/client';

// Lazy: these (and @mlc-ai/web-llm underneath them) are several MB of JS that
// must never land in the shared main bundle — only this page pulls them in,
// and only the one matching the viewer's role.
const AiAssistSettings = lazy(() => import('../components/AiAssistSettings'));
const AiHintSettings = lazy(() => import('../components/AiHintSettings'));

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card mb-4">
      <h2 className="mb-3 text-sm font-bold">{title}</h2>
      {children}
    </section>
  );
}

function RecoveryCodesSection() {
  const [status, setStatus] = useState<{ remaining: number; total: number } | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getRecoveryCodesStatus()
      .then(setStatus)
      .catch(() => {});
  }, []);

  async function handleRegenerate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setCopied(false);
    setBusy(true);
    try {
      const res = await regenerateRecoveryCodes(currentPassword);
      setCodes(res.codes);
      setStatus({ remaining: res.codes.length, total: res.codes.length });
      setCurrentPassword('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'リカバリーコードの発行に失敗しました。');
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyAll() {
    if (!codes) return;
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted">
        パスワードを忘れたときに自分で再設定できる使い捨てコード（5個）を発行できます。発行時のみ表示されるため、安全な場所に控えてください。再発行すると以前のコードはすべて無効になります。
      </p>
      {status && (
        <p className="text-xs text-default">
          現在の状態：
          {status.total === 0 ? (
            <span className="font-bold text-warning">未発行</span>
          ) : (
            <span className="font-bold text-accent">
              残り {status.remaining} / {status.total} 個
            </span>
          )}
        </p>
      )}

      <form onSubmit={handleRegenerate} className="space-y-2">
        <PasswordField
          id="recovery-current-password"
          label="現在のパスワード（確認）"
          value={currentPassword}
          onChange={setCurrentPassword}
          autoComplete="current-password"
          invalid={Boolean(error)}
          describedBy={error ? 'recovery-regen-error' : undefined}
          required
        />
        {error && (
          <p id="recovery-regen-error" role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || !currentPassword}
          className="btn btn--sunken"
        >
          {busy
            ? '発行中...'
            : status && status.total > 0
              ? 'リカバリーコードを再発行する'
              : 'リカバリーコードを発行する'}
        </button>
      </form>

      {codes && (
        <div
          role="status"
          aria-live="polite"
          className="callout callout--caution p-3"
        >
          <p className="mb-2 text-xs font-bold text-default">
            以下のリカバリーコードを控えてください（この画面を閉じると再表示できません）：
          </p>
          <ul className="mb-2 grid grid-cols-1 gap-1 font-mono text-sm sm:grid-cols-2">
            {codes.map((c) => (
              <li key={c} className="rounded bg-base px-2 py-1 text-center">
                {c}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={handleCopyAll}
            className="btn btn--sunken btn--sm font-normal px-2.5"
          >
            {copied ? 'コピーしました' : 'すべてコピー'}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Per-user / per-browser settings, reached from the hamburger drawer
 * (UserDrawer). Holds the settings too bulky for the drawer itself — the AI
 * model opt-in/download/delete panels — next to the theme and a link to the
 * password page.
 */
export function SettingsPage() {
  const { profile } = useAuth();
  if (!profile) return null;
  const home = profile.role === 'TEACHER' ? '/teacher' : '/student';

  return (
    <div className="page">
      <div className="mx-auto max-w-2xl">
        <BackHeader to={home} label="ダッシュボードに戻る" />
        <main id="main-content" tabIndex={-1} className="outline-none">
          <h1 className="page-title mb-4">設定</h1>

        <Section title="表示">
          <div className="flex items-center justify-between">
            <span className="text-sm">表示テーマ</span>
            <ThemeToggle />
          </div>
        </Section>

        <Section title="コードエディタ">
          <EditorSettingsSection />
        </Section>

        <Section title="AI機能（このブラウザのみ）">
          <p className="mb-3 text-xs text-muted">
            AI機能はブラウザごとのオプトインです。有効にしたブラウザにだけAIモデルがダウンロードされ、他の端末やアカウントには引き継がれません。
          </p>
          <Suspense fallback={<p className="text-xs text-muted">読み込み中...</p>}>
            {profile.role === 'TEACHER' ? <AiAssistSettings /> : <AiHintSettings />}
          </Suspense>
        </Section>

        <Section title="リカバリーコード（パスワード復旧）">
          <RecoveryCodesSection />
        </Section>

        <Section title="アカウント">
          <p className="mb-2 text-sm">
            {profile.displayName}（{profile.studentNumber}）
          </p>
          <Link
            to="/change-password"
            className="btn btn--sunken inline-block font-normal"
          >
            パスワードを変更
          </Link>
        </Section>
        </main>
      </div>
    </div>
  );
}
