// AI作問サポート's generated starter code, applied to the task's 初期テンプレート
// (with an overwrite confirmation).
export function StarterPreview({
  code,
  confirmOverwrite,
  onApply,
  onDiscard,
  onConfirmOverwrite,
  onCancelOverwrite,
}: {
  code: string;
  confirmOverwrite: boolean;
  onApply: () => void;
  onDiscard: () => void;
  onConfirmOverwrite: () => void;
  onCancelOverwrite: () => void;
}) {
  return (
    <div className="well p-3">
      <p className="mb-2 text-xs font-bold text-muted">生成されたスターターコード</p>
      <pre className="well well--surface mb-2 max-h-52 overflow-auto p-2 font-mono text-xs text-default">
        {code}
      </pre>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onApply}
          className="btn btn--success"
        >
          初期テンプレートに反映
        </button>
        <button
          type="button"
          onClick={onDiscard}
          className="btn font-normal"
        >
          破棄
        </button>
      </div>
      {confirmOverwrite && (
        <div className="callout callout--warning mt-2 px-3 py-2 text-xs text-warning">
          <p className="mb-2">
            現在の初期テンプレートコードを上書きします（まだ保存はされません）。よろしいですか？
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onConfirmOverwrite}
              className="btn btn--warning btn--sm"
            >
              上書きして反映
            </button>
            <button
              type="button"
              onClick={onCancelOverwrite}
              className="btn btn--sunken btn--sm font-normal"
            >
              キャンセル
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
