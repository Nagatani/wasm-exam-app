import { compareOutput } from '../../../shared/judging.js';
import { withFiles } from '../../../shared/taskFiles.js';
import type { TaskWithTestCases } from './taskQueries.ts';

// Publish-check warnings about settings that grade a right answer wrong, or a
// wrong one right. The reference solution passes either way, so its 検証
// can't find them.

const DECIMAL = /(?<![\w.])-?\d+\.\d+(?![\w.])/;
// The statement says how to print it: an exact comparison is meant.
const DIGITS_GIVEN = /小数|桁|四捨五入|切り捨て|切り上げ|decimal/i;

export function weakGrading(
  task: Pick<TaskWithTestCases, 'statementMarkdown' | 'comparisonMode' | 'floatTolerance' | 'allowPartialCredit' | 'points' | 'testCases'>,
): string[] {
  const { testCases, comparisonMode, floatTolerance } = task;
  const outputs = [...new Set(testCases.map((tc) => withFiles(tc.expectedOutput, tc.expectedFiles)))];
  const found: string[] = [];

  if (comparisonMode !== 'FLOAT' && outputs.some((o) => DECIMAL.test(o)) && !DIGITS_GIVEN.test(task.statementMarkdown)) {
    found.push(
      '期待される出力に小数がありますが、比較方法が「数値許容誤差」ではありません。桁数や丸め方の違いで、正しい解答が不正解になることがあります（問題文で桁数を指定するか、比較方法を変えてください）。',
    );
  }
  if (comparisonMode === 'FLOAT') {
    const same = (tolerance: number) => (a: string, b: string) => compareOutput(a, b, { mode: 'FLOAT', floatTolerance: tolerance });
    const [allowed, exact] = [same(floatTolerance), same(1e-12)];
    const few = outputs.slice(0, 50);
    if (few.some((a, i) => few.slice(i + 1).some((b) => allowed(a, b) && !exact(a, b)))) {
      found.push(`許容誤差（${floatTolerance}）が大きく、違うテストケースの期待される出力どうしが同じと判定されます。`);
    }
  }
  if (testCases.length > 1 && outputs.length === 1) {
    found.push('期待される出力がすべて同じです（決まった文字を出力するだけで正解できます）。');
  }
  const samples = testCases.filter((tc) => tc.isSample).length;
  if (task.allowPartialCredit && samples < testCases.length && samples * 2 >= testCases.length) {
    const points = Math.round((task.points * samples) / testCases.length);
    found.push(`サンプルだけ通しても、部分点で ${points} / ${task.points} 点になります。非公開のテストケースを増やすことをおすすめします。`);
  }
  return found;
}
