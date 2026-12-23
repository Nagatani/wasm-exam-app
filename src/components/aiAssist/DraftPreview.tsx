import type { GeneratedDraft } from '../../ai/aiAssistVerify';
import { draftWarnings } from '../../ai/draftWarnings';
import type { Language } from '../../types/exam';
import { CaseModeChoice, type CaseMode } from '../taskEditor/CaseModeChoice';

// AI作問サポート's draft / variation preview: the statement, the verified test
// cases to choose from, and 反映 (with an overwrite confirmation).
export function DraftPreview({
  draft,
  language,
  variation,
  selected,
  selectedCount,
  applying,
  confirmOverwrite,
  existingCaseCount,
  caseMode,
  onCaseModeChange,
  onToggle,
  onApply,
  onDiscard,
  onConfirmOverwrite,
  onCancelOverwrite,
}: {
  draft: GeneratedDraft;
  language: Language;
  variation: boolean;
  selected: boolean[];
  selectedCount: number;
  applying: boolean;
  confirmOverwrite: boolean;
  existingCaseCount: number;
  caseMode: CaseMode;
  onCaseModeChange: (mode: CaseMode) => void;
  onToggle: (index: number, checked: boolean) => void;
  onApply: () => void;
  onDiscard: () => void;
  onConfirmOverwrite: () => void;
  onCancelOverwrite: () => void;
}) {
  const warnings = draftWarnings({ ...draft, language });
  return (
    <div className="well p-3">
      <p className="mb-2 text-xs font-bold text-muted">
        {variation ? '類題プレビュー' : '下書きプレビュー'}
        {draft.autoRepairNote && (
          <span className="ml-2 font-normal text-accent">（{draft.autoRepairNote}）</span>
        )}
        {draft.candidateCount !== undefined && (
          <span className="ml-2 font-normal text-muted">（{draft.candidateCount}件の下書きから最も問題の少ないものを表示）</span>
        )}
      </p>
      {warnings.length > 0 && (
        <ul className="callout callout--caution mb-2 space-y-1 px-3 py-2 text-xs" role="status">
          {warnings.map((w) => (
            <li key={w}>⚠️ {w}</li>
          ))}
        </ul>
      )}
      <div className="well well--surface mb-2 max-h-40 overflow-y-auto p-2 text-xs whitespace-pre-wrap">
        {draft.statementMarkdown}
      </div>
      <p className="mb-1 text-xs text-muted">
        テストケース: {selectedCount}/{draft.verified.length}件を選択
        {draft.excludedCount > 0 &&
          `（解答例の実行で検証できなかった${draft.excludedCount}件は除外しました）`}
        {draft.verified.some((tc) => tc.boundary) &&
          '。「境界値（自動追加）」は、解答例の条件に出てくる数（例: n >= 20 の 20）とその前後を入力にしたものです'}
      </p>
      {draft.verified.length > 0 && (
        <div className="mb-2 max-h-44 space-y-1.5 overflow-y-auto">
          {draft.verified.map((tc, i) => (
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
                <p className="truncate text-default">
                  <span className="text-muted">入力: </span>
                  {tc.input || '(空)'}
                  {tc.boundary && <span className="ml-2 font-sans text-accent">境界値（自動追加）</span>}
                </p>
                <p className="truncate text-default">
                  <span className="text-muted">期待出力: </span>
                  {tc.expectedOutput || '(空)'}
                </p>
              </div>
            </label>
          ))}
        </div>
      )}
      {draft.unverifiedJava && (
        <p className="mb-2 text-xs text-warning">
          ⚠️ Java の実行環境（judge）で解答例を実行できなかったため、期待される出力は空欄で追加されます。保存後に「解答例でテストケースを検証」などで必ず確認してください。
          {draft.unverifiedReason && `（${draft.unverifiedReason}）`}
        </p>
      )}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onApply}
          disabled={applying}
          className="btn btn--success"
        >
          {applying ? '反映中...' : 'この内容を反映する'}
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

      {confirmOverwrite && (
        <div className="callout callout--warning mt-2 px-3 py-2 text-xs text-warning">
          <p className="mb-2">
            この問題には既に内容があります。反映すると、問題文・初期テンプレートコード・解答例が上書きされます（保存するまでは確定しません）。よろしいですか？
          </p>
          {existingCaseCount > 0 && selectedCount > 0 && (
            <CaseModeChoice existing={existingCaseCount} value={caseMode} onChange={onCaseModeChange} />
          )}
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
