// Per-test-case limits for the languages that run in the browser for the
// preview AND on the judge for grading — identical on both sides so a program
// can't pass one and time out on the other.
export const RUN_TIME_LIMIT_MS = { C: 10_000, JS: 10_000, TS: 10_000, PYTHON: 15_000 };

// Linear-memory cap for compiled C (wasm32-wasi), passed to the linker.
export const C_MEMORY_LIMIT_BYTES = 256 * 1024 * 1024;

// Pyodide's memory cap (it could grow to gigabytes): past it a program gets a
// MemoryError (→ MLE). As with C and Java, low enough for the concurrent runs
// to fit the judge container (JUDGE_MEM_LIMIT, 0.4GB per run).
export const PYTHON_MEMORY_LIMIT_BYTES = 256 * 1024 * 1024;

// clang arguments (besides input/output) used for C in both places.
export const C_COMPILE_FLAGS = [`-Wl,--max-memory=${C_MEMORY_LIMIT_BYTES}`];

// Java is the only language whose limits a teacher sets per test case. The
// judge uses `default` for a missing or non-positive value and caps at `max`;
// the editor (TestCaseRow) keeps input within [min, max]. The DB column
// defaults (server/db/migrations) equal `default` (server/test/integration/schema.test.ts).
export const JAVA_TIME_LIMIT_MS = { default: 2_000, min: 100, max: 15_000 };
// 128MB keeps several concurrent Java runs (heap + JVM overhead) inside the
// judge container's memory (JUDGE_MEM_LIMIT, default 1g), so one student's
// run can't get another's killed by the container's OOM killer.
export const JAVA_MEMORY_LIMIT_MB = { default: 128, min: 16, max: 128 };

// What one judge request may carry, in UTF-8 bytes (Judge.java's
// MAX_CODE_BYTES / MAX_REQUEST_BYTES, checked by runtimeParity.test): past
// either the judge refuses the request however often it is retried, so the app
// server must not accept such code or test cases in the first place.
export const MAX_CODE_BYTES = 200_000;
export const MAX_JUDGE_REQUEST_BYTES = 2_000_000;
// All of a task's test inputs together, as sent (JSON): the request minus the
// code, which JSON escaping (newlines, quotes) can double.
export const MAX_TASK_INPUT_BYTES = MAX_JUDGE_REQUEST_BYTES - 2 * MAX_CODE_BYTES - 100_000;

// Pyodide release the browser loads from the CDN and the judge bundles.
export const PYODIDE_VERSION = '0.28.0';
