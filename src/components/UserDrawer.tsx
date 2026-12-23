import { useState } from 'react';
import { useAuth } from '../contexts/useAuth';
import { useLogout } from '../hooks/useLogout';
import { Drawer } from './layout/Drawer';
import { AccountSummary, LogoutButton, NavLinks, ThemeRow } from './layout/drawerParts';
import { ACCOUNT_NAV, initialOf, MAIN_NAV } from './layout/navigation';
import { useResetRequestCount } from '../hooks/useResetRequestCount';

/**
 * The app's one menu: the avatar at the top right and the drawer it opens
 * from the right, with the signed-in user, the role's pages (MAIN_NAV), the
 * account links, the theme and logout. Used by TopBar and by the full-height
 * work screens that keep their own compact header (the exam / practice task
 * pages, the teacher's preview and sandbox, the finished page, the forced
 * password change), so every screen opens the same menu from the same place.
 *
 * `beforeNavigate` lets a page with unsaved state (the exam's draft, an
 * editor's form) persist or confirm it before any drawer navigation or
 * logout; returning false cancels the navigation.
 *
 * Renders nothing without a signed-in user.
 */
export function UserDrawer({
  beforeNavigate,
}: {
  beforeNavigate?: () => Promise<boolean>;
} = {}) {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  const { logout, error } = useLogout(beforeNavigate);
  const resetRequests = useResetRequestCount(open && profile?.role === 'TEACHER');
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
        title={`${profile.displayName}（メニュー）`}
        aria-label="メニューを開く"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="topbar-btn topbar-btn--avatar"
      >
        <span className="avatar" aria-hidden="true">
          {initialOf(profile)}
        </span>
      </button>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        side="right"
        label="メニュー"
        header={<AccountSummary profile={profile} />}
        footer={<LogoutButton onClick={() => void handleLogout()} error={error} />}
      >
        <div className="drawer__divider" />
        <p className="drawer__group-label">ページ</p>
        <NavLinks
          items={MAIN_NAV[profile.role]}
          counts={{ '/teacher/admin': resetRequests }}
          label="ページ"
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
        <div className="drawer__divider" />
        <ThemeRow />
      </Drawer>
    </>
  );
}
