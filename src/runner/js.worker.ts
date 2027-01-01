// Executes ONE prepared JavaScript program against ONE stdin, in an isolated
// Web Worker. The caller (jsRunner.ts) spins up a fresh worker per test case
// and terminate()s it on timeout, so an infinite loop here can't freeze the
// page. The program itself runs through the harness shared with the judge
// (judge/runner/shared/jsHarness.js) — same stdin helpers and output
// formatting on both sides.
import { runJsProgram } from '../../judge/runner/shared/jsHarness.js';
import type { TaskFile } from '../../shared/taskFiles.js';
import { collectWrittenFiles } from './writtenFiles.ts';

interface RunMessage {
  code: string;
  stdin: string;
  language: 'JS' | 'TS';
  files?: readonly TaskFile[];
  collect?: readonly string[];
}

self.onmessage = (e: MessageEvent<RunMessage>) => {
  const { code, stdin, language, files, collect } = e.data;
  const { left, ...result } = runJsProgram(code, stdin, language, files, collect);
  const given = (files ?? []).map((f) => ({ name: f.name, bytes: new TextEncoder().encode(f.content) }));
  self.postMessage({ ...result, files: collectWrittenFiles(left, given) });
};
