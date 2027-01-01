// Judge-side runner for JS / TS / Python. Judge.java writes one request as
// JSON to stdin and reads one JSON object per line from stdout:
//   request:  { language: 'JS'|'TS'|'PYTHON', code, tests: [{ id, stdin, files?, collect? }] }
//   response: { compile: { ok, stderr } }
//             { id, stdout, stderr, exitCode, timedOut, oom, timeMs, files? }  per test
//   (files / collect: see shared/jsFiles.js and shared/pyodideProgram.js)
// Each test's line is written as soon as it is done: a program can take this
// whole process down (V8 aborts it when a Map outgrows the heap; the container
// may run out of memory), and Judge.java then knows which test did and goes on
// with the next in a new process. Everything that decides a
// program's outcome — stdin helpers, output formatting, TS transform, the
// Python exec template, the per-test time limit, and the worker lifecycle
// (fresh worker per JS test; one reused Pyodide worker, recreated after a
// timeout) — mirrors src/runner/* in the browser, mostly via ./shared.
import { Worker } from 'node:worker_threads';
import { prepareJsSource } from './shared/jsPrepare.js';
import { RUN_TIME_LIMIT_MS } from './shared/limits.js';
import { capOutput } from './shared/output.js';

// Same as pyRunner.ts's LOAD_TIMEOUT_MS (first Pyodide load).
const PY_LOAD_TIMEOUT_MS = 90_000;
// Judge-only safety net (the browser has no equivalent): cap a JS worker's
// heap so one runaway program can't take the whole container down.
const JS_WORKER_HEAP_MB = 256;
// stderr cap (stdout is cut by the shared capOutput, whose marker tells the
// app server the output went past the limit; Judge.java caps both again).
const MAX_STREAM_CHARS = 64 * 1024;

const request = JSON.parse(await readStdin());
await handle(request);

// Synchronous (stdout is a pipe), so a line is out before the next test runs.
function reply(line) {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

async function readStdin() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

async function handle({ language, code, tests }) {
  if (language === 'JS' || language === 'TS') return runJs(language, code, tests);
  if (language === 'PYTHON') return runPython(code, tests);
  throw new Error(`unsupported language: ${language}`);
}

async function runJs(language, code, tests) {
  // Loaded only for JS/TS (~20ms of CPU a Python request doesn't need).
  const { transform } = await import('sucrase');
  const prepared = prepareJsSource(code, language, transform);
  reply({ compile: { ok: prepared.ok, stderr: prepared.ok ? '' : prepared.error } });
  if (!prepared.ok) return;
  const limit = RUN_TIME_LIMIT_MS[language];
  for (const test of tests) {
    const started = performance.now();
    const outcome = await new Promise((resolve) => {
      const worker = new Worker(new URL('./jsWorker.mjs', import.meta.url), {
        workerData: { code: prepared.js, stdin: test.stdin, language, files: test.files, collect: test.collect },
        resourceLimits: { maxOldGenerationSizeMb: JS_WORKER_HEAP_MB },
      });
      const timer = setTimeout(() => {
        void worker.terminate();
        resolve({ ok: false, stdout: '', stderr: '実行時間の上限を超えました。', timedOut: true });
      }, limit);
      worker.once('message', (r) => {
        clearTimeout(timer);
        void worker.terminate();
        resolve({ ...r, timedOut: false });
      });
      worker.once('error', (err) => {
        clearTimeout(timer);
        resolve({ ok: false, stdout: '', stderr: String(err?.message ?? err), timedOut: false });
      });
    });
    reply(toResult(test.id, outcome, started));
  }
}

async function runPython(code, tests) {
  let worker = null;
  let nextId = 0;
  const getWorker = () => (worker ??= new Worker(new URL('./pyWorker.mjs', import.meta.url)));
  const reset = () => {
    if (worker) void worker.terminate();
    worker = null;
  };
  // One request/response on the (possibly new) worker, with a timeout that
  // kills it — pyRunner.ts's call().
  const call = (message, timeoutMs) => {
    const w = getWorker();
    const id = ++nextId;
    return new Promise((resolve) => {
      const onMessage = (reply) => {
        if (reply.id !== id) return;
        cleanup();
        if (reply.fatal) reset();
        resolve(reply);
      };
      const onError = (err) => {
        cleanup();
        reset();
        resolve({ fatal: true, error: String(err?.message ?? err) });
      };
      const timer = setTimeout(() => {
        cleanup();
        reset();
        resolve({ timedOut: true });
      }, timeoutMs);
      function cleanup() {
        clearTimeout(timer);
        w.off('message', onMessage);
        w.off('error', onError);
      }
      w.on('message', onMessage);
      w.on('error', onError);
      w.postMessage({ ...message, id });
    });
  };

  try {
    const check = await call({ op: 'check', source: code }, PY_LOAD_TIMEOUT_MS);
    if (check.timedOut || check.fatal) {
      throw new Error(`Pyodide failed to load: ${check.error ?? 'timeout'}`);
    }
    reply({ compile: { ok: check.ok, stderr: check.ok ? '' : check.error } });
    if (!check.ok) return;

    for (const test of tests) {
      const started = performance.now();
      const answer = await call({ op: 'run', source: code, stdin: test.stdin, files: test.files, collect: test.collect }, RUN_TIME_LIMIT_MS.PYTHON);
      const outcome = answer.timedOut
        ? { ok: false, stdout: '', stderr: '実行時間の上限を超えました。', timedOut: true }
        : answer.fatal
          ? { ok: false, stdout: '', stderr: answer.error, timedOut: false }
          : { ...answer, timedOut: false };
      reply(toResult(test.id, outcome, started));
    }
  } finally {
    reset();
  }
}

function toResult(id, outcome, started) {
  return {
    id,
    stdout: capOutput(outcome.stdout ?? ''),
    stderr: (outcome.stderr ?? '').slice(0, MAX_STREAM_CHARS),
    exitCode: outcome.timedOut ? null : outcome.ok ? 0 : 1,
    timedOut: !!outcome.timedOut,
    oom: !!outcome.oom,
    timeMs: Math.round(performance.now() - started),
    ...(outcome.produced?.length > 0 && { files: outcome.produced }),
  };
}
