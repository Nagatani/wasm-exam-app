export declare function runJsProgram(
  code: string,
  stdin: string,
  // Only names the file in a runtime error's frames (main.js / main.ts).
  language?: 'JS' | 'TS',
): { ok: boolean; stdout: string; stderr: string };
