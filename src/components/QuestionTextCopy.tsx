import { useRef, useState } from 'react';
import { buildQuestionText, type QuestionTextInput } from '../lib/questionText';
import { rememberAppCopy } from '../hooks/useActivityLog';

// 「質問用にコピー」 on the practice task page (lib/questionText): puts a
// ready-made question — task, language, last result / error, code — on the
// clipboard for the course's Q&A channel. Falls back to a selectable text box
// when the clipboard isn't available. Practice only.
export function QuestionTextCopy(props: QuestionTextInput) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [manualText, setManualText] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  async function handleCopy() {
    const text = buildQuestionText(props);
    try {
      await navigator.clipboard.writeText(text);
      // Pasting it back isn't a paste from outside (操作の記録).
      rememberAppCopy(text);
      setStatus('copied');
      setTimeout(() => setStatus((s) => (s === 'copied' ? 'idle' : s)), 3000);
    } catch {
      setManualText(text);
      setStatus('manual');
      requestAnimationFrame(() => textareaRef.current?.select());
    }
  }

  return (
    <div className="well space-y-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted">
          困ったときは、問題・結果・コードをまとめた質問文をコピーして、先生や TA に送れます。
        </p>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="btn btn--outline btn--sm shrink-0 px-2"
        >
          質問用にコピー
        </button>
      </div>
      <p role="status" aria-live="polite" className="text-xs text-success">
        {status === 'copied' ? 'コピーしました。質問先に貼り付けて、困っていることを書き足してください。' : ''}
      </p>
      {status === 'manual' && (
        <div className="space-y-1">
          <p className="text-xs text-muted">自動でコピーできませんでした。下の文章を選択してコピーしてください。</p>
          <textarea
            ref={textareaRef}
            readOnly
            value={manualText}
            rows={8}
            aria-label="質問用の文章"
            className="input input--surface w-full font-mono text-xs p-2"
          />
        </div>
      )}
    </div>
  );
}
