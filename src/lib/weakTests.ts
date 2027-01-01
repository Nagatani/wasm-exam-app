import type { runnableTestCase } from './runnableTestCase.ts';
import { judgeSubmission, type ClientTestCaseOutcome, type JudgeableTestCase } from '../../shared/judging.js';
import type { ComparisonMode } from './compareOutput.ts';

// Whether the test cases catch what they should: the untouched starter and the
// teacher's 誤答例 are run like a submission after the solution's 検証. The
// runner is passed in, so this loads under Node for unit tests.

export interface WeakTestsTask {
  points: number;
  allowPartialCredit: boolean;
  comparisonMode: ComparisonMode;
  floatTolerance: number;
  starterCode: string | null;
  testCases: (Parameters<typeof runnableTestCase>[0] & JudgeableTestCase)[];
  wrongAnswers: { note: string; code: string }[];
}

export type RunCode = (code: string) => Promise<{ compileFailed: boolean; outcomes: ClientTestCaseOutcome[] }>;

export interface WeakTestFinding {
  // false: a wrong program gets points.
  ok: boolean;
  message: string;
}

export async function findWeakTests(task: WeakTestsTask, run: RunCode): Promise<WeakTestFinding[]> {
  const total = task.testCases.length;
  if (total === 0) return [];
  const judge = async (code: string) => {
    const { compileFailed, outcomes } = await run(code);
    const { results, score } = judgeSubmission(
      task.testCases,
      task.points,
      { compileFailed, outcomes },
      { mode: task.comparisonMode, floatTolerance: task.floatTolerance },
      task.allowPartialCredit,
    );
    return { compileFailed, score, passed: compileFailed ? 0 : results.filter((r) => r.status === 'AC').length };
  };

  const findings: WeakTestFinding[] = [];
  if (task.starterCode?.trim()) {
    const { passed, score } = await judge(task.starterCode);
    if (passed > 0) {
      findings.push({
        ok: false,
        message: `初期コードのままで、テストケース ${total} 件のうち ${passed} 件が正解になります${score > 0 ? `（${score} / ${task.points} 点）` : ''}。`,
      });
    }
  }
  for (const [i, wrong] of task.wrongAnswers.entries()) {
    const name = `誤答例 ${i + 1}${wrong.note ? `「${wrong.note}」` : ''}`;
    const { compileFailed, passed } = await judge(wrong.code);
    if (compileFailed) findings.push({ ok: false, message: `${name}はコンパイルできないため、確かめられません。` });
    else if (passed === total) findings.push({ ok: false, message: `${name}が、すべてのテストケースで正解になります。間違いを見つけるテストケースを追加してください。` });
    else findings.push({ ok: true, message: `${name}は、${total - passed} 件のテストケースで不正解になります。` });
  }
  return findings;
}
