import { useCallback, useEffect, useRef, useState } from 'react';
import type { EditorMarker } from '../components/CodeEditor';
import type { RunProgress } from '../components/RunStatus';
import { parseCompileErrors } from '../lib/compileErrors';
import { runnableTestCase } from '../lib/runnableTestCase';
import { runClientSide, type ClientExecResult } from '../runner/clientRunner';
import type { WrittenFiles } from '../runner/writtenFiles';
import type { Language } from '../types/exam';
import type { JudgeVerdict } from '../types/student';
import { useOnChange } from './useOnChange';

// What a run ended in: the verdict, plus the compiler's output for a CE,
// each failing test case's stderr and the files each one wrote.
export interface RunReport {
  verdict: JudgeVerdict;
  compileStderr?: string;
  runtimeStderr?: Record<string, string>;
  writtenFiles?: Record<string, WrittenFiles>;
}

export interface RunContext {
  signal: AbortSignal;
  onProgress: (progress: RunProgress) => void;
}

export const COMPILE_FAILED_VERDICT: JudgeVerdict = { overallStatus: 'CE', results: [], score: 0 };

/**
 * Runs `code` against every test case in the browser, then lets `judge`
 * (the server, or judgeSubmission in the teacher's preview) decide the
 * verdict. A compile error is a CE without asking it.
 */
export async function runInBrowser(
  { signal, onProgress }: RunContext,
  language: Language,
  code: string,
  testCases: readonly Parameters<typeof runnableTestCase>[0][],
  judge: (result: ClientExecResult) => Promise<JudgeVerdict> | JudgeVerdict,
): Promise<RunReport> {
  const result = await runClientSide(
    language,
    code,
    testCases.map(runnableTestCase),
    onProgress,
    signal,
  );
  if (result.compileFailed) {
    return { verdict: COMPILE_FAILED_VERDICT, compileStderr: result.compileStderr };
  }
  onProgress({ phase: 'judging' });
  return { verdict: await judge(result), runtimeStderr: result.runtimeStderr, writtenFiles: result.writtenFiles };
}

/**
 * The state of a task page's 実行 / 提出 (exam, practice, the teacher's
 * preview): progress, verdict, compile error with its editor markers, stderr,
 * and 停止. Another task (`resetKey`) starts from nothing, and stops a run
 * still going on for the previous one.
 */
export function useCodeRun(resetKey: string) {
  const [running, setRunning] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [progress, setProgress] = useState<RunProgress>(null);
  const [verdict, setVerdict] = useState<JudgeVerdict | null>(null);
  const [runtimeStderr, setRuntimeStderr] = useState<Record<string, string>>({});
  const [writtenFiles, setWrittenFiles] = useState<Record<string, WrittenFiles>>({});
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compileMarkers, setCompileMarkers] = useState<EditorMarker[]>([]);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const clear = useCallback(() => {
    setStopped(false);
    setProgress(null);
    setVerdict(null);
    setRuntimeStderr({});
    setWrittenFiles({});
    setCompileError(null);
    setCompileMarkers([]);
    setError(null);
  }, []);

  useOnChange(resetKey, () => {
    setRunning(false);
    clear();
  });
  useEffect(
    () => () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    },
    [resetKey],
  );

  // Resolves to the report, or null when the run failed (`error`) or was
  // stopped.
  const start = useCallback(
    async (language: Language, work: (ctx: RunContext) => Promise<RunReport>): Promise<RunReport | null> => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      const current = () => controllerRef.current === controller;
      setRunning(true);
      clear();
      try {
        const report = await work({
          signal: controller.signal,
          onProgress: (p) => {
            if (current()) setProgress(p);
          },
        });
        if (!current()) return null;
        if (report.verdict.overallStatus === 'CE') {
          const stderr = report.compileStderr || 'コンパイルエラーが発生しました。';
          setCompileError(stderr);
          setCompileMarkers(parseCompileErrors(language, stderr));
        }
        setRuntimeStderr(report.runtimeStderr ?? {});
        setWrittenFiles(report.writtenFiles ?? {});
        setVerdict(report.verdict);
        return report;
      } catch (err) {
        if (current()) setError(err instanceof Error ? err.message : '実行に失敗しました。');
        return null;
      } finally {
        if (current()) {
          controllerRef.current = null;
          setRunning(false);
          setProgress(null);
        }
      }
    },
    [clear],
  );

  const stop = useCallback(() => {
    if (!controllerRef.current) return;
    controllerRef.current.abort();
    controllerRef.current = null;
    setRunning(false);
    setProgress(null);
    setStopped(true);
  }, []);

  const clearMarkers = useCallback(() => setCompileMarkers((prev) => (prev.length > 0 ? [] : prev)), []);

  return {
    running,
    // Whether 停止 does anything now: once the program is done, the server is
    // already judging (or recording) the outcome.
    canStop: running && (progress === null || progress.phase === 'compiling' || progress.phase === 'running'),
    stopped,
    progress,
    verdict,
    runtimeStderr,
    writtenFiles,
    compileError,
    compileMarkers,
    error,
    start,
    stop,
    clear,
    clearMarkers,
  };
}
