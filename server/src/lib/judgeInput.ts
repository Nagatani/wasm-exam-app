import type { TestCase } from './dbTypes.ts';
import type { JudgeInput } from './judge.ts';
import type { JudgeTestSpec, runOnJudge } from './judgeClient.ts';
import { isOutputOverLimit } from '../../../judge/runner/shared/output.js';

/** What the judge gets of a task's test cases: never an expected output or file. */
export function judgeTests(testCases: readonly TestCase[]): JudgeTestSpec[] {
  return testCases.map((tc) => ({
    id: tc.id,
    stdin: tc.input,
    timeLimitMs: tc.timeLimitMs,
    memoryLimitMb: tc.memoryLimitMb,
    ...(tc.files.length > 0 && { files: tc.files }),
    ...(tc.expectedFiles.length > 0 && { collect: tc.expectedFiles.map((f) => f.name) }),
  }));
}

// Turn a judge-container run response into the { compileFailed, outcomes }
// shape judgeSubmission consumes.
export function judgeInputFromContainer(jr: Awaited<ReturnType<typeof runOnJudge>>): JudgeInput {
  if (!jr.compile.ok) {
    return { compileFailed: true, outcomes: [] };
  }
  return {
    compileFailed: false,
    outcomes: jr.results.map((r) => ({
      testCaseId: r.id,
      stage: r.timedOut
        ? ('tle' as const)
        : r.oom
          ? ('mle' as const)
          : (r.exitCode ?? 1) !== 0 || isOutputOverLimit(r.stdout)
            ? ('runtime_error' as const)
            : ('success' as const),
      stdout: r.stdout,
      timeMs: r.timeMs,
      ...(r.killed && { killed: true }),
      ...(r.files && { files: r.files }),
    })),
  };
}
