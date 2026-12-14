import type { Language } from '@prisma/client';
import { judgeSubmission, type OverallStatus } from './judge.ts';
import { checkJudgeHealth, isJudgeConfigured, runOnJudge } from './judgeClient.ts';
import { withJudgeSlot } from './executionQueue.ts';
import { judgeInputFromContainer } from './attempts.ts';
import { SELF_TEST_PROBLEM } from './sampleExams.ts';
import { checkDb } from './health.ts';

// 採点環境の自己診断 (POST /api/admin/self-test, `npm run smoke`): before a
// class, prove the whole grading path works end to end — DB reachable, judge
// reachable, and a known-good program in each of the five languages compiled,
// run and judged AC by the same judgeSubmission() every real submission uses.
// Small on purpose: one tiny problem, run through the interactive judge slot
// like a student's 実行, so it never starves real grading for long.

export const SELF_TEST_LANGUAGES: readonly Language[] = ['C', 'JAVA', 'JS', 'TS', 'PYTHON'];

export interface LanguageSelfTest {
  language: Language;
  ok: boolean;
  status: OverallStatus | 'ERROR';
  ms: number;
  error?: string;
}

export interface SelfTestReport {
  ok: boolean;
  db: 'ok' | 'error';
  judge: 'ok' | 'error' | 'disabled';
  languages: LanguageSelfTest[];
}

function testCases() {
  return SELF_TEST_PROBLEM.inputs.map(([raw], i) => {
    const input = raw === '' ? '' : `${raw}\n`;
    return { id: `self-test-${i}`, input, expectedOutput: SELF_TEST_PROBLEM.solve(input), isSample: true };
  });
}

async function runLanguage(language: Language, userId: string): Promise<LanguageSelfTest> {
  const cases = testCases();
  const started = Date.now();
  try {
    const jr = await withJudgeSlot(userId, () =>
      runOnJudge({
        language,
        code: SELF_TEST_PROBLEM.solution[language],
        tests: cases.map((c) => ({ id: c.id, stdin: c.input, timeLimitMs: 5_000, memoryLimitMb: 256 })),
      }),
    );
    const verdict = judgeSubmission(cases, 1, judgeInputFromContainer(jr));
    return {
      language,
      ok: verdict.overallStatus === 'AC',
      status: verdict.overallStatus,
      ms: Date.now() - started,
      ...(jr.compile.ok ? {} : { error: jr.compile.stderr.slice(0, 500) }),
    };
  } catch (err) {
    return {
      language,
      ok: false,
      status: 'ERROR',
      ms: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runSelfTest(
  userId: string,
  languages: readonly Language[] = SELF_TEST_LANGUAGES,
): Promise<SelfTestReport> {
  const [db, judge] = await Promise.all([checkDb(), checkJudgeHealth()]);
  const results: LanguageSelfTest[] = [];
  if (isJudgeConfigured() && judge === 'ok') {
    // One language at a time: the per-user judge slot allows one job anyway.
    for (const language of languages) results.push(await runLanguage(language, userId));
  }
  return {
    ok: db === 'ok' && judge === 'ok' && results.length > 0 && results.every((r) => r.ok),
    db,
    judge,
    languages: results,
  };
}
