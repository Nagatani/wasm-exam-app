import { GuardedLink } from './GuardedLink';

export interface Crumb {
  label: string;
  // Omitted on the last crumb (the current page).
  to?: string;
}

/**
 * "ダッシュボード / 試験 / 問題": where this page sits. Every crumb but the
 * last is a link; the last is the current page. Narrow screens show only the
 * parent and the current page (navigation.css).
 */
export function Breadcrumbs({
  items,
  beforeNavigate,
}: {
  items: Crumb[];
  beforeNavigate?: () => Promise<boolean>;
}) {
  if (items.length === 0) return null;
  return (
    <nav aria-label="パンくずリスト" className="min-w-0">
      <ol className="breadcrumbs">
        {items.map((crumb, i) => {
          const last = i === items.length - 1;
          return (
            <li key={`${i}:${crumb.label}`} className="breadcrumbs__item">
              {last || !crumb.to ? (
                <span className="breadcrumbs__current" aria-current={last ? 'page' : undefined} title={crumb.label}>
                  {crumb.label}
                </span>
              ) : (
                <GuardedLink
                  to={crumb.to}
                  beforeNavigate={beforeNavigate}
                  title={crumb.label}
                  className="breadcrumbs__link"
                >
                  {crumb.label}
                </GuardedLink>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
