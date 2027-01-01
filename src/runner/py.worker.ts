// @ts-nocheck
import { checkPythonSyntax, limitPythonMemory, PYTHON_ENV, pythonFiles, runPythonProgram } from '../../judge/runner/shared/pyodideProgram.js';
import { collectWrittenFiles } from './writtenFiles.ts';
// Pyodide (CPython -> WASM) running in a Web Worker. One worker is reused
// across the test cases of a run (Pyodide loads once, ~10MB from the CDN on
// first use); pyRunner.ts terminate()s and recreates it on timeout so an
// infinite loop can't wedge things. Where Pyodide is loaded from (jsDelivr by
// default, or a self-hosted copy under /runtimes) is decided by pyRunner.ts
// and arrives as `baseUrl` on every message.
//
// This is a module worker, so Pyodide comes from its ES module build
// (pyodide.mjs) through import(), not importScripts(pyodide.js), which only
// classic workers have. A classic worker can't use this file's import of the
// judge-shared program code under the Vite dev server (only the production
// build bundles it away).

let pyodidePromise = null;
limitPythonMemory();
function getPyodide(baseUrl) {
  if (!pyodidePromise) {
    pyodidePromise = import(/* @vite-ignore */ `${baseUrl}pyodide.mjs`).then(({ loadPyodide }) =>
      loadPyodide({ indexURL: baseUrl, env: { ...PYTHON_ENV } }),
    );
    // A failed load must be retryable by a fresh worker; this one is reset.
    pyodidePromise.catch(() => {});
  }
  return pyodidePromise;
}

// Checking / running a program is shared with the judge (see
// judge/runner/shared/pyodideProgram.js) so both treat it identically.

self.onmessage = async (e) => {
  const msg = e.data || {};
  try {
    const py = await getPyodide(msg.baseUrl);

    if (msg.op === 'prepare') {
      const { ok, error } = checkPythonSyntax(py, msg.source ?? '');
      self.postMessage({ op: 'prepare', id: msg.id, ok, error });
      return;
    }

    // op === 'run'
    const result = runPythonProgram(py, msg.source ?? '', msg.stdin, msg.files, msg.collect);
    const given = (msg.files ?? []).map((f) => ({ name: f.name, bytes: new TextEncoder().encode(f.content) }));
    self.postMessage({ op: 'run', id: msg.id, ...result, files: collectWrittenFiles(pythonFiles(py), given) });
  } catch (err) {
    self.postMessage({
      op: msg.op || 'run',
      id: msg.id,
      ok: false,
      stdout: '',
      stderr: String(err && err.message ? err.message : err),
      fatal: true,
    });
  }
};
