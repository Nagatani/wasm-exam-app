import { interpretDemitasseReply, JAVA_OUTPUT_CAP_BYTES, type DemitasseReply, type JavaRunResult } from './javaResult.ts';
import type { WrittenFiles } from './writtenFiles.ts';
import type { ProducedFile } from '../../shared/taskFiles.js';
import type { RunnableTestCase } from '../lib/runnableTestCase.ts';

// Java in the browser (java.worker.ts, Demitasse). Only the student's 実行 and
// 自由入力で実行 use it; practice submits, exam grading and the teacher's
// checks run on the judge's JDK 25, so the limits here are the browser's own:
// a wall clock like the other browser languages (Demitasse is 10–40× slower
// than HotSpot, so the judge's per-test Java limit can't be mirrored).

const JAVA_BROWSER_TIME_LIMIT_MS = 10_000;
const LOAD_TIMEOUT_MS = 30_000;
const LIMITS = {
  // High enough that the wall clock stops a long run first.
  maxSteps: 2 ** 40,
  // The judge runs with -Xss16m; plain recursion that deep must not be a
  // false StackOverflowError here.
  maxCallDepth: 500_000,
  // See JAVA_OUTPUT_CAP_BYTES: too much output → RE, endless output → TLE.
  maxOutputBytes: JAVA_OUTPUT_CAP_BYTES,
};

const LOAD_FAILURE_MESSAGE =
  'Java の実行環境の読み込みに失敗しました。ページを再読み込みしてから、もう一度お試しください。';

let worker: Worker | null = null;
let nextRequestId = 0;

function getWorker(): Worker {
  if (!worker) worker = new Worker(new URL('./java.worker.ts', import.meta.url), { type: 'module' });
  return worker;
}

function resetWorkerIfCurrent(w: Worker): void {
  if (worker !== w) return;
  w.terminate();
  worker = null;
}

interface WorkerReply {
  id: number;
  ok?: boolean;
  reply?: DemitasseReply;
  files?: WrittenFiles | null;
  produced?: ProducedFile[];
  fatal?: boolean;
  timedOut?: boolean;
}

// One request on the current worker; only its own reply (by id) is taken.
function call(message: Record<string, unknown>, timeoutMs: number): Promise<WorkerReply> {
  const w = getWorker();
  const id = ++nextRequestId;
  return new Promise((resolve) => {
    const done = (reply: WorkerReply) => {
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
      clearTimeout(timer);
      resolve(reply);
    };
    const timer = setTimeout(() => {
      resetWorkerIfCurrent(w);
      done({ id, timedOut: true });
    }, timeoutMs);
    const onMessage = (e: MessageEvent<WorkerReply>) => {
      if (e.data.id !== id) return;
      if (e.data.fatal) resetWorkerIfCurrent(w);
      done(e.data);
    };
    const onError = () => {
      resetWorkerIfCurrent(w);
      done({ id, fatal: true });
    };
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    w.postMessage({ ...message, id });
  });
}

let loadedWorker: Worker | null = null;

// Loads the wasm early (a task page opens) so the first 実行 doesn't wait.
export function prewarmJavaRunner(): void {
  void ensureLoaded();
}

async function ensureLoaded(): Promise<boolean> {
  const w = getWorker();
  if (loadedWorker === w) return true;
  const reply = await call({ op: 'prepare' }, LOAD_TIMEOUT_MS);
  if (reply.ok && worker === w) loadedWorker = w;
  return reply.ok === true;
}

// Stops the program that is running now (the student pressed 停止) and loads
// a fresh worker for the next run. One still loading is left alone.
export function stopJavaRun(): void {
  if (!worker || loadedWorker !== worker) return;
  resetWorkerIfCurrent(worker);
  prewarmJavaRunner();
}

export async function runJavaOnce(
  source: string,
  { input, files, collect }: Omit<RunnableTestCase, 'id'>,
): Promise<JavaRunResult & { files?: WrittenFiles | null; produced?: ProducedFile[] }> {
  // The load has its own timeout, so the run limit never includes it.
  if (!(await ensureLoaded())) {
    return { kind: 'run', ok: false, stdout: '', stderr: LOAD_FAILURE_MESSAGE, timedOut: false, oom: false };
  }
  const reply = await call({ op: 'run', source, stdin: input, files, collect, limits: LIMITS }, JAVA_BROWSER_TIME_LIMIT_MS);
  if (reply.timedOut) {
    return { kind: 'run', ok: false, stdout: '', stderr: '実行時間の上限を超えました。', timedOut: true, oom: false };
  }
  if (reply.fatal || !reply.reply) {
    return {
      kind: 'run',
      ok: false,
      stdout: '',
      stderr: 'Java の実行環境で問題が起きました。もう一度実行してください。',
      timedOut: false,
      oom: false,
    };
  }
  return { ...interpretDemitasseReply(reply.reply, source), files: reply.files, produced: reply.produced };
}
