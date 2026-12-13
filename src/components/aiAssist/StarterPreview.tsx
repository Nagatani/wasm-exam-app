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
    <div className="rounded border border-mp-border bg-mp-bg p-3">
      <p className="mb-2 text-xs font-bold text-mp-muted">生成されたスターターコード</p>
      <pre className="mb-2 max-h-52 overflow-auto rounded border border-mp-border bg-mp-surface p-2 font-mono text-xs text-mp-fg">
        {code}
      </pre>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onApply}
          className="rounded bg-mp-green px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90"
        >
          初期テンプレートに反映
        </button>
        <button
          type="button"
          onClick={onDiscard}
          className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm hover:bg-mp-surface-hover"
        >
          破棄
        </button>
      </div>
      {confirmOverwrite && (
        <div className="mt-2 rounded border border-mp-orange bg-mp-orange/10 px-3 py-2 text-xs text-mp-orange">
          <p className="mb-2">
            現在の初期テンプレートコードを上書きします（まだ保存はされません）。よろしいですか？
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onConfirmOverwrite}
              className="rounded bg-mp-orange px-3 py-1 text-xs font-bold text-mp-btn-fg hover:opacity-90"
            >
              上書きして反映
            </button>
            <button
              type="button"
              onClick={onCancelOverwrite}
              className="rounded border border-mp-border bg-mp-bg px-3 py-1 text-xs hover:bg-mp-surface-hover"
            >
              キャンセル
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
