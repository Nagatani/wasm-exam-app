import {
  C_MEMORY_LIMIT_BYTES as SHARED_C_MEMORY_LIMIT_BYTES,
  RUN_TIME_LIMIT_MS,
} from '../../judge/runner/shared/limits.js';
import type { CompileReply, CompileRequest } from './cCompile.worker';
import { withExitExplanation } from './cExit';
import { RUNTIME_SOURCES } from './runtimeSources';
import type { WrittenFiles } from './writtenFiles';
import type { RunnableTestCase } from '../lib/runnableTestCase';
import type { ProducedFile } from '../../shared/taskFiles.js';

// C runs in two dedicated workers, each with its own @wasmer/sdk: clang in
// cCompile.worker.ts and the compiled program in cRun.worker.ts. Nothing of
// the SDK runs on the page itself, so a compile never freezes the page, and a
// worker that hangs can be terminate()d and replaced.

export type RunnerReadiness = 'idle' | 'loading' | 'ready' | 'error';
let clangState: RunnerReadiness = 'idle';

// Whether the ~106MB clang toolchain has been fetched/initialised this page
// load (so a warm-up UI can show progress before the student starts an exam).
export function cRunnerState(): RunnerReadiness {
  return clangState;
}

const CLANG_LOAD_FAILURE_MESSAGE =
  'C の実行環境（clang）の読み込みに失敗しました。再度お試しください。解決しない場合はページを再読み込みしてください。';

// Where the worker downloads the package from, made absolute (a self-hosted
// `/runtimes/…` path would otherwise resolve against the worker's own URL).
function clangWebcUrl(): string {
  return new URL(RUNTIME_SOURCES.clangWebcUrl, globalThis.location?.href).href;
}

// The compile worker, reused for every compile and replaced only when one
// doesn't finish in time. (@wasmer/sdk 0.10 hung at about the 11th compile in
// one worker; with 0.19, 60 in a row stay at ~50 ms.)
interface CompileWorker {
  worker: Worker;
  // Resolves once clang is loaded in it; rejects with the load error.
  loaded: Promise<void>;
}

let current: CompileWorker | null = null;
let nextRequestId = 0;

function startCompileWorker(): CompileWorker {
  current?.worker.terminate();
  const worker = new Worker(new URL('./cCompile.worker.ts', import.meta.url), { type: 'module' });
  const id = ++nextRequestId;
  const loaded = new Promise<void>((resolve, reject) => {
    const onMessage = (e: MessageEvent<CompileReply>) => {
      if (e.data.id !== id) return;
      cleanup();
      if ('loadError' in e.data) reject(new Error(e.data.loadError));
      else resolve();
    };
    const onError = (e: ErrorEvent) => {
      cleanup();
      reject(new Error(e.message || 'compile worker failed'));
    };
    function cleanup() {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    }
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
  });
  const request: CompileRequest = { id, type: 'load', webcUrl: clangWebcUrl() };
  worker.postMessage(request);
  const entry: CompileWorker = { worker, loaded };
  current = entry;
  // Only an optimization here; whoever awaits `loaded` sees the error.
  loaded.catch(() => {});
  return entry;
}

function dropCompileWorker(entry: CompileWorker): void {
  entry.worker.terminate();
  if (current === entry) current = null;
}

// The current worker once clang is loaded in it (a first load downloads the
// package, so there is no time limit on it). A failed load drops the worker,
// so the next call — the student's next 実行 — loads again.
async function loadedCompileWorker(): Promise<CompileWorker> {
  const entry = current ?? startCompileWorker();
  if (clangState !== 'ready') clangState = 'loading';
  try {
    await entry.loaded;
  } catch (err) {
    console.error('clang toolchain load failed:', err);
    dropCompileWorker(entry);
    clangState = 'error';
    throw new Error(CLANG_LOAD_FAILURE_MESSAGE);
  }
  clangState = 'ready';
  return entry;
}

// Kick off the SDK init + ~100MB clang toolchain download ahead of time (e.g.
// on the student dashboard / when a task page mounts) so the first real
// compile isn't the thing that pays for it. Safe to call repeatedly, and
// failures are swallowed here since this is only an optimization; the actual
// compile path surfaces real errors.
export function prewarmCRunner(): void {
  loadedCompileWorker().catch(() => {});
}

export type RunCStage = 'compile_error' | 'runtime_error' | 'success';

// Wall-clock cap for a single C program run, in line with the JS (10s) and
// Python (15s) runners. Per-test-case configurable limits are a separate
// Phase 6 concern (currently Java-only); C is a fixed constant like the other
// client languages.
const C_TIME_LIMIT_MS = RUN_TIME_LIMIT_MS.C; // shared with the judge

// Linear-memory cap for compiled C programs (C_COMPILE_FLAGS).
export const C_MEMORY_LIMIT_BYTES = SHARED_C_MEMORY_LIMIT_BYTES;

export interface CompileResult {
  ok: boolean;
  wasmBinary: Uint8Array | null;
  stderr: string;
  exitCode: number | null;
}

export interface RunResult {
  ok: boolean;
  // The run hit the wall-clock limit and was abandoned. `clientRunner` maps
  // this to a `tle` outcome → `TLE` verdict. A memory cap (MLE) for C is still
  // Phase 6.
  timedOut: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  // What the program wrote, and the test case's expected files (`collect`).
  files: WrittenFiles | null;
  produced: ProducedFile[];
}

export interface RunCResult {
  stage: RunCStage;
  compileStderr: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

// One compile, from clang's start: a compile normally takes 0.3–2 s, so this
// only catches a hung worker. The compile is then tried once more on a fresh
// worker before it is reported as too slow.
const C_COMPILE_ATTEMPT_TIMEOUT_MS = 25_000;

const COMPILE_TIMEOUT_MESSAGE = 'コンパイルが制限時間内に終わりませんでした。もう一度実行してください。';

type AttemptResult = CompileResult | 'timeout';

async function compileOnce(source: string): Promise<AttemptResult> {
  const entry = await loadedCompileWorker();
  const { worker } = entry;
  const id = ++nextRequestId;
  const reply = await new Promise<CompileReply | 'timeout' | { id: number; crashed: string }>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMessage = (e: MessageEvent<CompileReply>) => {
      if (e.data.id !== id) return;
      if ('started' in e.data) {
        timer = setTimeout(() => {
          cleanup();
          resolve('timeout');
        }, C_COMPILE_ATTEMPT_TIMEOUT_MS);
        return;
      }
      cleanup();
      resolve(e.data);
    };
    const onError = (e: ErrorEvent) => {
      cleanup();
      resolve({ id, crashed: e.message || 'compile worker failed' });
    };
    function cleanup() {
      clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    }
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    const request: CompileRequest = { id, type: 'compile', webcUrl: clangWebcUrl(), source };
    worker.postMessage(request);
  });

  if (reply === 'timeout' || 'crashed' in reply || 'loadError' in reply) {
    if (reply !== 'timeout') console.error('C compile worker failed:', reply);
    dropCompileWorker(entry);
    return 'timeout';
  }
  if (!('ok' in reply)) throw new Error('unexpected compile worker reply');

  return { ok: reply.ok, wasmBinary: reply.wasm, stderr: reply.stderr, exitCode: reply.exitCode };
}

// Compiles serially (one clang at a time in the one worker).
let compileQueue: Promise<unknown> = Promise.resolve();

// Compiles once; the resulting wasmBinary can be run against many different
// stdin values via runCompiledC without paying the compile cost again — used
// by the student judge, which runs one program against every test case.
// Diagnostics are clang's own (`main.c:LINE:COL: error: …` with the line and
// a caret), exactly as it prints them.
export function compileC(sourceCode: string): Promise<CompileResult> {
  const run = async (): Promise<CompileResult> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await compileOnce(sourceCode);
      if (result !== 'timeout') return result;
    }
    // Not a compile error: clang itself didn't answer, so nothing is known
    // about the program (and a practice 提出 must not record one).
    throw new Error(COMPILE_TIMEOUT_MESSAGE);
  };
  const result = compileQueue.then(run, run);
  compileQueue = result.catch(() => {});
  return result;
}

// Runs the program with a wall-clock timeout in a dedicated worker
// (cRun.worker.ts). The whole worker (and the SDK's thread workers under it)
// is terminate()d on timeout, so a runaway program can't keep a CPU core busy,
// and a fresh one is created for the next run; the worker is otherwise reused across test cases, so the SDK is
// only initialised again after a timeout. Memory limits (MLE) are still
// Phase 6.
let runWorker: Worker | null = null;
let nextRunId = 0;

function getRunWorker(): Worker {
  runWorker ??= new Worker(new URL('./cRun.worker.ts', import.meta.url), { type: 'module' });
  return runWorker;
}

function killRunWorker(): void {
  runWorker?.terminate();
  runWorker = null;
}

// Stops the program that is running now (the student pressed 停止). A compile
// in progress is left to finish: it is short, and dropping its worker would
// load clang again.
export function stopCRun(): void {
  killRunWorker();
}

// The SDK init + module load before a run starts (first run, or after a
// timeout replaced the worker) — far more than any run, but bounded.
const C_RUN_SETUP_TIMEOUT_MS = 60_000;

interface RunReply {
  id: number;
  // Sent by the worker right before the program starts (see cRun.worker.ts).
  started?: boolean;
  ok?: boolean;
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
  // The WebAssembly trap that ended the program, if one did.
  trap?: string | null;
  files?: WrittenFiles | null;
  produced?: ProducedFile[];
  error?: string;
}

export async function runCompiledC(
  wasmBinary: Uint8Array,
  test: Omit<RunnableTestCase, 'id'>,
  timeoutMs: number = C_TIME_LIMIT_MS,
): Promise<RunResult> {
  const worker = getRunWorker();
  const id = ++nextRunId;

  const reply = await new Promise<RunReply | 'timeout'>((resolve) => {
    // Until the worker says the program started, only the setup timeout runs.
    let timer = setTimeout(() => {
      cleanup();
      if (runWorker === worker) killRunWorker();
      resolve({ id, error: 'C の実行環境の準備が時間内に終わりませんでした。再度お試しください。' });
    }, C_RUN_SETUP_TIMEOUT_MS);
    const onMessage = (e: MessageEvent<RunReply>) => {
      if (e.data.id !== id) return;
      if (e.data.started) {
        clearTimeout(timer);
        timer = setTimeout(() => {
          cleanup();
          if (runWorker === worker) killRunWorker();
          resolve('timeout');
        }, timeoutMs);
        return;
      }
      cleanup();
      resolve(e.data);
    };
    const onError = (e: ErrorEvent) => {
      cleanup();
      if (runWorker === worker) killRunWorker();
      resolve({ id, error: e.message || 'C の実行環境でエラーが発生しました。' });
    };
    function cleanup() {
      clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    }
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    // Copy, not transfer: the caller runs the same binary for every test case.
    worker.postMessage({ id, wasmBinary, stdin: test.input, files: test.files, collect: test.collect });
  });

  if (reply === 'timeout') {
    return {
      ok: false,
      timedOut: true,
      stdout: '',
      stderr: `実行時間が制限（${Math.round(timeoutMs / 1000)}秒）を超えました。`,
      exitCode: null,
      files: null,
      produced: [],
    };
  }
  if (reply.error !== undefined) {
    throw new Error(reply.error);
  }
  const ok = reply.ok ?? false;
  const exitCode = reply.exitCode ?? null;
  return {
    ok,
    timedOut: false,
    stdout: reply.stdout ?? '',
    stderr: ok ? (reply.stderr ?? '') : withExitExplanation(reply.stderr ?? '', exitCode, reply.trap),
    exitCode,
    files: reply.files ?? null,
    produced: reply.produced ?? [],
  };
}

// Convenience wrapper for single-shot compile+run use cases (e.g. SandboxPage).
export async function compileAndRunC(sourceCode: string, stdin: string): Promise<RunCResult> {
  const compileResult = await compileC(sourceCode);

  if (!compileResult.ok || !compileResult.wasmBinary) {
    return {
      stage: 'compile_error',
      compileStderr: compileResult.stderr,
      stdout: '',
      stderr: '',
      exitCode: compileResult.exitCode,
    };
  }

  const runResult = await runCompiledC(compileResult.wasmBinary, { input: stdin });

  return {
    stage: runResult.ok && !runResult.timedOut ? 'success' : 'runtime_error',
    compileStderr: compileResult.stderr,
    stdout: runResult.stdout,
    stderr: runResult.stderr,
    exitCode: runResult.exitCode,
  };
}
