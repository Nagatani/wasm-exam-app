import type { ProducedFile } from '../../shared/taskFiles.js';
import type { ComparisonMode } from '../../shared/judging.js';
import { compareOutput } from '../../shared/judging.js';

// A Java task is graded on the judge's JDK, but the student's 実行 runs on
// Demitasse in the browser. These compare the two for the teacher's reference
// solution, so a task whose solution doesn't run there is noticed before the
// class (useSolutionCheck, useBatchVerify). The judge's result stays the one
// that counts.

interface RunOutcome {
  testCaseId: string;
  stage: 'success' | 'runtime_error' | 'tle' | 'mle';
  stdout: string;
  files?: ProducedFile[];
}

const STAGE_LABEL = {
  runtime_error: '実行時エラー',
  tle: '時間超過',
  mle: 'メモリ超過',
} as const;

/**
 * What differs for one test case, in words, or null when a student's 実行
 * would show the same as grading.
 */
export function previewDifference(
  judge: RunOutcome,
  browser: RunOutcome | undefined,
  comparison: { mode: ComparisonMode; floatTolerance: number },
): string | null {
  if (!browser) return '結果を得られませんでした';
  if (browser.stage !== 'success') return browser.stage === judge.stage ? null : STAGE_LABEL[browser.stage];
  if (judge.stage !== 'success') return `最後まで動く（採点環境では${STAGE_LABEL[judge.stage]}）`;
  if (!compareOutput(judge.stdout, browser.stdout, comparison)) return '出力が違う';
  const other = (judge.files ?? []).find(({ name, content }) => {
    const shown = browser.files?.find((f) => f.name === name)?.content ?? null;
    return content === null || shown === null ? content !== shown : !compareOutput(content, shown, comparison);
  });
  return other ? `ファイル「${other.name}」が違う` : null;
}
