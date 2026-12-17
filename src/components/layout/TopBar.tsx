import type { ReactNode } from 'react';
import { useAuth } from '../../contexts/useAuth';
import { UserDrawer } from '../UserDrawer';
import { Breadcrumbs, type Crumb } from './Breadcrumbs';
import { GuardedLink } from './GuardedLink';
import { homePath } from './navigation';

/**
 * The app's top bar, first child of a `.page` (it bleeds over the page's
 * padding to span the window): app mark · breadcrumbs, and on the right
 * any page `actions` then the avatar (UserDrawer, the app's one menu, from
 * the right). The page's own title is a PageHeader inside <main>, not part
 * of this bar.
 *
 * `beforeNavigate` guards every link in the bar and the drawer (a page
 * with unsaved edits passes `confirmLeaveIfDirty(dirty)`).
 */
export function TopBar({
  breadcrumbs = [],
  actions,
  beforeNavigate,
}: {
  breadcrumbs?: Crumb[];
  actions?: ReactNode;
  beforeNavigate?: () => Promise<boolean>;
}) {
  const { profile } = useAuth();
  return (
    <header className="topbar">
      <a href="#main-content" className="skip-link">
        本文へスキップ
      </a>
      {profile && (
        <GuardedLink
          to={homePath(profile.role)}
          beforeNavigate={beforeNavigate}
          ariaLabel="ダッシュボードへ"
          title="ダッシュボードへ"
          className="topbar__brand"
        >
          <span className="brand-mark" aria-hidden="true">
            &lt;/&gt;
          </span>
        </GuardedLink>
      )}
      <Breadcrumbs items={breadcrumbs} beforeNavigate={beforeNavigate} />
      <div className="topbar__end">
        {actions}
        <UserDrawer beforeNavigate={beforeNavigate} />
      </div>
    </header>
  );
}
