import { useState } from 'react';
import { useAuth } from '../contexts/useAuth';
import { useLogout } from '../hooks/useLogout';
import { Drawer } from './layout/Drawer';
import { AccountSummary, LogoutButton, NavLinks, ThemeRow } from './layout/drawerParts';
import { MenuIcon } from './layout/icons';
import { ACCOUNT_NAV, MAIN_NAV } from './layout/navigation';

/**
 * One ☰ button opening a single right-side drawer with everything: the
 * signed-in user, the role's navigation, the account links, the theme, and
 * logout. For the full-height work screens (the exam / practice task pages,
 * the teacher's preview and sandbox, the finished page, the forced password
 * change) that keep their own compact header instead of the app's TopBar,
 * which splits the same pieces into NavDrawer (left) and AccountDrawer
 * (right).
 *
 * `beforeNavigate` lets a page with unsaved state (the exam's draft) persist
 * or confirm it before any drawer navigation or logout; returning false
 * cancels the navigation.
 *
 * Renders nothing without a signed-in user (LoginPage/SignupPage keep their
 * own standalone `<ThemeToggle />`).
 */
export function UserDrawer({
  beforeNavigate,
}: {
  beforeNavigate?: () => Promise<boolean>;
} = {}) {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  const { logout, error } = useLogout(beforeNavigate);
  if (!profile) return null;

  async function handleLogout() {
    // A failure keeps the drawer open so its message is seen.
    if ((await logout()) !== 'failed') setOpen(false);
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
        className="topbar-btn"
      >
        <MenuIcon />
      </button>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        side="right"
        label="メニュー"
        header={<AccountSummary profile={profile} />}
        footer={<LogoutButton onClick={() => void handleLogout()} error={error} />}
      >
        <p className="drawer__group-label">ページ</p>
        <NavLinks
          items={MAIN_NAV[profile.role]}
          label="メインメニュー"
          beforeNavigate={beforeNavigate}
          onNavigate={() => setOpen(false)}
        />
        <div className="drawer__divider" />
        <p className="drawer__group-label">アカウント</p>
        <NavLinks
          items={ACCOUNT_NAV}
          label="アカウント"
          beforeNavigate={beforeNavigate}
          onNavigate={() => setOpen(false)}
        />
        <ThemeRow />
      </Drawer>
    </>
  );
}
