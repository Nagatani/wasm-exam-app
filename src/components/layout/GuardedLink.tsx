import type { MouseEvent, ReactNode } from 'react';
import { Link } from '../../lib/router';
import { useNavigate } from '../../lib/routerContext';

/**
 * An in-app link that first asks the page (`beforeNavigate`: save a draft,
 * confirm discarding unsaved edits) and navigates only on true. Without
 * `beforeNavigate` it is a plain <Link>. A modified click (new tab) leaves
 * nothing behind, so it isn't asked about.
 */
export function GuardedLink({
  to,
  beforeNavigate,
  onNavigate,
  current,
  className,
  title,
  ariaLabel,
  children,
}: {
  to: string;
  beforeNavigate?: () => Promise<boolean>;
  // Runs before navigating (e.g. close the drawer the link is in).
  onNavigate?: () => void;
  // Marks the link as the current page (aria-current, styled by the CSS).
  current?: boolean;
  className?: string;
  title?: string;
  ariaLabel?: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    onNavigate?.();
    if (!beforeNavigate) return;
    event.preventDefault();
    void beforeNavigate().then((ok) => {
      if (ok) navigate(to);
    });
  }

  return (
    <Link
      to={to}
      onClick={handleClick}
      aria-current={current ? 'page' : undefined}
      aria-label={ariaLabel}
      title={title}
      className={className}
    >
      {children}
    </Link>
  );
}
