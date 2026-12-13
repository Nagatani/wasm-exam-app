import {
  compareOutput,
  type Comparison,
  type ComparisonMode,
  type OverallStatus,
  type PerTestCaseResult,
  type PerTestCaseStatus,
} from '../../../shared/judging.js';
import { isOutputOverLimit } from '../../../judge/runner/shared/output.js';

// compareOutput and the judging wire types are shared with the frontend
// (shared/judging.js); re-exported so server code imports them from here.
export { compareOutput };
export type { Comparison, ComparisonMode, OverallStatus, PerTestCaseResult, PerTestCaseStatus };

export interface ClientTestCaseOutcome {
  testCaseId: string;
  // 'success'      — program exited cleanly; stdout is compared to expected
  // 'runtime_error'— non-zero exit / exception / crash
  // 'tle'          — hit the wall-clock time limit
  // 'mle'          — hit the memory limit (server-exec only for now)
  stage: 'success' | 'runtime_error' | 'tle' | 'mle';
  stdout: string;
  // Wall-clock run time of this test case (ms). Informational only — never
  // affects the verdict (limits are enforced by the runners themselves). For
  // client-exec languages it's self-reported by the browser, same trust level
  // as stdout.
  timeMs?: number;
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

interface JudgeableTestCase {
  id: string;
  expectedOutput: string;
  isSample: boolean;
}

const DEFAULT_COMPARISON: Comparison = { mode: 'EXACT', floatTolerance: 1e-6 };

// Non-revealing WA diagnosis: try each looser comparison mode (skipping
// whichever one `judgeSubmission` was already using — that one just failed)
// and report only the *category* of the closest one that would have passed,
// never the expected content. Checked in order of specificity — whitespace
// and case differences are checked before falling back to a generic
// "line count differs" structural signal, since e.g. IGNORE_BLANK_LINES can
// itself change the effective line count, so a raw line-count check alone
// would misdiagnose a blank-line difference as something else.
function computeWaHint(expected: string, actual: string, cmp: Comparison): string | undefined {
  const tryMode = (mode: ComparisonMode) =>
    mode !== cmp.mode && compareOutput(expected, actual, { mode, floatTolerance: cmp.floatTolerance });

  if (tryMode('TRIM_TRAILING_WS')) return '行末の空白や改行の違いの可能性があります。';
  if (tryMode('IGNORE_BLANK_LINES')) return '空行の有無や位置の違いの可能性があります。';
  if (tryMode('IGNORE_CASE')) return '大文字・小文字の違いの可能性があります。';
  if (expected.split('\n').length !== actual.split('\n').length) {
    return '出力の行数が期待と異なります。';
  }
  return undefined;
}

const STAGE_TO_STATUS: Record<'runtime_error' | 'tle' | 'mle', PerTestCaseStatus> = {
  runtime_error: 'RE',
  tle: 'TLE',
  mle: 'MLE',
};

// Overall status when the submission isn't a clean AC. `RE` isn't a
// `SubmissionStatus` value, so it rolls into `WA`; `TLE`/`MLE` are only
// reported when *every* failing test case agrees, otherwise the mix is `WA`.
function computeOverall(results: PerTestCaseResult[]): OverallStatus {
  // No test cases proves nothing: not AC (it would score full points).
  if (results.length === 0) return 'WA';
  if (results.every((r) => r.status === 'AC')) return 'AC';
  const failing = results.filter((r) => r.status !== 'AC');
  if (failing.length > 0 && failing.every((r) => r.status === 'TLE')) return 'TLE';
  if (failing.length > 0 && failing.every((r) => r.status === 'MLE')) return 'MLE';
  return 'WA';
}

// The client reports what its compiled program printed for each test case's
// input, but never the verdict itself — this function is the only place an
// AC/WA/CE/TLE/MLE determination is made, specifically so a student can't
// tamper with the client to submit a fabricated "AC" without the code
// actually producing the right output.
export function judgeSubmission(
  testCases: JudgeableTestCase[],
  points: number,
  input: JudgeInput,
  comparison: Comparison = DEFAULT_COMPARISON,
  allowPartialCredit = false,
): JudgeVerdict {
  if (input.compileFailed) {
    return { overallStatus: 'CE', results: [], score: 0 };
  }

  const results: PerTestCaseResult[] = testCases.map((tc) => {
    const outcome = input.outcomes.find((o) => o.testCaseId === tc.id);
    if (!outcome) {
      return { testCaseId: tc.id, isSample: tc.isSample, status: 'WA', actualOutput: '' };
    }
    const timing = outcome.timeMs === undefined ? {} : { timeMs: outcome.timeMs };
    // Output past the shared limit is never compared (the runners already
    // report it as a runtime error; this also covers a client that doesn't).
    if (outcome.stage === 'success' && isOutputOverLimit(outcome.stdout)) {
      return { testCaseId: tc.id, isSample: tc.isSample, status: 'RE', actualOutput: '', ...timing };
    }
    if (outcome.stage !== 'success') {
      return {
        testCaseId: tc.id,
        isSample: tc.isSample,
        status: STAGE_TO_STATUS[outcome.stage],
        actualOutput: outcome.stdout,
        ...timing,
      };
    }
    const matched = compareOutput(tc.expectedOutput, outcome.stdout, comparison);
    const status: PerTestCaseStatus = matched ? 'AC' : 'WA';
    const hint = matched
      ? undefined
      : computeWaHint(tc.expectedOutput, outcome.stdout, comparison);
    return { testCaseId: tc.id, isSample: tc.isSample, status, actualOutput: outcome.stdout, hint, ...timing };
  });

  const overallStatus = computeOverall(results);
  const score = computeScore(results, points, overallStatus, allowPartialCredit);

  return { overallStatus, results, score };
}

// All-or-nothing on a clean AC by default (the historical rule); with
// `allowPartialCredit` the score is proportional to the fraction of test
// cases (sample + hidden alike) that individually passed, rounded to the
// nearest whole point — e.g. 3/4 passing on a 10-point task scores 8, not 0.
// A compile failure never earns partial credit (nothing ran at all — handled
// by judgeSubmission's early return before this is called).
function computeScore(
  results: PerTestCaseResult[],
  points: number,
  overallStatus: OverallStatus,
  allowPartialCredit: boolean,
): number {
  if (!allowPartialCredit) {
    return overallStatus === 'AC' ? points : 0;
  }
  if (results.length === 0) return 0;
  const passed = results.filter((r) => r.status === 'AC').length;
  return Math.round((points * passed) / results.length);
}
