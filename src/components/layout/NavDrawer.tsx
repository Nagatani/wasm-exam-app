import { useState } from 'react';
import { useAuth } from '../../contexts/useAuth';
import { Drawer } from './Drawer';
import { NavLinks } from './drawerParts';
import { MenuIcon } from './icons';
import { MAIN_NAV } from './navigation';

/**
 * The ☰ at the left of the top bar and the drawer it opens from the left:
 * the role's main destinations (MAIN_NAV). Account things live in
 * AccountDrawer, opened from the avatar on the right.
 */
export function NavDrawer({ beforeNavigate }: { beforeNavigate?: () => Promise<boolean> }) {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  if (!profile) return null;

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
        side="left"
        label="メニュー"
        header={
          <span className="flex items-center gap-2 font-bold">
            <span className="brand-mark" aria-hidden="true">
              &lt;/&gt;
            </span>
            プログラミング演習
          </span>
        }
      >
        <NavLinks
          items={MAIN_NAV[profile.role]}
          label="メインメニュー"
          beforeNavigate={beforeNavigate}
          onNavigate={() => setOpen(false)}
        />
      </Drawer>
    </>
  );
}
