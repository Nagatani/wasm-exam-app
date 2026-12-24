import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { getPracticeExplanation } from '../api/practice';
import { LANGUAGE_LABEL } from '../lib/language';
import type { PracticeExplanationContent } from '../types/practice';
import { ErrorText } from './ErrorText';
import { MarkdownBody } from './MarkdownBody';

/**
 * 正解後の解説: the teacher's explanation and, when released, the model
 * solution, for a student who has solved the task. Closed at first: some want
 * to try another way before reading it.
 */
export function PracticeExplanation({ taskId }: { taskId: string }) {
  const [opened, setOpened] = useState(false);
  const [content, setContent] = useState<PracticeExplanationContent | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened || content) return;
    let cancelled = false;
    getPracticeExplanation(taskId)
      .then((c) => {
        if (cancelled) return;
        setContent(c);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : '解説を取得できませんでした。');
      });
    return () => {
      cancelled = true;
    };
  }, [opened, content, taskId]);

  return (
    <details
      className="well p-3 text-sm"
      onToggle={(e) => e.target === e.currentTarget && setOpened(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-bold">先生の解説を読む</summary>
      <ErrorText className="mt-2 text-xs">{error}</ErrorText>
      {!content && !error && <p className="mt-2 text-xs text-muted">読み込み中...</p>}
      {content?.explanationMarkdown.trim() && (
        <div className="markdown-body mt-2">
          <MarkdownBody headingOffset={2}>{content.explanationMarkdown}</MarkdownBody>
        </div>
      )}
      {content?.solution && (
        <>
          <p className="mt-3 text-xs text-muted">
            解答例（{LANGUAGE_LABEL[content.solution.language]}）。書き方の一例です。違っていても、正解と判定されていれば問題ありません。
          </p>
          <pre className="mt-1 max-h-72 overflow-auto rounded bg-base p-2 text-xs">{content.solution.code}</pre>
        </>
      )}
    </details>
  );
}
