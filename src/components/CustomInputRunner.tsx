import { useEffect, useId, useRef, useState } from 'react';
import {
  runClientCustomInput,
  type ClientProgress,
  type CustomRunResult,
} from '../runner/clientRunner';
import type { Language } from '../types/exam';
import { ErrorHints } from './ErrorHints';

// "自由入力で実行": the student types any stdin and runs their current code
// once against it — stdout, stderr, how it ended and the time, like
// AtCoder's コードテスト. Browser-only (C/JS/TS/Python): nothing is sent to
// the server, nothing is judged or recorded, so it adds no judge load during
// an exam. Typing in this textarea is not editor typing and is deliberately
// not counted in the keystroke metrics.

const STAGE_LABEL: Record<NonNullable<CustomRunResult['outcome']>['stage'], string> = {
  success: '正常終了',
  runtime_error: '実行時エラー',
  tle: '実行時間の上限を超えました',
  mle: 'メモリの上限を超えました',
};

const STAGE_COLOR: Record<NonNullable<CustomRunResult['outcome']>['stage'], string> = {
  success: 'text-mp-green',
  runtime_error: 'text-mp-yellow',
  tle: 'text-mp-orange',
  mle: 'text-mp-orange',
};

interface CustomInputRunnerProps {
  language: Language;
  code: string;
  input: string;
  onInputChange: (input: string) => void;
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
  disabled,
  onBusyChange,
  focusSignal,
}: CustomInputRunnerProps) {
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ClientProgress | null>(null);
  const [result, setResult] = useState<CustomRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const inputId = useId();

  useEffect(() => {
    if (focusSignal === 0) return;
    setOpen(true);
    // Wait for <details> to open before focusing.
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [focusSignal]);

  async function handleRun() {
    setRunning(true);
    onBusyChange(true);
    setResult(null);
    setError(null);
    try {
      setResult(await runClientCustomInput(language, code, input, setProgress));
    } catch (err) {
      setError(err instanceof Error ? err.message : '実行に失敗しました。');
    } finally {
      setRunning(false);
      setProgress(null);
      onBusyChange(false);
    }
  }

  const outcome = result?.outcome ?? null;

  return (
    <details
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="rounded border border-mp-border bg-mp-bg"
    >
      <summary className="cursor-pointer select-none px-3 py-2 text-sm font-bold">
        自由入力で実行
        <span className="ml-2 text-xs font-normal text-mp-muted">
          自分で入力を決めて試せます（採点・記録はされません）
        </span>
      </summary>
      <div className="space-y-2 border-t border-mp-border p-3">
        <label htmlFor={inputId} className="block text-xs font-semibold text-mp-muted">
          標準入力
        </label>
        <textarea
          id={inputId}
          ref={textareaRef}
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          rows={4}
          spellCheck={false}
          className="w-full resize-y rounded border border-mp-border bg-mp-surface p-2 font-mono text-xs"
          placeholder={'例:\n3 5'}
        />
        {input === '' && (
          <p className="text-xs text-mp-muted">
            入力が空です。入力を読み込むプログラムは、何も読めずに止まったりエラーになったりします。
          </p>
        )}
        <button
          type="button"
          onClick={() => void handleRun()}
          disabled={disabled || running}
          className="w-full rounded border border-mp-cyan px-3 py-1.5 text-sm font-bold text-mp-cyan hover:bg-mp-cyan/10 disabled:opacity-50"
        >
          {running
            ? progress?.phase === 'compiling'
              ? '準備・コンパイル中...'
              : '実行中...'
            : '▶ この入力で実行'}
        </button>

        <div role="status" aria-live="polite" className="space-y-2">
          {error && <p className="text-xs text-mp-red">{error}</p>}
          {result?.compileFailed && (
            <div>
              <p className="text-xs font-bold text-mp-yellow">⚠️ コンパイルエラー</p>
              <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-mp-surface p-2 text-xs text-mp-red">
                {result.compileStderr}
              </pre>
              <div className="mt-2">
                <ErrorHints language={language} message={result.compileStderr} />
              </div>
            </div>
          )}
          {outcome && (
            <div className="space-y-2">
              <p className="text-xs">
                <span className={`font-bold ${STAGE_COLOR[outcome.stage]}`}>
                  {STAGE_LABEL[outcome.stage]}
                </span>
                {outcome.timeMs !== undefined && (
                  <span className="ml-2 text-mp-muted" title="実行時間（この端末での目安）">
                    {outcome.timeMs}ms
                  </span>
                )}
              </p>
              <div>
                <p className="text-xs font-semibold text-mp-muted">標準出力</p>
                <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded bg-mp-surface p-2 font-mono text-xs">
                  {outcome.stdout === '' ? <span className="text-mp-muted">(出力なし)</span> : outcome.stdout}
                </pre>
              </div>
              {outcome.stderr !== '' && (
                <div>
                  <p className="text-xs font-semibold text-mp-muted">エラー出力</p>
                  <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-mp-surface p-2 font-mono text-xs text-mp-red">
                    {outcome.stderr}
                  </pre>
                  <div className="mt-2">
                    <ErrorHints language={language} message={outcome.stderr} />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </details>
  );
}
