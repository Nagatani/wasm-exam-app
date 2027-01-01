// Types for judging.js (compareOutput, judgeSubmission), plus the judging wire types the server sends and the
// frontend reads. The unions equal the database enums (server/test/integration/schema.test.ts).

import type { ProducedFile, TaskFile } from './taskFiles.js';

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

// An expected file as the program left it (null = it didn't write it).
export interface FileResult extends ProducedFile {
  ok: boolean;
}

export declare function compareFiles(
  expectedFiles: readonly TaskFile[],
  produced: readonly ProducedFile[] | undefined,
  comparison: Comparison,
): FileResult[];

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
  // output mismatch (computeWaHint in judging.js).
  hint?: string;
  // An RE that may be the judge's fault, not the program's: it was killed from
  // outside (out of memory), also when run again. Shown to teachers.
  killed?: boolean;
  // The expected files as the program left them; only for a test case that
  // has any, when the program finished.
  files?: FileResult[];
}

// What a runner reports for one test case (browser or judge) — never a verdict.
export interface ClientTestCaseOutcome {
  testCaseId: string;
  // 'success'      — program exited cleanly; stdout is compared to expected
  // 'runtime_error'— non-zero exit / exception / crash
  // 'tle'          — hit the wall-clock time limit
  // 'mle'          — hit the memory limit
  stage: 'success' | 'runtime_error' | 'tle' | 'mle';
  stdout: string;
  // Judge only: see PerTestCaseResult.killed.
  killed?: boolean;
  // Wall-clock run time of this test case (ms). Informational only — never
  // affects the verdict (limits are enforced by the runners themselves). For
  // client-exec languages it's self-reported by the browser, same trust level
  // as stdout.
  timeMs?: number;
  // The files the test case expects, as the program left them.
  files?: ProducedFile[];
}

export interface JudgeInput {
  compileFailed: boolean;
  outcomes: ClientTestCaseOutcome[];
}

export interface JudgeVerdict {
  overallStatus: OverallStatus;
  results: PerTestCaseResult[];
  score: number;
}

export interface JudgeableTestCase {
  id: string;
  expectedOutput: string;
  isSample: boolean;
  expectedFiles?: readonly TaskFile[];
}

export declare function judgeSubmission(
  testCases: JudgeableTestCase[],
  points: number,
  input: JudgeInput,
  comparison?: Comparison,
  allowPartialCredit?: boolean,
): JudgeVerdict;
