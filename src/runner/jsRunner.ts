import { transform } from 'sucrase';
import { prepareJsSource } from '../../judge/runner/shared/jsPrepare.js';
import { RUN_TIME_LIMIT_MS } from '../../judge/runner/shared/limits.js';
import type { ProducedFile } from '../../shared/taskFiles.js';
import type { RunnableTestCase } from '../lib/runnableTestCase.ts';
import type { WrittenFiles } from './writtenFiles.ts';

// JavaScript / TypeScript client-side runner. TS is type-stripped with sucrase
// (no type-checking — a type error won't fail the judge, only a syntax error
// will); the resulting JS runs one test case at a time in a throwaway Web
// Worker (see js.worker.ts) that is terminate()d on timeout.

export interface JsPrepareResult {
  ok: boolean;
  /** Executable JS (TS transpiled to JS; JS passed through). */
  js: string;
  /** Compile/syntax error message when ok is false. */
  error: string;
}

export interface JsRunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  // What the program left, and the test case's `collect` read back.
  files?: WrittenFiles | null;
  produced?: ProducedFile[];
}

const DEFAULT_TIMEOUT_MS = RUN_TIME_LIMIT_MS.JS;

// Transpile (TS) or syntax-check (JS) once; the result is reused for every
// test case, so a syntax error is reported before any test runs. The logic is
// shared with the judge (judge/runner/shared/jsPrepare.js), which runs it with
// the same sucrase version.
export function prepareJs(source: string, language: 'JS' | 'TS'): JsPrepareResult {
  return prepareJsSource(source, language, transform);
}

// Stops the program that is running now, if any (the student pressed 停止):
// its worker goes away, and whoever awaits the run has already moved on.
let runningWorker: Worker | null = null;
export function stopJsRun(): void {
  runningWorker?.terminate();
  runningWorker = null;
}

export async function runJsOnce(
  js: string,
  test: Omit<RunnableTestCase, 'id'>,
  language: 'JS' | 'TS',
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<JsRunResult> {
  // A module worker: js.worker.ts imports the harness shared with the judge,
  // which a classic worker can only do once Vite has bundled it (the
  // production build) — under the dev server it failed every run as RE.
  const worker = new Worker(new URL('./js.worker.ts', import.meta.url), { type: 'module' });
  runningWorker = worker;
  try {
    return await new Promise<JsRunResult>((resolve) => {
      const timer = setTimeout(() => {
        worker.terminate();
        resolve({ ok: false, stdout: '', stderr: '実行時間の上限を超えました。', timedOut: true });
      }, timeoutMs);

      worker.onmessage = (e: MessageEvent) => {
        clearTimeout(timer);
        resolve({ ...(e.data as Omit<JsRunResult, 'timedOut'>), timedOut: false });
      };
      worker.onerror = (e: ErrorEvent) => {
        clearTimeout(timer);
        resolve({ ok: false, stdout: '', stderr: e.message || 'worker error', timedOut: false });
      };

      worker.postMessage({ code: js, stdin: test.input, language, files: test.files, collect: test.collect });
    });
  } finally {
    if (runningWorker === worker) runningWorker = null;
    worker.terminate();
  }
}

