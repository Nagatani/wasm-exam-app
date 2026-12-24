import { Link } from '../lib/router';

/**
 * A full-screen work page that couldn't load its data: what went wrong, a
 * reload, and the way back (these pages have no top bar to leave through).
 */
export function TaskLoadError({
  message,
  backTo,
  backLabel,
  onRetry = () => window.location.reload(),
}: {
  message: string;
  backTo: string;
  backLabel: string;
  /** Loads the data again (the default: the whole page). */
  onRetry?: () => void;
}) {
  return (
    <main id="main-content" tabIndex={-1} className="page flex items-center justify-center outline-none">
      <div className="card card--flush w-full max-w-lg p-6">
        <h1 className="page-title mb-3">表示できませんでした</h1>
        <p role="alert" className="mb-4 text-sm text-danger">
          {message}
        </p>
        <div className="flex gap-2">
          <Link to={backTo} className="btn btn--lg flex-1 text-center">
            {backLabel}
          </Link>
          <button type="button" onClick={onRetry} className="btn btn--primary btn--lg flex-1">
            再読み込み
          </button>
        </div>
      </div>
    </main>
  );
}
