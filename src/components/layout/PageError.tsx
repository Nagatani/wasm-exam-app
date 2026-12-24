import { TopBar } from './TopBar';
import { PageHeader } from './PageHeader';
import type { Crumb } from './Breadcrumbs';

/**
 * A page that couldn't load its data: the top bar (so the way back is still
 * there) and the message.
 */
export function PageError({ message, breadcrumbs }: { message: string; breadcrumbs?: Crumb[] }) {
  return (
    <div className="page">
      <TopBar breadcrumbs={breadcrumbs} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader title="表示できませんでした" />
        <p role="alert" className="callout callout--danger p-3 text-danger">
          {message}
        </p>
      </main>
    </div>
  );
}
