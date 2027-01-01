import { createJsFiles } from './jsFiles.js';
import { producedFile } from './output.js';

// Well over OUTPUT_LIMIT_BYTES, so what is kept is still cut and marked there.
const OUTPUT_KEEP_CHARS = 1_000_000;

// Runs ONE prepared JavaScript program against ONE stdin and returns
// { ok, stdout, stderr, produced, left }. The caller provides isolation and the time limit
// (browser: a throwaway Web Worker; judge: a Node worker thread).
//
// Student stdout is collected via console.* / print() / write(), and a
// readline()/read() pair exposes stdin. Node-only globals are shadowed with
// undefined so a program behaves the same in the judge as in the browser
// (where they never existed). The one exception is `fs`, our own in-memory one
// (jsFiles.js): a global rather than a parameter, so that a program with a
// variable of that name still runs. `files` are there when the program starts,
// those named in `collect` are read back as `produced`.
export function runJsProgram(code, stdin, language = 'JS', files = [], collect = []) {
  const raw = typeof stdin === 'string' ? stdin : '';
  const lines = raw.length ? raw.split('\n') : [];
  // "a\nb\n" -> ["a","b"] rather than ["a","b",""].
  if (raw.endsWith('\n')) lines.pop();
  let cursor = 0;
  const readline = () => (cursor < lines.length ? lines[cursor++] : '');
  const read = () => lines.slice(cursor).join('\n');

  let out = '';
  const stringify = (v) => {
    try {
      return typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
    } catch {
      return String(v);
    }
  };
  // Past the cap the rest is dropped, not collected: a loop that never stops
  // printing ends at the time limit (TLE) instead of filling the memory, and
  // a program that does end is over the output limit anyway (output.js).
  const add = (s) => {
    if (out.length < OUTPUT_KEEP_CHARS) out += s;
  };
  const write = (s) => {
    add(String(s));
  };
  const print = (...args) => {
    add(args.map((a) => (typeof a === 'string' ? a : stringify(a))).join(' ') + '\n');
  };
  const consoleShim = { log: print, error: print, warn: print, info: print, debug: print };

  const left = createJsFiles(files);
  const result = (ok, stderr) => ({
    ok, stdout: out, stderr, produced: collect.map((name) => producedFile(name, left.read_file(name))), left,
  });
  globalThis.fs = left.fs;

  try {
    // Student code runs as a function body: top-level `return` is allowed,
    // top-level `await` is not (documented in the student UI).
    const fn = new Function(
      'readline',
      'readLine',
      'read',
      'print',
      'write',
      'console',
      'process',
      'require',
      'module',
      'exports',
      'Buffer',
      `"use strict";\n${code}`,
    );
    fn(readline, readline, read, print, write, consoleShim, undefined, undefined, undefined, undefined, undefined);
    return result(true, '');
  } catch (err) {
    return result(false, formatRuntimeError(err, language));
  } finally {
    delete globalThis.fs;
  }
}

// Lines `new Function` puts before the student's first line: its own
// `function anonymous(…\n) {\n` and the "use strict" line above.
const WRAPPER_LINES = 3;
const MAX_FRAMES = 8;

// The error as a student can use it: `TypeError: …` and the frames in their
// own program, as `main.js:LINE:COL` of their code — the raw V8 stack points
// into the harness and the worker, with line numbers shifted by the wrapper.
// TS keeps only the line: sucrase strips types without keeping columns.
// Repeats (a runaway recursion) collapse into one frame and a count.
function formatRuntimeError(err, language) {
  if (!(err instanceof Error)) return `Uncaught ${String(err)}`;
  const head = `${err.name}: ${err.message}`;
  const file = language === 'TS' ? 'main.ts' : 'main.js';
  const frames = [];
  for (const line of String(err.stack ?? '').split('\n')) {
    // `    at f (eval at runJsProgram (…), <anonymous>:6:7)`; top-level code
    // is the function itself, named `eval`.
    const m = line.match(/^\s*at (?:(.+?) \()?eval at .*<anonymous>:(\d+):(\d+)\)?$/);
    if (!m) continue;
    const lineNo = Number(m[2]) - WRAPPER_LINES;
    if (lineNo < 1) continue;
    const where = language === 'TS' ? `${file}:${lineNo}` : `${file}:${lineNo}:${m[3]}`;
    const name = m[1] && m[1] !== 'eval' ? m[1] : null;
    frames.push(name ? `    at ${name} (${where})` : `    at ${where}`);
  }
  const lines = [head];
  for (let i = 0; i < frames.length && lines.length <= MAX_FRAMES; ) {
    let j = i + 1;
    while (j < frames.length && frames[j] === frames[i]) j++;
    lines.push(frames[i]);
    if (j - i > 1) lines.push(`    （同じ呼び出しが さらに ${j - i - 1} 回続きます）`);
    i = j;
  }
  return lines.join('\n');
}
