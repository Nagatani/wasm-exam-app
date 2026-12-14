import { useLocation } from '../../lib/routerContext';
import { isNavLinkActive } from '../../lib/routerMatch';
import { GuardedLink } from './GuardedLink';

export interface TabItem {
  to: string;
  label: string;
  // Current only on an exact match (a parent path).
  end?: boolean;
}

/**
 * Horizontal tabs between the views of one thing (an exam's 問題と設定 /
 * 成績 / 印刷), as real links: each tab is its own URL, and the current one
 * is underlined (aria-current="page").
 */
export function UnderlineNav({
  items,
  label,
  beforeNavigate,
}: {
  items: TabItem[];
  label: string;
  beforeNavigate?: () => Promise<boolean>;
}) {
  const { pathname } = useLocation();
  return (
    <nav aria-label={label} className="underline-nav">
      <ul className="underline-nav__list">
        {items.map((item) => (
          <li key={item.to}>
            <GuardedLink
              to={item.to}
              current={isNavLinkActive(item.to, pathname, item.end ?? false)}
              beforeNavigate={beforeNavigate}
              className="underline-nav__link"
            >
              {item.label}
            </GuardedLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
