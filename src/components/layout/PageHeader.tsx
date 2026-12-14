import type { ReactNode } from 'react';

/**
 * The page's title row, first thing in <main>: the <h1>, optional badges
 * beside it, page-level `actions` on the right, a one-line `description`
 * under it, and `children` below (usually an UnderlineNav).
 */
export function PageHeader({
  title,
  badges,
  actions,
  description,
  children,
}: {
  title: ReactNode;
  badges?: ReactNode;
  actions?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="page-header">
      <div className="page-header__row">
        <div className="page-header__titles">
          <h1 className="page-header__title">{title}</h1>
          {badges}
        </div>
        {actions && <div className="page-header__actions">{actions}</div>}
      </div>
      {description && <p className="page-header__description">{description}</p>}
      {children}
    </div>
  );
}
