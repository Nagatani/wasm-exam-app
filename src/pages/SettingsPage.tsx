import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate } from '../lib/router';
import { useParams } from '../lib/routerContext';
import { useAuth } from '../contexts/useAuth';
import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { SettingsSection, SideNavLayout } from '../components/layout/SideNavLayout';
import { homeCrumb } from '../components/layout/navigation';
import { ThemePicker } from '../components/ThemePicker';
import { PasswordField } from '../components/PasswordField';
import { EditorSettingsSection } from '../components/EditorSettingsSection';
import { ChangePasswordForm } from '../components/ChangePasswordForm';
import { getRecoveryCodesStatus, regenerateRecoveryCodes } from '../api/auth';
import { ApiError } from '../api/client';

// Lazy: these (and @mlc-ai/web-llm underneath them) are several MB of JS that
// must never land in the shared main bundle — only this page pulls them in,
// and only the one matching the viewer's role.
const AiAssistSettings = lazy(() => import('../components/AiAssistSettings'));
const AiHintSettings = lazy(() => import('../components/AiHintSettings'));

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

type SettingsSectionId = 'appearance' | 'ai' | 'account' | 'password';

const SECTIONS: { id: SettingsSectionId; label: string; path: string }[] = [
  { id: 'appearance', label: '表示とエディタ', path: '/settings' },
  { id: 'ai', label: 'AI機能', path: '/settings/ai' },
  { id: 'account', label: 'アカウント', path: '/settings/account' },
  { id: 'password', label: 'パスワードの変更', path: '/settings/password' },
];

function PasswordSection() {
  const [changed, setChanged] = useState(false);
  return (
    <div className="max-w-sm">
      {changed && (
        <p role="status" className="callout callout--success mb-4 p-2 text-sm">
          パスワードを変更しました。ほかの端末やブラウザでのログインは解除されています。
        </p>
      )}
      <ChangePasswordForm onChanged={() => setChanged(true)} />
    </div>
  );
}

/**
 * Per-user / per-browser settings, reached from the account drawer. A side
 * navigation of sub-pages, each its own URL: 表示とエディタ (/settings, the
 * default), AI機能 (/settings/ai: the bulky model opt-in/download/delete
 * panels), アカウント (/settings/account: name, number, recovery codes) and
 * パスワードの変更 (/settings/password; the forced first-login change is
 * ChangePasswordPage instead).
 */
export function SettingsPage() {
  const { profile } = useAuth();
  const { section } = useParams<{ section?: string }>();
  if (!profile) return null;
  const current = SECTIONS.find((s) => s.id === section) ?? (section ? null : SECTIONS[0]);
  if (!current) return <Navigate to="/settings" replace />;

  return (
    <div className="page">
      <TopBar
        breadcrumbs={[homeCrumb(profile.role), { label: '設定', to: '/settings' }, { label: current.label }]}
      />
      <main id="main-content" tabIndex={-1} className="max-w-5xl outline-none">
        <PageHeader title="設定" description={`${profile.displayName}（${profile.studentNumber}）の設定`} />
        <SideNavLayout
          label="設定の項目"
          groups={[{ items: SECTIONS.map((s) => ({ to: s.path, label: s.label, end: true })) }]}
        >
          {current.id === 'appearance' && (
            <>
              <SettingsSection title="表示" description="このブラウザでの画面とコードエディタの配色です。">
                <ThemePicker />
              </SettingsSection>
              <SettingsSection title="コードエディタ" description="このブラウザで使うエディタの表示と入力補助です。">
                <EditorSettingsSection />
              </SettingsSection>
              <SettingsSection title="このアプリについて" description="このアプリに含まれるソフトウェアの著作権とライセンスです。">
                <a href="/licenses/third-party.txt" target="_blank" rel="noreferrer" className="link text-sm">
                  ライセンスの一覧を開く
                </a>
              </SettingsSection>
            </>
          )}

          {current.id === 'ai' && (
            <SettingsSection
              title="AI機能（このブラウザのみ）"
              description="AI機能はブラウザごとのオプトインです。有効にしたブラウザにだけAIモデルがダウンロードされ、他の端末やアカウントには引き継がれません。"
            >
              <Suspense fallback={<p className="text-xs text-muted">読み込み中...</p>}>
                {profile.role === 'TEACHER' ? <AiAssistSettings /> : <AiHintSettings />}
              </Suspense>
            </SettingsSection>
          )}

          {current.id === 'password' && (
            <SettingsSection
              title="パスワードの変更"
              description="変更すると、この画面以外でのログイン（ほかの端末・ブラウザ）はすべて解除されます。"
            >
              <PasswordSection />
            </SettingsSection>
          )}

          {current.id === 'account' && (
            <>
              <SettingsSection title="アカウント">
                <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                  <dt className="text-muted">名前</dt>
                  <dd>{profile.displayName}</dd>
                  <dt className="text-muted">学籍番号</dt>
                  <dd>{profile.studentNumber}</dd>
                </dl>
                <Link to="/settings/password" className="btn btn--sunken inline-block font-normal">
                  パスワードを変更
                </Link>
              </SettingsSection>
              <SettingsSection title="リカバリーコード（パスワード復旧）">
                <RecoveryCodesSection />
              </SettingsSection>
            </>
          )}
        </SideNavLayout>
      </main>
    </div>
  );
}
