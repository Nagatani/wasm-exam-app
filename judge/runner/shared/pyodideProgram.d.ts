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
): { ok: boolean; stdout: string; stderr: string; oom: boolean };
