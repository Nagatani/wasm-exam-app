import { useEffect, useId, useRef, useState } from 'react';
import {
  RunStoppedError,
  runClientCustomInput,
  type ClientProgress,
  type CustomRunResult,
} from '../runner/clientRunner';
import type { Language } from '../types/exam';
import type { TaskFile } from '../../shared/taskFiles.js';
import { CustomRunOutput } from './CustomRunOutput';
import { useOnChange } from '../hooks/useOnChange';
import { ErrorText } from './ErrorText';

// "自由入力で実行": the student types any stdin and runs their current code
// once against it — stdout, stderr, how it ended and the time, like
// AtCoder's コードテスト. Browser-only (C/JS/TS/Python): nothing is sent to
// the server, nothing is judged or recorded, so it adds no judge load during
// an exam. Typing in this textarea is not editor typing and is deliberately
// not counted in the keystroke metrics.

interface CustomInputRunnerProps {
  language: Language;
  code: string;
  input: string;
  onInputChange: (input: string) => void;
  // C, Java, Python: the input files of the sample the input came from, editable here
  // (so a program reading a file can be tried with other contents).
  files: TaskFile[];
  onFilesChange: (files: TaskFile[]) => void;
  // True while the page's own run/save/submit is in flight — the runtimes
  // (one clang, one Pyodide worker) are shared, so runs never overlap.
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  // Bumped by the page when a sample's 「この入力で試す」 fills `input`, so the
  // section opens and focuses the textarea.
  focusSignal: number;
}

export function CustomInputRunner({
  language,
  code,
  input,
  onInputChange,
  files,
  onFilesChange,
  disabled,
  onBusyChange,
  focusSignal,
}: CustomInputRunnerProps) {
  const [open, setOpen] = useState(focusSignal !== 0);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ClientProgress | null>(null);
  const [result, setResult] = useState<CustomRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const inputId = useId();
  const abortRef = useRef<AbortController | null>(null);
  // Leaving the page (or the task) stops the run.
  useEffect(() => () => abortRef.current?.abort(), []);

  useOnChange(focusSignal, () => setOpen(true));
  useEffect(() => {
    if (focusSignal === 0) return;
    // Wait for <details> to open before focusing.
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [focusSignal]);

  async function handleRun() {
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    onBusyChange(true);
    setResult(null);
    setError(null);
    try {
      setResult(await runClientCustomInput(language, code, input, setProgress, controller.signal, files));
    } catch (err) {
      if (!(err instanceof RunStoppedError) || !controller.signal.aborted) {
        setError(err instanceof Error ? err.message : '実行に失敗しました。');
      }
    } finally {
      setRunning(false);
      setProgress(null);
      onBusyChange(false);
    }
  }

  return (
    <details
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="well"
    >
      <summary className="cursor-pointer select-none px-3 py-2 text-sm font-bold">
        自由入力で実行
        <span className="ml-2 text-xs font-normal text-muted">
          自分で入力を決めて試せます（採点・記録はされません）
        </span>
      </summary>
      <div className="space-y-2 border-t border-default p-3">
        <label htmlFor={inputId} className="block text-xs font-semibold text-muted">
          標準入力
        </label>
        <textarea
          id={inputId}
          ref={textareaRef}
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          rows={4}
          spellCheck={false}
          className="input input--surface w-full resize-y font-mono text-xs p-2"
          placeholder={'例:\n3 5'}
        />
        {input === '' && (
          <p className="text-xs text-muted">
            入力が空です。入力を読み込むプログラムは、何も読めずに止まったりエラーになったりします。
          </p>
        )}
        {files.map((f, i) => (
          <label key={f.name} className="block text-xs font-semibold text-muted">
            入力ファイル <span className="font-mono">{f.name}</span>
            <textarea
              value={f.content}
              onChange={(e) =>
                onFilesChange(files.map((other, n) => (n === i ? { ...other, content: e.target.value } : other)))
              }
              rows={3}
              spellCheck={false}
              className="input input--surface mt-1 w-full resize-y font-mono text-xs p-2"
            />
          </label>
        ))}
        <button
          type="button"
          onClick={() => void handleRun()}
          disabled={disabled || running}
          className="btn btn--accent btn--outline btn--block"
        >
          {running
            ? progress?.phase === 'compiling'
              ? '準備・コンパイル中...'
              : '実行中...'
            : '▶ この入力で実行'}
        </button>
        {running && (
          <button
            type="button"
            onClick={() => abortRef.current?.abort()}
            className="btn btn--danger btn--outline btn--block"
          >
            ■ 停止
          </button>
        )}

        <div role="status" aria-live="polite" className="space-y-2">
          <ErrorText className="text-xs">{error}</ErrorText>
          {result && <CustomRunOutput language={language} result={result} />}
        </div>
      </div>
    </details>
  );
}
