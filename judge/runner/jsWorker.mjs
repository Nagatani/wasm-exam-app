// Node worker thread for ONE JS test case — the judge-side counterpart of
// src/runner/js.worker.ts. Same shared harness; run.mjs terminates this
// worker on timeout.
import { parentPort, workerData } from 'node:worker_threads';
import { runJsProgram } from './shared/jsHarness.js';

const { code, stdin, language, files, collect } = workerData;
const { ok, stdout, stderr, produced } = runJsProgram(code, stdin, language, files, collect);
parentPort.postMessage({ ok, stdout, stderr, produced });
