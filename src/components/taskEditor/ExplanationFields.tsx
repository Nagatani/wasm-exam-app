import { useState } from 'react';
import { HelpPopover } from '../HelpPopover';
import { MarkdownBody } from '../MarkdownBody';

/** 正解後の解説: what a student reads after solving the task in a practice set. */
export function ExplanationFields({
  explanation,
  showSolution,
  practice,
  onChange,
}: {
  explanation: string;
  showSolution: boolean;
  // Of a practice set; an exam's task keeps the text for a later practice copy.
  practice: boolean;
  onChange: (patch: { explanationMarkdown?: string; solutionAfterSolved?: boolean }) => void;
}) {
  const [preview, setPreview] = useState(false);
  // Only at first: emptying the text must not fold it away.
  const [open] = useState(explanation.trim() !== '' || showSolution);
  return (
    <details className="mb-3" open={open}>
      <summary className="cursor-pointer py-1 text-sm text-muted">
        正解した生徒に見せる解説（任意・演習モードのみ）
      </summary>
      <div className="mt-2">
        {!practice && (
          <p className="mb-2 text-xs text-muted">
            試験では表示しません。この試験を演習として複製すると、そのまま使えます。
          </p>
        )}
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="task-explanation" className="text-sm text-muted">
            解説（Markdown）
          </label>
          <button type="button" className="btn btn--xs text-xs" aria-pressed={preview} onClick={() => setPreview((v) => !v)}>
            プレビュー
          </button>
        </div>
        {preview ? (
          <div className="well markdown-body mb-2 p-3">
            <MarkdownBody headingOffset={2}>{explanation || '（解説はありません）'}</MarkdownBody>
          </div>
        ) : (
          <textarea
            id="task-explanation"
            rows={5}
            className="input mb-2 w-full"
            value={explanation}
            placeholder="例：合計を0で始める理由と、別の書き方（sum を使う方法）"
            onChange={(e) => onChange({ explanationMarkdown: e.target.value })}
          />
        )}
        <label className="flex items-center gap-2 text-sm text-muted">
          <input
            type="checkbox"
            checked={showSolution}
            onChange={(e) => onChange({ solutionAfterSolved: e.target.checked })}
          />
          正解した生徒に解答例も見せる
          <HelpPopover text="この問題に正解した提出がある生徒だけが、解答例を読めます（既定はオフ）。先に正解した生徒から、まだ解いていない生徒に伝わることがあります。同じ問題を試験に使う予定があるときは、オフのままにしてください。" />
        </label>
      </div>
    </details>
  );
}
