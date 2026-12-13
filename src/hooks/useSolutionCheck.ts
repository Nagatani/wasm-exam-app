import { useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { checkSolution, updateTestCase } from '../api/tasks';
import { ApiError } from '../api/client';
import type { TaskDetail, TestCase } from '../types/exam';
import { compareOutput } from '../lib/compareOutput';
import { isServerExec } from '../lib/language';
import { runClientSide } from '../runner/clientRunner';
import type { TestCaseRowHandle } from '../components/TestCaseRow';
import type {
  SolutionCheckRow,
  SolutionCheckStatus,
} from '../components/taskEditor/SolutionCheckPanel';

// TaskEditorPage's 解答例でテストケースを検証: run the reference solution against
// every test case (Java on the judge, the others in this browser), diff with
// the expected outputs, and adopt actual outputs as expected ones.
export function useSolutionCheck(
  task: TaskDetail | null,
  setTask: Dispatch<SetStateAction<TaskDetail | null>>,
  dirtyTestCaseIds: Set<string>,
  testCaseRefs: MutableRefObject<Map<string, TestCaseRowHandle>>,
) {
  const [checking, setChecking] = useState(false);
  const [checkRows, setCheckRows] = useState<SolutionCheckRow[] | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [applyingBulk, setApplyingBulk] = useState(false);

  // Run `code` (the current reference-solution editor content) against every
  // test case and diff its stdout against the stored expected output. Java
  // goes through the server judge; the other languages run in this browser via
  // the same runner the student flow uses.
  async function runSolutionCheck(code: string) {
    if (!task) return;
    setChecking(true);
    setCheckError(null);
    setCheckRows(null);
    try {
      // Auto-save any dirty test cases before verifying so stale DB test cases
      // are never silently checked (Java reads from DB; client-side uses the
      // freshly saved rows below).
      let testCasesToRun = task.testCases;
      if (dirtyTestCaseIds.size > 0) {
        const dirtyEntries = task.testCases
          .map((tc, i) => ({
            tc,
            label: `テストケース ${i + 1}`,
            handle: testCaseRefs.current.get(tc.id),
          }))
          .filter((entry) => dirtyTestCaseIds.has(entry.tc.id) && entry.handle);
        const results = await Promise.allSettled(dirtyEntries.map((e) => e.handle!.save()));
        const failedLabels: string[] = [];
        const updatedById = new Map<string, TestCase>();
        results.forEach((res, idx) => {
          if (res.status === 'rejected') {
            failedLabels.push(dirtyEntries[idx].label);
          } else if (res.value) {
            updatedById.set(res.value.id, res.value);
          }
        });
        if (failedLabels.length > 0) {
          setCheckError(
            `未保存のテストケースの保存に失敗したため検証を中止しました：${failedLabels.join('、')}`,
          );
          return;
        }
        if (updatedById.size > 0) {
          testCasesToRun = task.testCases.map((tc) => updatedById.get(tc.id) ?? tc);
        }
      }

      const run = isServerExec(task.language)
        ? await checkSolution(task.id, code)
        : await runClientSide(
            task.language,
            code,
            testCasesToRun.map((tc) => ({ id: tc.id, input: tc.input })),
            () => {},
          );
      if (run.compileFailed) {
        setCheckError(run.compileStderr || 'コンパイル／構文エラーが発生しました。');
        return;
      }
      setCheckRows(
        testCasesToRun.map((tc, i) => {
          const outcome = run.outcomes.find((o) => o.testCaseId === tc.id);
          if (!outcome) {
            return {
              testCaseId: tc.id,
              label: `テストケース ${i + 1}`,
              isSample: tc.isSample,
              expected: tc.expectedOutput,
              actual: null,
              status: 'missing',
            };
          }
          if (outcome.stage !== 'success') {
            return {
              testCaseId: tc.id,
              label: `テストケース ${i + 1}`,
              isSample: tc.isSample,
              expected: tc.expectedOutput,
              actual: outcome.stdout,
              status: outcome.stage === 'tle' || outcome.stage === 'mle' ? 'timeout' : 'error',
              timeMs: outcome.timeMs,
            };
          }
          const status: SolutionCheckStatus = compareOutput(
            tc.expectedOutput,
            outcome.stdout,
            { mode: task.comparisonMode, floatTolerance: task.floatTolerance },
          )
            ? 'match'
            : 'mismatch';
          return {
            testCaseId: tc.id,
            label: `テストケース ${i + 1}`,
            isSample: tc.isSample,
            expected: tc.expectedOutput,
            actual: outcome.stdout,
            status,
            timeMs: outcome.timeMs,
          };
        }),
      );
    } catch (err) {
      setCheckError(err instanceof ApiError ? err.message : '検証の実行に失敗しました。');
    } finally {
      setChecking(false);
    }
  }

  // "実際の出力を期待値にする" — persist the produced stdout as this test
  // case's expected output.
  async function applyActualAsExpected(testCaseId: string, actual: string) {
    try {
      const { testCase: updated } = await updateTestCase(testCaseId, { expectedOutput: actual });
      setTask((prev) =>
        prev
          ? { ...prev, testCases: prev.testCases.map((t) => (t.id === updated.id ? updated : t)) }
          : prev,
      );
      setCheckRows((prev) =>
        prev
          ? prev.map((r) =>
              r.testCaseId === testCaseId ? { ...r, expected: actual, status: 'match' } : r,
            )
          : prev,
      );
    } catch (err) {
      setCheckError(err instanceof ApiError ? err.message : '期待値の更新に失敗しました。');
    }
  }

  // Bulk-apply actual outputs as expectedOutput for multiple mismatched cases.
  async function applyBulkActualAsExpected(targets: { testCaseId: string; actual: string }[]) {
    if (targets.length === 0 || applyingBulk) return;
    setApplyingBulk(true);
    setCheckError(null);
    try {
      const results = await Promise.allSettled(
        targets.map((t) => updateTestCase(t.testCaseId, { expectedOutput: t.actual })),
      );
      const updatedById = new Map<string, TestCase>();
      let failedCount = 0;
      for (const res of results) {
        if (res.status === 'fulfilled') {
          updatedById.set(res.value.testCase.id, res.value.testCase);
        } else {
          failedCount += 1;
        }
      }
      if (updatedById.size > 0) {
        setTask((prev) =>
          prev
            ? {
                ...prev,
                testCases: prev.testCases.map((t) => updatedById.get(t.id) ?? t),
              }
            : prev,
        );
        setCheckRows((prev) =>
          prev
            ? prev.map((r) => {
                const updated = updatedById.get(r.testCaseId);
                return updated
                  ? { ...r, expected: updated.expectedOutput, status: 'match' }
                  : r;
              })
            : prev,
        );
      }
      if (failedCount > 0) {
        setCheckError(`${failedCount} 件の期待値更新に失敗しました。`);
      }
    } finally {
      setApplyingBulk(false);
    }
  }

  function close() {
    setCheckRows(null);
    setCheckError(null);
  }

  return {
    checking,
    rows: checkRows,
    error: checkError,
    applyingBulk,
    run: runSolutionCheck,
    applyActual: applyActualAsExpected,
    applyBulk: applyBulkActualAsExpected,
    close,
  };
}
