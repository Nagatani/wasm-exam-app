import { checkSolution } from '../api/tasks';
import { isServerExec } from '../lib/language';
import { findWeakTests, type WeakTestFinding, type WeakTestsTask } from '../lib/weakTests';
import { runnableTestCase } from '../lib/runnableTestCase';
import { runClientSide } from '../runner/clientRunner';
import type { Language } from '../types/exam';

/** findWeakTests with the real runners: Java on the judge, the others in this browser. */
export function runWeakTests(taskId: string, language: Language, task: WeakTestsTask): Promise<WeakTestFinding[]> {
  return findWeakTests(task, (code) =>
    isServerExec(language)
      ? checkSolution(taskId, code)
      : runClientSide(
          language,
          code,
          task.testCases.map(runnableTestCase),
          () => {},
        ),
  );
}
