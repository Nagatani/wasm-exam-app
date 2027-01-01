import { RUN_TIME_LIMIT_MS } from '../../judge/runner/shared/limits.js';
import type { ProducedFile } from '../../shared/taskFiles.js';
import type { RunnableTestCase } from '../lib/runnableTestCase.ts';
import type { WrittenFiles } from './writtenFiles.ts';
import { RUNTIME_SOURCES } from './runtimeSources.ts';

// Python client-side runner backed by Pyodide in a Web Worker (see
// py.worker.ts). The worker is reused across a run's test cases so Pyodide
// only loads once (~10MB from the CDN on first use); on a timeout it is
// terminate()d and a fresh one is created on the next call.

export interface PyPrepareResult {
  ok: boolean;
  error: string;
}

export interface PyRunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  // The program died with MemoryError (Pyodide's wasm heap is exhausted) —
  // reported as MLE, like Java's -Xmx OutOfMemoryError on the judge.
  oom?: boolean;
  // What the program left, and the test case's `collect` read back.
  files?: WrittenFiles | null;
  produced?: ProducedFile[];
}

// Where Pyodide is downloaded from (CDN or a self-hosted copy — see
// runtimeSources.ts). Resolved here on the main thread and sent with every
// message, so the worker needs no build-time configuration of its own.
const PYODIDE_BASE_URL = RUNTIME_SOURCES.pyodideBaseUrl;

// First call pulls the Pyodide runtime; later calls are fast.
const LOAD_TIMEOUT_MS = 90_000;
const RUN_TIMEOUT_MS = RUN_TIME_LIMIT_MS.PYTHON; // shared with the judge

let worker: Worker | null = null;

function getWorker(): Worker {
  if (!worker) {
    // A module worker (see py.worker.ts): a classic one can't import the
    // program code shared with the judge under the dev server.
    worker = new Worker(new URL('./py.worker.ts', import.meta.url), { type: 'module' });
  }
  return worker;
}

// The worker whose Pyodide has loaded (it answered a `prepare`). A `run` on
// any other worker loads Pyodide first under the load timeout, so the 15s
// run limit never includes the download (e.g. the test after a TLE, which
// gets a fresh worker).
let loadedWorker: Worker | null = null;

function resetWorker(): void {
  worker?.terminate();
  worker = null;
  loadedWorker = null;
}

// Resets only if `w` is still the current worker: a timer or error from a
// call on an earlier worker must not kill the one that replaced it.
function resetWorkerIfCurrent(w: Worker): void {
  if (worker === w) resetWorker();
}

// Kick off the Pyodide download early (e.g. when a Python task page opens) so
// the first real run isn't the thing that waits for it.
type PyState = 'idle' | 'loading' | 'ready' | 'error';
let pyState: PyState = 'idle';

// Whether the ~10MB Pyodide runtime has finished loading this page load.
export function pyRunnerState(): PyState {
  return pyState;
}

export function prewarmPyRunner(): void {
  if (pyState === 'loading' || pyState === 'ready') return;
  pyState = 'loading';
  void call({ op: 'prepare', source: 'pass' }, LOAD_TIMEOUT_MS).then((r) => {
    pyState = r.ok ? 'ready' : 'error';
  });
}

interface WorkerReply {
  op: string;
  // Echo of the request id (see call()).
  id?: number;
  ok?: boolean;
  error?: string;
  stdout?: string;
  stderr?: string;
  timedOut?: boolean;
  oom?: boolean;
  files?: WrittenFiles | null;
  produced?: ProducedFile[];
  // Set by py.worker.ts's outer catch — an infrastructure-level failure
  // (Pyodide itself failed to load, typically a network/CDN problem) as
  // opposed to a student-code compile/runtime error. Used to show a distinct,
  // friendlier message instead of the raw browser error text.
  fatal?: boolean;
}

const RUNTIME_LOAD_TIMEOUT_MESSAGE = 'Python 実行環境の読み込みがタイムアウトしました。再度お試しください。';
const RUNTIME_LOAD_FAILURE_MESSAGE =
  'Python 実行環境（Pyodide）の読み込みに失敗しました。ネットワーク環境を確認するか、しばらくしてから再度お試しください。';

// Every request carries an id the worker echoes back, and each call only
// accepts the reply with its own id. Without this, two calls in flight on the
// same worker (e.g. the page-open prewarm still loading Pyodide when the
// student presses 実行) each took whichever reply came first — the prewarm's
// `prepare` reply was then consumed as the run result: empty stdout → a false
// WA (found by the E2E suite on a CI runner with a cold Pyodide cache).
let nextRequestId = 0;

function call(message: Record<string, unknown>, timeoutMs: number): Promise<WorkerReply> {
  const w = getWorker();
  const id = ++nextRequestId;
  return new Promise<WorkerReply>((resolve) => {
    const timer = setTimeout(() => {
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
      resetWorkerIfCurrent(w);
      resolve({ op: String(message.op), timedOut: true });
    }, timeoutMs);

    const onMessage = (e: MessageEvent) => {
      if ((e.data as WorkerReply).id !== id) return; // another call's reply
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
      clearTimeout(timer);
      const reply = e.data as WorkerReply;
      // A `fatal` reply means Pyodide itself failed to load inside the
      // worker; unlike a normal ok:false (student code failed), the worker's
      // internal `pyodidePromise` can be left memoized-rejected, so keeping
      // this worker around would make every future call fail the same way
      // without ever retrying the load. Reset it so the next call gets a
      // fresh worker (and therefore an actual retry), matching the message's
      // "しばらくしてから再度お試しください".
      if (reply.fatal) resetWorkerIfCurrent(w);
      else if (reply.op === 'prepare' && worker === w) loadedWorker = w;
      resolve(reply);
    };
    const onError = (e: ErrorEvent) => {
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
      clearTimeout(timer);
      resetWorkerIfCurrent(w);
      // A worker-level 'error' event (as opposed to a normal reply message)
      // means the worker crashed outright — treat it the same as py.worker.ts's
      // own `fatal` replies so `preparePy`/`runPyOnce` show the friendly
      // load-failure message instead of an empty/raw one. resetWorker() also
      // clears the memoized worker so the *next* call gets a fresh one to
      // retry against (unlike C's memoized clang promise — see cRunner.ts).
      resolve({ op: String(message.op), ok: false, fatal: true, stderr: e.message || '' });
    };

    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    w.postMessage({ ...message, id, baseUrl: PYODIDE_BASE_URL });
  });
}

// Stops the program that is running now (the student pressed 停止). A worker
// still loading Pyodide is left alone, so the download isn't started over; a
// fresh one loads in the background for the next run.
export function stopPyRun(): void {
  if (!worker || loadedWorker !== worker) return;
  resetWorker();
  void call({ op: 'prepare', source: 'pass' }, LOAD_TIMEOUT_MS);
}

// Rejects when Pyodide couldn't be loaded: that says nothing about the
// program, so it must not become a CE (a practice 提出 would record it).
export async function preparePy(source: string): Promise<PyPrepareResult> {
  const reply = await call({ op: 'prepare', source }, LOAD_TIMEOUT_MS);
  if (reply.timedOut) throw new Error(RUNTIME_LOAD_TIMEOUT_MESSAGE);
  if (reply.fatal) throw new Error(RUNTIME_LOAD_FAILURE_MESSAGE);
  return { ok: reply.ok ?? false, error: reply.error ?? '' };
}

export async function runPyOnce(source: string, test: Omit<RunnableTestCase, 'id'>): Promise<PyRunResult> {
  if (!worker || loadedWorker !== worker) {
    const loaded = await call({ op: 'prepare', source: 'pass' }, LOAD_TIMEOUT_MS);
    if (loaded.timedOut) throw new Error(RUNTIME_LOAD_TIMEOUT_MESSAGE);
    if (loaded.fatal) throw new Error(RUNTIME_LOAD_FAILURE_MESSAGE);
  }
  const reply = await call({ op: 'run', source, stdin: test.input, files: test.files, collect: test.collect }, RUN_TIMEOUT_MS);
  if (reply.timedOut) {
    return { ok: false, stdout: '', stderr: '実行時間の上限を超えました。', timedOut: true };
  }
  if (reply.fatal) {
    // Pyodide was loaded, so the program itself broke the interpreter: a
    // runtime error, as in the judge's run.mjs.
    return { ok: false, stdout: '', stderr: 'プログラムの実行中に Python が異常終了しました。', timedOut: false };
  }
  return {
    ok: reply.ok ?? false,
    stdout: reply.stdout ?? '',
    stderr: reply.stderr ?? '',
    timedOut: false,
    oom: reply.oom ?? false,
    files: reply.files,
    produced: reply.produced,
  };
}
