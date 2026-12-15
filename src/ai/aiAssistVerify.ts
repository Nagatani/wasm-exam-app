import { checkSolution } from '../api/tasks';
import { runClientSide } from '../runner/clientRunner';
import type { Language } from '../types/exam';
import { verifyInputsWith, type InputVerification, type VerifiedCase } from './verifyInputs';

export { SolutionCompileError, type FailedInput, type InputVerification, type VerifiedCase } from './verifyInputs';

// AI作問サポート never trusts an LLM's expected output: every generated input
// is run through the reference solution (Java on the judge via check-solution,
// the others in this browser) and only the inputs it handled become test
// cases, with the solution's actual stdout as the expected output.

// A generated draft after the pipeline (draftPipeline.ts).
export type { VerifiedDraft as GeneratedDraft } from './draftPipeline';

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
