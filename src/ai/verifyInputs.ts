// The core of AI作問サポート's verification (aiAssistVerify.ts): run the
// reference solution on generated inputs and keep only what it handled. The
// runners are passed in, so this file loads under Node for unit tests
// without the browser runtimes.
import { ApiError } from '../api/client.ts';
import { isServerExec } from '../lib/language.ts';
import type { Language } from '../types/exam';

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

export interface SolutionRunResult {
  compileFailed: boolean;
  compileStderr: string;
  outcomes: Array<{ testCaseId: string; stage: string; stdout: string }>;
}

export interface SolutionRunners {
  // Java: check-solution on the judge with ad-hoc inputs (testCaseId = index).
  checkOnJudge(taskId: string, code: string, inputs: string[]): Promise<SolutionRunResult>;
  // Everything else: this browser's runner.
  runInBrowser(
    language: Language,
    code: string,
    testCases: Array<{ id: string; input: string }>,
  ): Promise<SolutionRunResult>;
}

export interface InputVerification {
  verified: VerifiedCase[];
  excludedCount: number;
  unverifiedJava: boolean;
  unverifiedReason?: string;
}

// Run `solutionCode` on `inputs`. A compile failure throws
// SolutionCompileError; an input the program fails on (RE / TLE / MLE) is
// excluded. When the judge is unavailable for Java, every input comes back
// with an empty expected output and `unverifiedJava`.
export async function verifyInputsWith(
  runners: SolutionRunners,
  target: { taskId: string; language: Language },
  solutionCode: string,
  inputs: string[],
): Promise<InputVerification> {
  if (inputs.length === 0) {
    return { verified: [], excludedCount: 0, unverifiedJava: false };
  }
  let result: SolutionRunResult;
  if (isServerExec(target.language)) {
    try {
      result = await runners.checkOnJudge(target.taskId, solutionCode, inputs);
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
    result = await runners.runInBrowser(target.language, solutionCode, testCases);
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
