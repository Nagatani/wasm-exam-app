import { useState } from 'react';
import { useAuth } from '../../contexts/useAuth';
import { useLogout } from '../../hooks/useLogout';
import { Drawer } from './Drawer';
import { AccountSummary, LogoutButton, NavLinks, ThemeRow } from './drawerParts';
import { ACCOUNT_NAV, initialOf } from './navigation';

/**
 * The avatar at the right of the top bar and the drawer it opens from the
 * right: who is signed in, the theme, the settings / password pages, and
 * logout.
 */
export function AccountDrawer({ beforeNavigate }: { beforeNavigate?: () => Promise<boolean> }) {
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
        title={`${profile.displayName}（アカウント）`}
        aria-label="アカウントメニューを開く"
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
        label="アカウントメニュー"
        header={<AccountSummary profile={profile} />}
        footer={<LogoutButton onClick={() => void handleLogout()} error={error} />}
      >
        <div className="drawer__divider" />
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
