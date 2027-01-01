import { createHash } from 'node:crypto';
import { sql } from './db.ts';
import type { Solution } from './dbTypes.ts';
import { taskWithChildren, type TaskWithTestCases } from './taskQueries.ts';
import { sameFiles, type TaskFile } from '../../../shared/taskFiles.js';
import { notFound } from './http.ts';

// 解答例の検証 runs in the teacher's browser (Java: check-solution, whose
// outputs the browser compares), which then reports what passed. The report is
// only advice for the publish check, so it is trusted as sent; the key makes
// sure it is about what is stored now.

/** A hash of everything a verification's result depends on. */
function solutionCheckKey(task: TaskWithTestCases, code: string): string {
  // By id: moving a test case changes nothing.
  const cases = [...task.testCases].sort((a, b) => (a.id < b.id ? -1 : 1));
  const content = [
    code,
    task.language,
    task.comparisonMode,
    task.floatTolerance,
    cases.map((tc) => [
      tc.id,
      tc.input,
      tc.expectedOutput,
      tc.timeLimitMs,
      tc.memoryLimitMb,
      // Only where there are any: results stored before files existed stay valid.
      ...(tc.files.length + tc.expectedFiles.length > 0 ? [tc.files, tc.expectedFiles] : []),
    ]),
  ];
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

export interface SolutionCheckReport {
  code: string;
  comparisonMode: string;
  floatTolerance: number;
  // With the texts it ran against: they may have been edited since.
  cases: {
    id: string;
    input: string;
    expectedOutput: string;
    files: TaskFile[];
    expectedFiles: TaskFile[];
    passed: boolean;
  }[];
}

/**
 * Stores a verification's result. false when it isn't about the saved
 * solution, comparison settings and test cases (an unsaved edit was tried, or
 * something changed meanwhile).
 */
export async function recordSolutionCheck(taskId: string, report: SolutionCheckReport): Promise<boolean> {
  const task = await taskWithChildren(sql, taskId);
  if (!task) throw notFound('問題が見つかりません。');
  const solution = task.solutions.find((s) => s.language === task.language);
  const reported = new Map(report.cases.map((c) => [c.id, c]));
  if (
    solution?.code !== report.code ||
    task.comparisonMode !== report.comparisonMode ||
    task.floatTolerance !== report.floatTolerance ||
    task.testCases.length === 0 ||
    reported.size !== task.testCases.length ||
    !task.testCases.every((tc) => {
      const c = reported.get(tc.id);
      return (
        c?.input === tc.input &&
        c.expectedOutput === tc.expectedOutput &&
        sameFiles(c.files, tc.files) &&
        sameFiles(c.expectedFiles, tc.expectedFiles)
      );
    })
  ) {
    return false;
  }
  await sql`
    UPDATE solutions
    SET "checkedKey" = ${solutionCheckKey(task, report.code)},
        "checkedPassed" = ${task.testCases.filter((tc) => reported.get(tc.id)!.passed).length},
        "checkedTotal" = ${task.testCases.length}
    WHERE id = ${solution.id}`;
  return true;
}

/** The stored result, or null when it is missing or out of date. */
export function currentSolutionCheck(
  task: TaskWithTestCases,
  solution: Solution,
): { passed: number; total: number } | null {
  if (solution.checkedKey === null || solution.checkedKey !== solutionCheckKey(task, solution.code)) return null;
  return { passed: solution.checkedPassed ?? 0, total: solution.checkedTotal ?? 0 };
}
