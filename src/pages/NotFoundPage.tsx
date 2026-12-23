import { Link } from '../lib/router';

// Any URL no route matches. No menu: the visitor may not be logged in.
export function NotFoundPage() {
  return (
    <main id="main-content" tabIndex={-1} className="page flex items-center justify-center outline-none">
      <div className="card card--flush w-full max-w-lg p-6">
        <h1 className="page-title mb-3">ページが見つかりません</h1>
        <p className="mb-4 text-sm text-muted">
          URL が間違っているか、ページが移動または削除されています。
        </p>
        <Link to="/" className="btn btn--primary btn--lg btn--block text-center">
          ホームに戻る
        </Link>
      </div>
    </main>
  );
}
