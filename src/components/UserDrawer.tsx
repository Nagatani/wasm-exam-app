import { useRef, useState } from 'react';
import { NavLink } from '../lib/router';
import { useNavigate } from '../lib/routerContext';
import { logOut } from '../api/auth';
import { useAuth } from '../contexts/useAuth';
import { ThemeToggle } from './ThemeToggle';
import { clearBackups } from '../lib/localBackup';
import { useDialogFocus } from '../hooks/useDialogFocus';

const ROLE_LABEL: Record<'STUDENT' | 'TEACHER', string> = {
  STUDENT: '学生',
  TEACHER: '教師',
};

interface NavItem {
  to: string;
  label: string;
  // Exact match only — otherwise "/teacher" would highlight on every
  // /teacher/... page too.
  end?: boolean;
}

const NAV_ITEMS: Record<'STUDENT' | 'TEACHER', NavItem[]> = {
  TEACHER: [
    { to: '/teacher', label: 'ダッシュボード', end: true },
    { to: '/teacher/courses', label: 'クラス管理' },
    { to: '/teacher/admin', label: '管理者メニュー' },
  ],
  STUDENT: [{ to: '/student', label: 'ダッシュボード', end: true }],
};

const SETTINGS_ITEMS: NavItem[] = [
  { to: '/settings', label: '設定（AI機能など）' },
  { to: '/change-password', label: 'パスワードを変更' },
];

/**
 * App-wide hamburger menu: normally closed, a single ☰ button opens a
 * right-side drawer holding everything that isn't the current page's own
 * work — the signed-in user's info, role-based navigation (dashboard, クラス
 * 管理, 管理者メニュー), the quick theme toggle, links to the settings /
 * password pages, and logout. Pages render only this in their header instead
 * of their own nav/settings buttons (see AppHeader / BackHeader).
 *
 * Heavier settings (AI model opt-in/download/delete) live on SettingsPage,
 * not inline here, so the drawer stays a short navigation list.
 *
 * `beforeNavigate` lets a page with unsaved server-side state (the exam's
 * StudentTaskPage draft) persist it before any drawer navigation or logout;
 * returning false cancels the navigation.
 *
 * Renders nothing if there's no signed-in user (e.g. LoginPage/SignupPage,
 * which keep their own standalone `<ThemeToggle />`).
 */
export function UserDrawer({
  beforeNavigate,
}: {
  beforeNavigate?: () => Promise<boolean>;
} = {}) {
  const { profile, refresh } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useDialogFocus(open, dialogRef, () => setOpen(false), closeButtonRef);

  if (!profile) return null;

  async function go(to: string) {
    setOpen(false);
    if (beforeNavigate && !(await beforeNavigate())) return;
    navigate(to);
  }

  async function handleLogout() {
    setLogoutError(null);
    if (beforeNavigate && !(await beforeNavigate())) {
      setOpen(false);
      return;
    }
    // Don't leave unsaved answers behind for the next person on a shared PC
    // — even if the server can't be reached.
    clearBackups();
    try {
      await logOut();
    } catch {
      // The session is still valid on the server: say so instead of looking
      // logged out (on a shared PC the next person would inherit it).
      setOpen(true);
      setLogoutError('ログアウトできませんでした。通信状況を確認して、もう一度お試しください。');
      return;
    }
    setOpen(false);
    // Straight to the login page (not ?next= this page: on a shared PC the
    // next person shouldn't land on it).
    navigate('/login');
    await refresh().catch(() => {});
  }

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `block rounded px-3 py-2 text-sm ${
      isActive
        ? 'bg-accent-soft font-bold text-accent'
        : 'text-default hover:bg-raised'
    }`;

  function renderLinks(items: NavItem[]) {
    return (
      <ul className="space-y-0.5">
        {items.map((item) => (
          <li key={item.to}>
            <NavLink
              to={item.to}
              end={item.end}
              onClick={(e) => {
                e.preventDefault();
                void go(item.to);
              }}
              className={linkClass}
            >
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="メニュー"
        aria-label="メニューを開く"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="icon-btn icon-btn--boxed h-8 w-9 flex-col gap-1"
      >
        <span className="block h-0.5 w-4 rounded bg-text" />
        <span className="block h-0.5 w-4 rounded bg-text" />
        <span className="block h-0.5 w-4 rounded bg-text" />
      </button>

      {/* Always mounted (not conditionally rendered) so the open/close
          transition can actually animate instead of popping in and out.
          HTML `inert` removes every descendant (including ThemeToggle) from
          the tab order and accessibility tree while closed. */}
      <div
        inert={!open}
        aria-hidden={!open}
        className={`fixed inset-0 z-50 transition-opacity duration-200 motion-reduce:transition-none ${
          open ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <button
          type="button"
          aria-label="メニューを閉じる"
          tabIndex={-1}
          onClick={() => setOpen(false)}
          className="absolute inset-0 bg-scrim"
        />
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="メニュー"
          className={`absolute top-0 right-0 flex h-full w-80 max-w-[85vw] flex-col overflow-y-auto border-l border-default bg-surface p-4 text-default shadow-xl transition-transform duration-200 motion-reduce:transition-none ${
            open ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-bold text-muted">メニュー</h2>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={() => setOpen(false)}
              aria-label="閉じる"
              className="rounded px-2 py-1 text-muted hover:bg-raised hover:text-default"
            >
              ✕
            </button>
          </div>

          <div className="mb-4 flex items-center gap-3 rounded-lg border border-default bg-base p-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-lg font-bold text-on-accent">
              {profile.displayName.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="truncate font-bold text-default">{profile.displayName}</p>
              <p className="truncate text-xs text-muted">
                {profile.studentNumber} ・ {ROLE_LABEL[profile.role]}
              </p>
            </div>
          </div>

          <nav aria-label="メインメニュー" className="mb-4">
            <p className="mb-1 px-1 text-xs font-bold text-muted">ページ</p>
            {renderLinks(NAV_ITEMS[profile.role])}
          </nav>

          <div className="mb-4 border-t border-default pt-4">
            <p className="mb-1 px-1 text-xs font-bold text-muted">設定</p>
            <div className="mb-2 flex items-center justify-between px-3 py-1">
              <span className="text-sm">表示テーマ</span>
              <ThemeToggle />
            </div>
            <nav aria-label="設定">{renderLinks(SETTINGS_ITEMS)}</nav>
          </div>

          <div className="mt-auto pt-4">
            <button
              type="button"
              onClick={handleLogout}
              className="btn btn--sunken btn--lg btn--block text-sm px-3"
            >
              ログアウト
            </button>
            {logoutError && (
              <p role="alert" className="mt-2 text-xs text-danger">
                {logoutError}
              </p>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
