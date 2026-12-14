import type { ReactNode } from 'react';
import { useLocation } from '../../lib/routerContext';
import { isNavLinkActive } from '../../lib/routerMatch';
import { GuardedLink } from './GuardedLink';

export interface SideNavItem {
  to: string;
  label: string;
  end?: boolean;
  // A small count pill (e.g. pending requests); hidden when 0 / undefined.
  count?: number;
}

export interface SideNavGroup {
  heading?: string;
  items: SideNavItem[];
}

/**
 * A settings-style page: a side navigation of sub-pages on the left (each
 * its own URL) and the current sub-page on the right. On narrow screens the
 * navigation becomes a scrolling row above the content.
 */
export function SideNavLayout({
  label,
  groups,
  children,
}: {
  label: string;
  groups: SideNavGroup[];
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  return (
    <div className="side-nav-layout">
      <nav aria-label={label} className="side-nav">
        {groups.map((group, i) => (
          <div key={group.heading ?? i} className="side-nav__group">
            {group.heading && <p className="side-nav__heading">{group.heading}</p>}
            <ul className="nav-list">
              {group.items.map((item) => (
                <li key={item.to}>
                  <GuardedLink
                    to={item.to}
                    current={isNavLinkActive(item.to, pathname, item.end ?? false)}
                    className="nav-list__link"
                  >
                    {item.label}
                    {item.count ? (
                      <span className="nav-list__count" aria-label={`${item.count}件`}>
                        {item.count}
                      </span>
                    ) : null}
                  </GuardedLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="side-nav-layout__content">{children}</div>
    </div>
  );
}

/**
 * One titled block of a settings-style page: a heading with a rule under it
 * and an optional one-line description, then the content. `danger` colors
 * the heading for a group of irreversible actions (wrap those in
 * `.danger-zone`).
 */
export function SettingsSection({
  title,
  description,
  danger,
  headingLevel = 2,
  children,
}: {
  title: string;
  description?: ReactNode;
  danger?: boolean;
  headingLevel?: 2 | 3;
  children: ReactNode;
}) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section aria-label={title} className="settings-section">
      <div className={`subhead${danger ? ' subhead--danger' : ''}`}>
        <Heading className="subhead__title">{title}</Heading>
        {description && <p className="subhead__description">{description}</p>}
      </div>
      {children}
    </section>
  );
}
