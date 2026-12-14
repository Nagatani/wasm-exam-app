import type { GeneratedEdgeCases } from '../../ai/aiAssistVerify';

// AI作問サポート's verified edge-case candidates to add as test cases.
export function EdgeCasesPreview({
  edgeCases,
  selected,
  selectedCount,
  applying,
  onToggle,
  onApply,
  onDiscard,
}: {
  edgeCases: GeneratedEdgeCases;
  selected: boolean[];
  selectedCount: number;
  applying: boolean;
  onToggle: (index: number, checked: boolean) => void;
  onApply: () => void;
  onDiscard: () => void;
}) {
  return (
    <div className="well p-3">
      <p className="mb-1 text-xs font-bold text-muted">
        検証済みエッジケース候補（{selectedCount}/{edgeCases.verified.length}件を選択）
      </p>
      {edgeCases.excludedCount > 0 && (
        <p className="mb-2 text-xs text-muted">
          解答例の実行で検証できなかった{edgeCases.excludedCount}件は除外しました。
        </p>
      )}
      {edgeCases.unverifiedJava && (
        <p className="mb-2 text-xs text-warning">
          ⚠️ Java の実行環境（judge）で検証できなかったため、期待される出力は空欄で追加されます。
          {edgeCases.unverifiedReason && `（${edgeCases.unverifiedReason}）`}
        </p>
      )}
      {edgeCases.verified.length === 0 ? (
        <p className="mb-2 text-xs text-muted">
          追加できる検証済みエッジケースがありませんでした。もう一度お試しください。
        </p>
      ) : (
        <div className="mb-2 max-h-52 space-y-1.5 overflow-y-auto">
          {edgeCases.verified.map((tc, i) => (
            <label
              key={i}
              className="well well--surface flex items-start gap-2 p-2 text-xs"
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
                <p className="whitespace-pre-wrap break-words text-default">
                  <span className="text-muted">入力: </span>
                  {tc.input || '(空)'}
                </p>
                <p className="whitespace-pre-wrap break-words text-default">
                  <span className="text-muted">期待出力: </span>
                  {tc.expectedOutput || '(空)'}
                </p>
              </div>
            </label>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onApply}
          disabled={applying || selectedCount === 0}
          className="btn btn--success"
        >
          {applying ? '追加中...' : `選択した ${selectedCount} 件をテストケースに追加`}
        </button>
        <button
          type="button"
          onClick={onDiscard}
          disabled={applying}
          className="btn font-normal"
        >
          破棄
        </button>
      </div>
    </div>
  );
}
