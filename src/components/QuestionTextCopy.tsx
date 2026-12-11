import { useRef, useState } from 'react';
import { buildQuestionText, type QuestionTextInput } from '../lib/questionText';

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
      setStatus('copied');
      setTimeout(() => setStatus((s) => (s === 'copied' ? 'idle' : s)), 3000);
    } catch {
      setManualText(text);
      setStatus('manual');
      requestAnimationFrame(() => textareaRef.current?.select());
    }
  }

  return (
    <div className="space-y-2 rounded border border-mp-border bg-mp-bg p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-mp-muted">
          困ったときは、問題・結果・コードをまとめた質問文をコピーして、先生や TA に送れます。
        </p>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="shrink-0 rounded border border-mp-border px-2 py-1 text-xs font-bold hover:bg-mp-surface-hover"
        >
          質問用にコピー
        </button>
      </div>
      <p role="status" aria-live="polite" className="text-xs text-mp-green">
        {status === 'copied' ? 'コピーしました。質問先に貼り付けて、困っていることを書き足してください。' : ''}
      </p>
      {status === 'manual' && (
        <div className="space-y-1">
          <p className="text-xs text-mp-muted">自動でコピーできませんでした。下の文章を選択してコピーしてください。</p>
          <textarea
            ref={textareaRef}
            readOnly
            value={manualText}
            rows={8}
            aria-label="質問用の文章"
            className="w-full rounded border border-mp-border bg-mp-surface p-2 font-mono text-xs"
          />
        </div>
      )}
    </div>
  );
}
