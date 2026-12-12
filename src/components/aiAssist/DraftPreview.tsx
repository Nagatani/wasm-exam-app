import type { GeneratedDraft } from '../../ai/aiAssistVerify';

// AI作問サポート's draft / variation preview: the statement, the verified test
// cases to choose from, and 反映 (with an overwrite confirmation).
export function DraftPreview({
  draft,
  variation,
  selected,
  selectedCount,
  applying,
  confirmOverwrite,
  onToggle,
  onApply,
  onDiscard,
  onConfirmOverwrite,
  onCancelOverwrite,
}: {
  draft: GeneratedDraft;
  variation: boolean;
  selected: boolean[];
  selectedCount: number;
  applying: boolean;
  confirmOverwrite: boolean;
  onToggle: (index: number, checked: boolean) => void;
  onApply: () => void;
  onDiscard: () => void;
  onConfirmOverwrite: () => void;
  onCancelOverwrite: () => void;
}) {
  return (
    <div className="rounded border border-mp-border bg-mp-bg p-3">
      <p className="mb-2 text-xs font-bold text-mp-muted">
        {variation ? '類題プレビュー' : '下書きプレビュー'}
        {draft.autoRepaired && (
          <span className="ml-2 font-normal text-mp-cyan">
            （コンパイルエラーを自動修正して検証済み）
          </span>
        )}
      </p>
      <div className="mb-2 max-h-40 overflow-y-auto rounded border border-mp-border bg-mp-surface p-2 text-xs whitespace-pre-wrap">
        {draft.statementMarkdown}
      </div>
      <p className="mb-1 text-xs text-mp-muted">
        テストケース: {selectedCount}/{draft.verified.length}件を選択
        {draft.excludedCount > 0 &&
          `（解答例の実行で検証できなかった${draft.excludedCount}件は除外しました）`}
      </p>
      {draft.verified.length > 0 && (
        <div className="mb-2 max-h-44 space-y-1.5 overflow-y-auto">
          {draft.verified.map((tc, i) => (
            <label
              key={i}
              className="flex items-start gap-2 rounded border border-mp-border bg-mp-surface p-2 text-xs"
            >
              <input
                type="checkbox"
                checked={selected[i] !== false}
                onChange={(e) =>
                  onToggle(i, e.target.checked)
                }
                className="mt-0.5"
              />
              <div className="min-w-0 flex-1 font-mono">
                <p className="truncate text-mp-fg">
                  <span className="text-mp-muted">入力: </span>
                  {tc.input || '(空)'}
                </p>
                <p className="truncate text-mp-fg">
                  <span className="text-mp-muted">期待出力: </span>
                  {tc.expectedOutput || '(空)'}
                </p>
              </div>
            </label>
          ))}
        </div>
      )}
      {draft.unverifiedJava && (
        <p className="mb-2 text-xs text-mp-orange">
          ⚠️ Java の実行環境（judge）で解答例を実行できなかったため、期待される出力は空欄で追加されます。保存後に「解答例でテストケースを検証」などで必ず確認してください。
          {draft.unverifiedReason && `（${draft.unverifiedReason}）`}
        </p>
      )}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onApply}
          disabled={applying}
          className="rounded bg-mp-green px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
        >
          {applying ? '反映中...' : 'この内容を反映する'}
        </button>
        <button
          type="button"
          onClick={onDiscard}
          disabled={applying}
          className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm hover:bg-mp-surface-hover disabled:opacity-50"
        >
          破棄
        </button>
      </div>

      {confirmOverwrite && (
        <div className="mt-2 rounded border border-mp-orange bg-mp-orange/10 px-3 py-2 text-xs text-mp-orange">
          <p className="mb-2">
            問題文・初期テンプレートコードには既に内容があります。反映すると上書きされます（テストケース・解答例は既存のものに追加されます）。よろしいですか？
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
