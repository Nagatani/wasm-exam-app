// `py` is a loaded Pyodide instance (typed loosely: the browser loads it via
// importScripts, the judge via the npm package).
/** The interpreter's environment, the same on both sides. */
export declare const PYTHON_ENV: Readonly<Record<string, string>>;
/** Caps the memory of the Pyodide loaded next in this worker. */
export declare function limitPythonMemory(): void;
export declare function checkPythonSyntax(py: unknown, source: string): { ok: boolean; error: string };
export declare function runPythonProgram(
  py: unknown,
  source: string,
  stdin: string,
  files?: readonly { name: string; content: string }[],
  collect?: readonly string[],
): { ok: boolean; stdout: string; stderr: string; oom: boolean; produced: { name: string; content: string | null }[] };
/** The files the last program left (there until the next run). */
export declare function pythonFiles(py: unknown): {
  file_names(): string[];
  read_file(name: string, max?: number): Uint8Array | undefined;
};
