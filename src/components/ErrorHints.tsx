import { useMemo } from 'react';
import { explainErrorMessage } from '../lib/errorHints';
import type { Language } from '../types/exam';

// Fixed Japanese explanations of a compiler / runtime error message
// (lib/errorHints), shown under the raw message. Renders nothing when no
// rule matches.
export function ErrorHints({ language, message }: { language: Language; message: string | null }) {
  const hints = useMemo(() => (message ? explainErrorMessage(language, message) : []), [language, message]);
  if (hints.length === 0) return null;
  return (
    <div className="rounded border border-mp-yellow/50 bg-mp-yellow/10 p-2 text-xs text-mp-fg">
      <p className="mb-1 font-bold">エラーメッセージの読み方</p>
      <ul className="list-disc space-y-1 pl-4">
        {hints.map((h) => (
          <li key={h}>{h}</li>
        ))}
      </ul>
    </div>
  );
}
