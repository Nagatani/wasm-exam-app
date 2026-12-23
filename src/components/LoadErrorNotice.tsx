/** Part of a page couldn't be loaded: say so (never "nothing here") and offer to try again. */
export function LoadErrorNotice({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="callout callout--danger mb-4 flex flex-wrap items-center gap-3 text-sm text-danger">
      <span className="flex-1">{message}</span>
      <button type="button" onClick={onRetry} className="btn btn--sm">
        再読み込み
      </button>
    </div>
  );
}
