import { checkSolution } from '../api/tasks';
import { ApiError } from '../api/client';
import { isServerExec } from '../lib/language';
import { runClientSide } from '../runner/clientRunner';
import type { Language } from '../types/exam';

// AI作問サポート never trusts an LLM's expected output: every generated input
// is run through the reference solution (Java on the judge via check-solution,
// the others in this browser) and only the inputs it handled become test
// cases, with the solution's actual stdout as the expected output.

export interface VerifiedCase {
  input: string;
  expectedOutput: string;
}

export class SolutionCompileError extends Error {
  readonly stderr: string;
  constructor(stderr: string) {
    super(
      `解答例のコンパイル/検証に失敗しました。解答例を確認してから再度お試しください。（${stderr.slice(0, 200)}）`,
    );
    this.name = 'SolutionCompileError';
    this.stderr = stderr;
  }
}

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
  // Java runs on the server-side judge (check-solution with ad-hoc inputs,
  // 2026-09-26). Only when the judge is unavailable do its test cases arrive
  // with an empty expectedOutput the teacher must fill in themselves — never
  // a value invented by the LLM. `unverifiedReason` says why.
  unverifiedJava: boolean;
  unverifiedReason?: string;
  autoRepaired?: boolean;
}

export interface GeneratedEdgeCases {
  verified: VerifiedCase[];
  excludedCount: number;
  unverifiedJava: boolean;
  unverifiedReason?: string;
}

// Run `solutionCode` on `inputs`. A compile failure throws
// SolutionCompileError; an input the program fails on (RE / TLE / MLE) is
// excluded. When the judge is unavailable for Java, every input comes back
// with an empty expected output and `unverifiedJava`.
export async function verifyInputsWithSolution(
  target: { taskId: string; language: Language },
  solutionCode: string,
  inputs: string[],
): Promise<{
  verified: VerifiedCase[];
  excludedCount: number;
  unverifiedJava: boolean;
  unverifiedReason?: string;
}> {
  if (inputs.length === 0) {
    return { verified: [], excludedCount: 0, unverifiedJava: false };
  }
  let result;
  if (isServerExec(target.language)) {
    try {
      result = await checkSolution(target.taskId, solutionCode, inputs);
    } catch (err) {
      return {
        verified: inputs.map((input) => ({ input, expectedOutput: '' })),
        excludedCount: 0,
        unverifiedJava: true,
        unverifiedReason: err instanceof ApiError ? err.message : undefined,
      };
    }
  } else {
    const testCases = inputs.map((input, i) => ({ id: String(i), input }));
    result = await runClientSide(target.language, solutionCode, testCases, () => {});
  }
  if (result.compileFailed) {
    throw new SolutionCompileError(result.compileStderr);
  }
  const verified: VerifiedCase[] = [];
  for (const [i, input] of inputs.entries()) {
    const outcome = result.outcomes.find((o) => o.testCaseId === String(i));
    if (outcome?.stage === 'success') {
      verified.push({ input, expectedOutput: outcome.stdout });
    }
  }
  return {
    verified,
    excludedCount: inputs.length - verified.length,
    unverifiedJava: false,
  };
}
