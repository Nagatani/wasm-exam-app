// AI作問サポート's 問題文チェック result (streamed).
export function StatementReview({
  text,
  streaming,
  onClear,
}: {
  text: string;
  streaming: boolean;
  onClear: () => void;
}) {
  return (
    <div className="rounded border border-mp-border bg-mp-bg p-3">
      <div className="mb-1 flex items-center justify-between">
        <p className="text-xs font-bold text-mp-cyan">
          問題文チェック結果{streaming ? '（生成中）' : ''}
        </p>
        {!streaming && (
          <button
            type="button"
            onClick={onClear}
            className="text-xs text-mp-muted hover:underline"
          >
            クリア
          </button>
        )}
      </div>
      <p className="whitespace-pre-wrap text-xs text-mp-fg">{text}</p>
    </div>
  );
}
