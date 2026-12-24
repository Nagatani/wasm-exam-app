import { useEffect, useRef } from 'react';
import { ErrorHints } from './ErrorHints';
import { verdictLabel, VERDICT_BANNER_COLOR } from '../lib/status';
import type { Language } from '../types/exam';
import type { JudgeVerdict } from '../types/student';

// Structured progress of a 実行 / 提出, so the UI shows a real bar instead of
// a status string. 'compiling' is indeterminate (the first C compile may pull
// a ~100MB toolchain); 'running' is proportional; 'server' is the
// indeterminate wait while the judge runs a Java program, 'judging' the wait
// for the server's comparison (or its recording of a 提出).
export type RunProgress =
  | { phase: 'compiling' }
  | { phase: 'running'; current: number; total: number }
  | { phase: 'server' }
  | { phase: 'judging' }
  | null;

function compilingMessage(language: Language): string {
  if (language === 'C') return 'コンパイル中...（初回はコンパイラのダウンロードのため数十秒〜数分かかることがあります）';
  if (language === 'PYTHON') return 'Python 実行環境を読み込み中...（初回は数十秒かかることがあります）';
  return 'コンパイル中...';
}

interface RunStatusProps {
  language: Language;
  points: number;
  // A run is under way: the progress bar shows while this holds.
  busy: boolean;
  // The last run was ended with 停止.
  stopped: boolean;
  progress: RunProgress;
  verdict: JudgeVerdict | null;
  compileError: string | null;
  // A short caveat under the verdict, e.g. JAVA_BROWSER_RUN_NOTE.
  note?: string;
}

// Java's 実行 runs on Demitasse in the browser, its grading on the judge's JDK.
export const JAVA_BROWSER_RUN_NOTE =
  'Java の「実行」はブラウザ上の簡易実行です。提出・採点は JDK 25 で行うため、まれに結果が異なることがあります。';

// The live region of the task pages (exam, practice, the teacher's preview):
// the progress of a run, then its verdict banner, and on a compile error the
// compiler output with hints. The per-test-case list is TestCaseResultList.
export function RunStatus({ language, points, busy, stopped, progress, verdict, compileError, note }: RunStatusProps) {
  // Below md the results are under the editor: a run started from there
  // (Ctrl+Enter) would seem to do nothing.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (verdict && window.matchMedia('(width < 48rem)').matches) ref.current?.scrollIntoView({ block: 'start' });
  }, [verdict]);
  return (
    <div
      ref={ref}
      role="status"
      aria-live="polite"
      className={(busy && progress) || verdict || stopped ? 'run-status space-y-3' : 'sr-only'}
    >
      {busy && progress && (
        <div className="space-y-1">
          <div
            role="progressbar"
            aria-label="テスト実行の進捗"
            aria-valuemin={progress.phase === 'running' ? 0 : undefined}
            aria-valuenow={progress.phase === 'running' ? progress.current : undefined}
            aria-valuemax={progress.phase === 'running' ? progress.total : undefined}
            className="h-1.5 w-full overflow-hidden rounded bg-base"
          >
            <div
              className={`h-full bg-accent transition-[width] duration-300 ${
                progress.phase === 'running' ? '' : 'progress-indeterminate'
              }`}
              style={
                progress.phase === 'running'
                  ? { width: `${(progress.current / Math.max(1, progress.total)) * 100}%` }
                  : undefined
              }
            />
          </div>
          <p className="text-xs text-muted">
            {progress.phase === 'compiling'
              ? compilingMessage(language)
              : progress.phase === 'server'
                ? 'サーバーでコンパイル・実行しています...'
                : progress.phase === 'judging'
                  ? '結果を確認しています...'
                  : `テストケース ${progress.current}/${progress.total} を実行中...`}
          </p>
        </div>
      )}

      {stopped && <p className="text-sm text-muted">実行を停止しました。</p>}

      {verdict && (
        <div
          className={`rounded border px-3 py-2 text-center font-bold ${VERDICT_BANNER_COLOR[verdict.overallStatus]}`}
        >
          {verdictLabel(verdict.overallStatus)}
          {verdict.overallStatus !== 'CE' && (
            <span className="ml-2 font-normal">
              （{verdict.score}/{points}点）
            </span>
          )}
        </div>
      )}
      {verdict && note && <p className="text-xs text-muted">{note}</p>}

      {verdict?.overallStatus === 'CE' && compileError && (
        <>
          <pre role="alert" className="whitespace-pre-wrap rounded bg-base p-3 text-xs text-danger">
            {compileError}
          </pre>
          <ErrorHints language={language} message={compileError} />
        </>
      )}
    </div>
  );
}
