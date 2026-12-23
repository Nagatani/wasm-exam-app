/** 更新, with when the figures on the page were last loaded. */
export function RefreshButton({
  updatedAt,
  refreshing,
  onRefresh,
}: {
  updatedAt: number | null;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  return (
    <span className="flex items-center gap-2">
      {updatedAt !== null && (
        <span className="text-xs text-muted">
          {new Date(updatedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' })} 時点
        </span>
      )}
      <button type="button" onClick={onRefresh} disabled={refreshing} className="btn">
        {refreshing ? '更新中...' : '更新'}
      </button>
    </span>
  );
}
