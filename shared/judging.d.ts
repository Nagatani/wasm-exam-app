// Types for judging.js, plus the judging wire types the server sends and the
// frontend reads. The unions equal the database enums (server/test/integration/schema.test.ts).

export type Language = 'C' | 'JAVA' | 'JS' | 'TS' | 'PYTHON';

export type ComparisonMode =
  | 'EXACT'
  | 'TRIM_TRAILING_WS'
  | 'IGNORE_BLANK_LINES'
  | 'FLOAT'
  | 'IGNORE_CASE';

export interface Comparison {
  mode: ComparisonMode;
  // Used by FLOAT only: absolute or relative difference allowed.
  floatTolerance: number;
}

export declare function compareOutput(expected: string, actual: string, cmp: Comparison): boolean;

// Per-test verdict. RE exists only per test; it rolls into an overall WA.
export type PerTestCaseStatus = 'AC' | 'WA' | 'RE' | 'TLE' | 'MLE';

// Overall verdict = the database's SubmissionStatus enum.
export type OverallStatus = 'AC' | 'WA' | 'CE' | 'TLE' | 'MLE';

// One test case's result: in a run-preview response, and persisted in
// submissions.results / practice_submissions.results.
export interface PerTestCaseResult {
  testCaseId: string;
  isSample: boolean;
  status: PerTestCaseStatus;
  actualOutput: string;
  // Measured wall-clock run time (ms) — informational, never part of the
  // verdict. Absent on submissions judged before 2026-09-26.
  timeMs?: number;
  // A coarse, non-revealing category for *why* a WA happened (e.g. "would
  // match under looser whitespace rules") — never the expected output, so it
  // is safe to show even for a hidden test case. Only on a WA from an actual
  // output mismatch (server/src/lib/judge.ts computeWaHint).
  hint?: string;
}
