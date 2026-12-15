import { checkSolution } from '../api/tasks';
import { runClientSide } from '../runner/clientRunner';
import type { Language } from '../types/exam';
import { verifyInputsWith, type InputVerification, type VerifiedCase } from './verifyInputs';

export { SolutionCompileError, type FailedInput, type InputVerification, type VerifiedCase } from './verifyInputs';

// AI作問サポート never trusts an LLM's expected output: every generated input
// is run through the reference solution (Java on the judge via check-solution,
// the others in this browser) and only the inputs it handled become test
// cases, with the solution's actual stdout as the expected output.

export interface GeneratedDraft {
  statementMarkdown: string;
  starterCode: string;
  solutionCode: string;
  verified: VerifiedCase[];
  // Inputs the solution couldn't be verified against (compile failure /
  // runtime error / timeout on that specific input) — never applied with a
  // guessed expected output, just reported so the teacher knows fewer test
  // cases were produced than requested.
  excludedCount: number;
  failures: InputVerification['failures'];
  // Java runs on the server-side judge (check-solution with ad-hoc inputs,
  // 2026-09-26). Only when the judge is unavailable do its test cases arrive
  // with an empty expectedOutput the teacher must fill in themselves — never
  // a value invented by the LLM. `unverifiedReason` says why.
  unverifiedJava: boolean;
  unverifiedReason?: string;
  // Set when the auto-repair's fix was kept: what it fixed (repairNote()).
  autoRepairNote?: string;
  // Drafts generated for this one (draftSelection.ts), when more than one.
  candidateCount?: number;
}

export interface GeneratedEdgeCases {
  verified: VerifiedCase[];
  excludedCount: number;
  failures: InputVerification['failures'];
  unverifiedJava: boolean;
  unverifiedReason?: string;
}

// Run `solutionCode` on `inputs` with the real runners (verifyInputs.ts).
export function verifyInputsWithSolution(
  target: { taskId: string; language: Language },
  solutionCode: string,
  inputs: string[],
): Promise<InputVerification> {
  return verifyInputsWith(
    {
      checkOnJudge: (taskId, code, ins) => checkSolution(taskId, code, ins),
      runInBrowser: async (language, code, testCases) => {
        const result = await runClientSide(language, code, testCases, () => {});
        return {
          ...result,
          outcomes: result.outcomes.map((o) => ({ ...o, stderr: result.runtimeStderr[o.testCaseId] })),
        };
      },
    },
    target,
    solutionCode,
    inputs,
  );
}
