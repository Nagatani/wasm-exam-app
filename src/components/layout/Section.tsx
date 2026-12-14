import { useId, type ReactNode } from 'react';

/**
 * A titled block of a page (below the PageHeader): the title row — heading,
 * optional `meta` beside it (a count, a total), `actions` on the right —
 * then the content. Consecutive sections are 2rem apart (layout.css), so
 * pages don't set their own margins between blocks.
 */
export function Section({
  title,
  meta,
  actions,
  headingLevel = 2,
  className,
  children,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  headingLevel?: 2 | 3;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section aria-labelledby={id} className={`page-section${className ? ` ${className}` : ''}`}>
      <div className="section-header">
        <div className="section-header__titles">
          <Heading id={id} className="section-header__title">
            {title}
          </Heading>
          {meta && <span className="section-header__meta">{meta}</span>}
        </div>
        {actions && <div className="section-header__actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
