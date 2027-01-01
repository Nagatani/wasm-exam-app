import type { Language } from '../types/exam';
import type { JudgeOutcome } from '../types/student';
import { compileC, cRunnerState, prewarmCRunner, runCompiledC, stopCRun, type RunnerReadiness } from './cRunner';
import { prepareJs, runJsOnce, stopJsRun } from './jsRunner';
import { preparePy, prewarmPyRunner, pyRunnerState, runPyOnce, stopPyRun } from './pyRunner';
import { prewarmJavaRunner, runJavaOnce, stopJavaRun } from './javaRunner';
import type { WrittenFiles } from './writtenFiles';
import type { RunnableTestCase } from '../lib/runnableTestCase';
import type { ProducedFile, TaskFile } from '../../shared/taskFiles.js';
import {
  OUTPUT_LIMIT_MESSAGE,
  capOutput,
  storableText,
  isOutputOverLimit,
} from '../../judge/runner/shared/output.js';

export type { RunnerReadiness };

// Readiness of the two heavy client runtimes (C toolchain, Pyodide) so a
// warm-up UI can gate / reassure before an exam. JS/TS and Java (Demitasse,
// ~1MB bundled with the app) need no warm-up gate.
export function getRuntimeReadiness(): { c: RunnerReadiness; python: RunnerReadiness } {
  return { c: cRunnerState(), python: pyRunnerState() };
}

// One entry point for every browser-executed language. C, JS, TS and Python
// run on the same runtimes as the judge, so their outcomes also grade
// practice submits. Java runs on Demitasse (javaRunner.ts) for the student's
// 実行 / 自由入力で実行 only — its submits and grading go to the judge's
// JDK 25 (isServerExec). The shape it returns
// is exactly what the student flow feeds to the server's judge:
// { compileFailed, compileStderr, outcomes[] } — a self-declared verdict is
// never produced here.

export type ClientProgress =
  | { phase: 'compiling' }
  | { phase: 'running'; current: number; total: number };

export interface ClientExecResult {
  compileFailed: boolean;
  compileStderr: string;
  outcomes: JudgeOutcome[];
  // stderr of each test case that didn't finish normally (capped), keyed by
  // test case id. Stays in the browser (the student's page and its in-browser
  // AI error explanation); the server's Java runs return the same map.
  runtimeStderr: Record<string, string>;
  // The files each test case's run left (Java, Python), keyed by test case id.
  // Stays in the browser too.
  writtenFiles: Record<string, WrittenFiles>;
}

const MAX_RUNTIME_STDERR_CHARS = 2000;

export function prewarmClientRunner(language: Language): void {
  if (language === 'C') prewarmCRunner();
  else if (language === 'PYTHON') prewarmPyRunner();
  else if (language === 'JAVA') prewarmJavaRunner();
  // JS/TS need no warm-up.
}

// The run was stopped through its AbortSignal (停止, or the page moved on).
export class RunStoppedError extends Error {
  constructor() {
    super('実行を停止しました。');
    this.name = 'RunStoppedError';
  }
}

function stopRunner(language: Language): void {
  if (language === 'C') stopCRun();
  else if (language === 'JS' || language === 'TS') stopJsRun();
  else if (language === 'PYTHON') stopPyRun();
  else if (language === 'JAVA') stopJavaRun();
}

// Rejects with RunStoppedError as soon as the signal fires, and terminates the
// worker the program runs in. `work` itself notices at its next test case.
function stoppable<T>(language: Language, signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> {
  if (!signal) return work();
  if (signal.aborted) return Promise.reject(new RunStoppedError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      stopRunner(language);
      reject(new RunStoppedError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    work()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', onAbort));
  });
}

export async function runClientSide(
  language: Language,
  source: string,
  testCases: RunnableTestCase[],
  onProgress: (progress: ClientProgress) => void,
  signal?: AbortSignal,
): Promise<ClientExecResult> {
  const result = await stoppable(language, signal, () =>
    executeClientSide(language, source, testCases, onProgress, signal),
  );
  // stderr and files stay in the browser: the outcomes sent to the server keep the
  // exact JudgeOutcome shape.
  const runtimeStderr: Record<string, string> = {};
  const writtenFiles: Record<string, WrittenFiles> = {};
  for (const o of result.outcomes) {
    if (o.written) writtenFiles[o.testCaseId] = o.written;
    if (o.stage !== 'success' && o.stderr.trim() !== '') {
      runtimeStderr[o.testCaseId] = o.stderr.slice(0, MAX_RUNTIME_STDERR_CHARS);
    }
  }
  return {
    ...result,
    outcomes: result.outcomes.map(({ stderr: _stderr, written: _written, ...outcome }) => outcome),
    runtimeStderr,
    writtenFiles,
  };
}

// Outcome of the student's own "自由入力で実行" run (CustomInputRunner):
// one ad-hoc stdin, never sent to the server and never judged.
export interface CustomRunResult {
  compileFailed: boolean;
  compileStderr: string;
  outcome: ClientOutcome | null;
}

export async function runClientCustomInput(
  language: Language,
  source: string,
  input: string,
  onProgress: (progress: ClientProgress) => void,
  signal?: AbortSignal,
  // Java, Python: in the program's folder when it starts.
  files?: readonly TaskFile[],
): Promise<CustomRunResult> {
  const result = await stoppable(language, signal, () =>
    executeClientSide(language, source, [{ id: 'custom', input, files }], onProgress, signal),
  );
  return {
    compileFailed: result.compileFailed,
    compileStderr: result.compileStderr,
    outcome: result.outcomes[0] ?? null,
  };
}

export type ClientOutcome = JudgeOutcome & { stderr: string; written?: WrittenFiles | null };

async function executeClientSide(
  language: Language,
  source: string,
  testCases: RunnableTestCase[],
  reportProgress: (progress: ClientProgress) => void,
  signal: AbortSignal | undefined,
): Promise<{ compileFailed: boolean; compileStderr: string; outcomes: ClientOutcome[] }> {
  // Called before every step, so a stopped run ends here instead of going on
  // to its next test case.
  const onProgress = (progress: ClientProgress) => {
    if (signal?.aborted) throw new RunStoppedError();
    reportProgress(progress);
  };
  onProgress({ phase: 'compiling' });
  const total = testCases.length;
  const outcomes: ClientOutcome[] = [];
  // Wall-clock time per test case, measured around the runner call (so it
  // includes e.g. JS's per-test Worker startup) — a rough guide for the
  // teacher, never used for the verdict.
  const timed = async <T>(run: () => Promise<T>): Promise<[T, number]> => {
    const start = performance.now();
    const result = await run();
    return [result, Math.round(performance.now() - start)];
  };
  const record = (
    id: string,
    r: { ok: boolean; timedOut: boolean; stdout: string; stderr?: string; oom?: boolean; files?: WrittenFiles | null; produced?: ProducedFile[] },
    timeMs: number,
  ) => {
    const stage: JudgeOutcome['stage'] = r.timedOut
      ? 'tle'
      : r.oom
        ? 'mle'
        : r.ok
        ? 'success'
        : 'runtime_error';
    const stdout = storableText(r.stdout);
    // Output past the shared limit is a runtime error, exactly as on the judge.
    if (isOutputOverLimit(stdout)) {
      outcomes.push({
        testCaseId: id,
        stage: stage === 'success' ? 'runtime_error' : stage,
        stdout: capOutput(stdout),
        stderr: `${r.stderr ?? ''}${r.stderr ? '\n' : ''}${OUTPUT_LIMIT_MESSAGE}`,
        timeMs,
        written: r.files,
      });
      return;
    }
    outcomes.push({
      testCaseId: id,
      stage,
      stdout,
      stderr: r.stderr ?? '',
      timeMs,
      written: r.files,
      ...(r.produced && r.produced.length > 0 && { files: r.produced }),
    });
  };

  if (language === 'C') {
    const compiled = await compileC(source);
    if (!compiled.ok || !compiled.wasmBinary) {
      return { compileFailed: true, compileStderr: compiled.stderr, outcomes: [] };
    }
    for (const [index, tc] of testCases.entries()) {
      onProgress({ phase: 'running', current: index + 1, total });
      const wasm = compiled.wasmBinary;
      const [result, ms] = await timed(() => runCompiledC(wasm, tc.input));
      record(tc.id, result, ms);
    }
    return { compileFailed: false, compileStderr: '', outcomes };
  }

  if (language === 'JS' || language === 'TS') {
    const prepared = prepareJs(source, language);
    if (!prepared.ok) {
      return { compileFailed: true, compileStderr: prepared.error, outcomes: [] };
    }
    for (const [index, tc] of testCases.entries()) {
      onProgress({ phase: 'running', current: index + 1, total });
      const [result, ms] = await timed(() => runJsOnce(prepared.js, tc.input, language));
      record(tc.id, result, ms);
    }
    return { compileFailed: false, compileStderr: '', outcomes };
  }

  if (language === 'PYTHON') {
    const prepared = await preparePy(source);
    if (!prepared.ok) {
      return { compileFailed: true, compileStderr: prepared.error, outcomes: [] };
    }
    for (const [index, tc] of testCases.entries()) {
      onProgress({ phase: 'running', current: index + 1, total });
      const [result, ms] = await timed(() => runPyOnce(source, tc));
      record(tc.id, result, ms);
    }
    return { compileFailed: false, compileStderr: '', outcomes };
  }

  if (language === 'JAVA') {
    // Demitasse has no compile-only call: each test compiles and runs, and a
    // compile error shows up on the first.
    for (const [index, tc] of testCases.entries()) {
      onProgress({ phase: 'running', current: index + 1, total });
      const [result, ms] = await timed(() => runJavaOnce(source, tc));
      if (result.kind === 'compile_error') {
        return { compileFailed: true, compileStderr: result.stderr, outcomes: [] };
      }
      record(tc.id, result, ms);
    }
    return { compileFailed: false, compileStderr: '', outcomes };
  }

  throw new Error(`executeClientSide: ${language} is not a client-side language`);
}
