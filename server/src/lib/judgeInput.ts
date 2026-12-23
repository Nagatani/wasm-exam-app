import type { JudgeInput } from './judge.ts';
import type { runOnJudge } from './judgeClient.ts';
import { isOutputOverLimit } from '../../../judge/runner/shared/output.js';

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
    })),
  };
}
