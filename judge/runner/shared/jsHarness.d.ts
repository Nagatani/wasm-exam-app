import type { JsFiles } from './jsFiles.js';

export declare function runJsProgram(
  code: string,
  stdin: string,
  // Only names the file in a runtime error's frames (main.js / main.ts).
  language?: 'JS' | 'TS',
  // The input files, and the names of the files to read back (`produced`).
  files?: readonly { name: string; content: string }[],
  collect?: readonly string[],
): {
  ok: boolean;
  stdout: string;
  stderr: string;
  produced: { name: string; content: string | null }[];
  // What the program left (not to be posted to another thread).
  left: JsFiles;
};
