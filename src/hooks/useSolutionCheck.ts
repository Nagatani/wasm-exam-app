import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { checkSolution, reportSolutionCheck, updateTestCase, type SolutionCheckReport, type SolutionCheckResponse } from '../api/tasks';
import { ApiError } from '../api/client';
import type { Language, TaskDetail, TestCase } from '../types/exam';
import { compareFiles, compareOutput } from '../../shared/judging.js';
import { isServerExec } from '../lib/language';
import { runnableTestCase } from '../lib/runnableTestCase';
import { runClientSide } from '../runner/clientRunner';
import type { TestCaseRowHandle } from '../components/TestCaseRow';
import type { WeakTestFinding } from '../lib/weakTests';
import { runWeakTests } from './runWeakTests';
import { previewDifference } from '../lib/javaPreviewCheck';
import type {
  PreviewCheck,
  SolutionCheckRow,
  SolutionCheckStatus,
} from '../components/taskEditor/SolutionCheckPanel';

// What a row's result was produced from.
const ranWith = (tc: TestCase) => JSON.stringify([tc.input, tc.files, tc.expectedFiles.map((f) => f.name)]);

// TaskEditorPage's 解答例でテストケースを検証: run the reference solution against
// every test case (Java on the judge, the others in this browser), diff with
// the expected outputs, and adopt actual outputs as expected ones.
export function useSolutionCheck(
  task: TaskDetail | null,
  setTask: Dispatch<SetStateAction<TaskDetail | null>>,
  // Rows not on the server yet, after the task's own.
  newCaseIds: string[],
  dirtyTestCaseIds: Set<string>,
  testCaseRefs: MutableRefObject<Map<string, TestCaseRowHandle>>,
) {
  const [checking, setChecking] = useState(false);
  const [checkRows, setCheckRows] = useState<SolutionCheckRow[] | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [applyingBulk, setApplyingBulk] = useState(false);
  // The input each row was produced from: a row whose test case input has
  // changed since is stale, and its output must not become the expected one.
  const [ranInputs, setRanInputs] = useState<Map<string, string>>(new Map());

  // Java: the student's 実行 tried after the judge's run.
  const [previewCheck, setPreviewCheck] = useState<PreviewCheck | null>(null);
  const previewRef = useRef<AbortController | null>(null);
  useEffect(() => () => previewRef.current?.abort(), []);

  // The starter and the 誤答例 (lib/weakTests.ts), after the solution.
  const [weakTests, setWeakTests] = useState<WeakTestFinding[] | 'running' | null>(null);
  const weakRunRef = useRef(0);

  const currentInput = new Map((task?.testCases ?? []).map((tc) => [tc.id, ranWith(tc)]));
  const isStale = (id: string) => ranInputs.has(id) && currentInput.get(id) !== ranInputs.get(id);
  const staleIds = checkRows ? checkRows.filter((r) => isStale(r.testCaseId)).map((r) => r.testCaseId) : [];

  // Why `id`'s actual output can't be adopted now, or null.
  function applyBlockedReason(id: string): string | null {
    const index = task?.testCases.findIndex((tc) => tc.id === id) ?? -1;
    const label = index >= 0 ? `テストケース ${index + 1}` : 'このテストケース';
    if (!currentInput.has(id)) return `${label}は削除されています。`;
    if (isStale(id)) return `${label}の入力が検証後に変わっています。もう一度検証してください。`;
    if (dirtyTestCaseIds.has(id)) return `${label}に未保存の編集があります。保存してから反映してください。`;
    const missing = actualFiles(id).find((f) => f.content === null);
    if (missing) return `${label}でファイル「${missing.name}」が作られていません。`;
    return null;
  }

  const actualFiles = (id: string) => checkRows?.find((r) => r.testCaseId === id)?.files ?? [];

  // Changing the expected output (and files) from the ones shown here only.
  function adoptedOutput(id: string, actual: string) {
    const shown = task?.testCases.find((tc) => tc.id === id);
    const files = actualFiles(id).map(({ name, content }) => ({ name, content: content ?? '' }));
    return {
      expectedOutput: actual,
      ...(files.length > 0 && { expectedFiles: files }),
      expected: {
        expectedOutput: shown?.expectedOutput,
        ...(files.length > 0 && { expectedFiles: shown?.expectedFiles }),
      },
    };
  }

  // For the publish check: the last result, sent again after a save since the
  // server ignores one that isn't about what is saved.
  const lastReport = useRef<SolutionCheckReport | null>(null);
  function report(code: string, testCases: TestCase[], passed: (id: string) => boolean) {
    if (!task) return;
    lastReport.current = {
      code,
      comparisonMode: task.comparisonMode,
      floatTolerance: task.floatTolerance,
      cases: testCases.map((tc) => ({
        id: tc.id,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        files: tc.files,
        expectedFiles: tc.expectedFiles,
        passed: passed(tc.id),
      })),
    };
    sendReport();
  }
  function sendReport() {
    if (task?.canEdit && lastReport.current) void reportSolutionCheck(task.id, lastReport.current);
  }
  // Rows whose actual output became the expected one.
  function adoptRows(updated: Map<string, TestCase>) {
    setCheckRows(
      (prev) =>
        prev?.map((r) => {
          const testCase = updated.get(r.testCaseId);
          return testCase
            ? { ...r, expected: testCase.expectedOutput, status: 'match', files: r.files?.map((f) => ({ ...f, ok: true })) }
            : r;
        }) ?? prev,
    );
    if (!lastReport.current) return;
    lastReport.current = {
      ...lastReport.current,
      cases: lastReport.current.cases.map((c) => {
        const testCase = updated.get(c.id);
        return testCase
          ? { ...c, expectedOutput: testCase.expectedOutput, expectedFiles: testCase.expectedFiles, passed: true }
          : c;
      }),
    };
    sendReport();
  }

  // Run `code` (the current reference-solution editor content) against every
  // test case and diff its stdout against the stored expected output. Java
  // goes through the server judge; the other languages run in this browser via
  // the same runner the student flow uses.
  async function runSolutionCheck(code: string, language: Language = task?.language ?? 'C') {
    if (!task) return;
    setChecking(true);
    setCheckError(null);
    setCheckRows(null);
    previewRef.current?.abort();
    setPreviewCheck(null);
    weakRunRef.current += 1;
    setWeakTests(null);
    try {
      // Auto-save any dirty test cases before verifying so stale DB test cases
      // are never silently checked (Java reads from DB; client-side uses the
      // freshly saved rows below).
      let testCasesToRun = task.testCases;
      if (dirtyTestCaseIds.size > 0) {
        const dirtyEntries = [...task.testCases.map((tc) => tc.id), ...newCaseIds]
          .map((id, i) => ({ id, label: `テストケース ${i + 1}`, handle: testCaseRefs.current.get(id) }))
          .filter((entry) => dirtyTestCaseIds.has(entry.id) && entry.handle);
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
          const known = new Set(task.testCases.map((tc) => tc.id));
          testCasesToRun = [
            ...task.testCases.map((tc) => updatedById.get(tc.id) ?? tc),
            ...[...updatedById.values()].filter((tc) => !known.has(tc.id)),
          ];
        }
      }

      const onJudge = isServerExec(language) ? await checkSolution(task.id, code) : null;
      const inBrowser = onJudge
        ? null
        : await runClientSide(
            language,
            code,
            testCasesToRun.map(runnableTestCase),
            () => {},
          );
      const run = onJudge ?? inBrowser!;
      const stderrOf = (id: string) =>
        onJudge?.outcomes.find((o) => o.testCaseId === id)?.stderr ?? inBrowser?.runtimeStderr[id];
      if (run.compileFailed) {
        setCheckError(run.compileStderr || 'コンパイル／構文エラーが発生しました。');
        report(code, testCasesToRun, () => false);
        return;
      }
      setRanInputs(new Map(testCasesToRun.map((tc) => [tc.id, ranWith(tc)])));
      const rows = testCasesToRun.map((tc, i): SolutionCheckRow => {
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
            status: outcome.stage === 'runtime_error' ? 'error' : outcome.stage,
            stderr: stderrOf(tc.id),
            timeMs: outcome.timeMs,
          };
        }
        const comparison = { mode: task.comparisonMode, floatTolerance: task.floatTolerance };
        const files = compareFiles(tc.expectedFiles, outcome.files, comparison).map((f, n) => ({
          ...f,
          expected: tc.expectedFiles[n].content,
        }));
        const status: SolutionCheckStatus =
          compareOutput(tc.expectedOutput, outcome.stdout, comparison) && files.every((f) => f.ok) ? 'match' : 'mismatch';
        return {
          testCaseId: tc.id,
          label: `テストケース ${i + 1}`,
          isSample: tc.isSample,
          expected: tc.expectedOutput,
          actual: outcome.stdout,
          status,
          files,
          timeMs: outcome.timeMs,
        };
      });
      setCheckRows(rows);
      report(code, testCasesToRun, (id) => rows.some((r) => r.testCaseId === id && r.status === 'match'));
      void checkWeakTests(language, testCasesToRun);
      if (onJudge) void runPreviewCheck(language, code, testCasesToRun, onJudge.outcomes);
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : '検証の実行に失敗しました。');
    } finally {
      setChecking(false);
    }
  }

  async function checkWeakTests(language: Language, testCases: TestCase[]) {
    if (!task || (!task.starterCode?.trim() && task.wrongAnswers.length === 0)) return;
    const run = weakRunRef.current;
    const show = (value: WeakTestFinding[]) => {
      if (weakRunRef.current === run) setWeakTests(value);
    };
    setWeakTests('running');
    try {
      show(await runWeakTests(task.id, language, { ...task, testCases }));
    } catch (err) {
      show([{ ok: false, message: `初期コードと誤答例は確かめられませんでした：${err instanceof Error ? err.message : '実行に失敗しました。'}` }]);
    }
  }

  // Java only: the same program as the student's 実行 runs it. The result above
  // is already shown; this adds where the two differ.
  async function runPreviewCheck(
    language: Language,
    code: string,
    testCases: TestCase[],
    judged: SolutionCheckResponse['outcomes'],
  ) {
    if (!task) return;
    const comparison = { mode: task.comparisonMode, floatTolerance: task.floatTolerance };
    const controller = new AbortController();
    previewRef.current = controller;
    setPreviewCheck({ state: 'running' });
    try {
      const run = await runClientSide(
        language,
        code,
        testCases.map(runnableTestCase),
        () => {},
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (run.compileFailed) {
        setPreviewCheck({ state: 'compile_error', message: run.compileStderr });
        return;
      }
      const differences = new Map<string, NonNullable<SolutionCheckRow['preview']>>();
      for (const outcome of judged) {
        const id = outcome.testCaseId;
        const difference = previewDifference(
          outcome,
          run.outcomes.find((o) => o.testCaseId === id),
          comparison,
        );
        if (difference) differences.set(id, { difference, stderr: run.runtimeStderr[id] });
      }
      setCheckRows((prev) => prev?.map((r) => ({ ...r, preview: differences.get(r.testCaseId) })) ?? prev);
      setPreviewCheck({ state: 'done' });
    } catch (err) {
      if (controller.signal.aborted) return;
      setPreviewCheck({ state: 'failed', message: err instanceof Error ? err.message : '実行に失敗しました。' });
    }
  }

  // "実際の出力を期待値にする" — persist the produced stdout as this test
  // case's expected output.
  async function applyActualAsExpected(testCaseId: string, actual: string) {
    const blocked = applyBlockedReason(testCaseId);
    if (blocked) {
      setCheckError(blocked);
      return;
    }
    try {
      const { testCase: updated } = await updateTestCase(testCaseId, adoptedOutput(testCaseId, actual));
      setTask((prev) =>
        prev
          ? { ...prev, testCases: prev.testCases.map((t) => (t.id === updated.id ? updated : t)) }
          : prev,
      );
      adoptRows(new Map([[updated.id, updated]]));
    } catch (err) {
      setCheckError(err instanceof ApiError ? err.message : '期待値の更新に失敗しました。');
    }
  }

  // Bulk-apply actual outputs as expectedOutput for multiple mismatched cases.
  async function applyBulkActualAsExpected(allTargets: { testCaseId: string; actual: string }[]) {
    if (allTargets.length === 0 || applyingBulk) return;
    const blocked = allTargets.map((t) => applyBlockedReason(t.testCaseId)).filter((r): r is string => r !== null);
    const targets = allTargets.filter((t) => applyBlockedReason(t.testCaseId) === null);
    setApplyingBulk(true);
    setCheckError(blocked.length > 0 ? `反映しなかったテストケースがあります：${blocked.join(' ')}` : null);
    try {
      const results = await Promise.allSettled(
        targets.map((t) => updateTestCase(t.testCaseId, adoptedOutput(t.testCaseId, t.actual))),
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
        adoptRows(updatedById);
      }
      if (failedCount > 0) {
        setCheckError((prev) => [prev, `${failedCount} 件の期待値更新に失敗しました。`].filter(Boolean).join(' '));
      }
    } finally {
      setApplyingBulk(false);
    }
  }

  function close() {
    previewRef.current?.abort();
    setPreviewCheck(null);
    weakRunRef.current += 1;
    setWeakTests(null);
    setCheckRows(null);
    setCheckError(null);
  }

  return {
    checking,
    rows: checkRows,
    error: checkError,
    applyingBulk,
    // Rows whose test case input changed after the check ran.
    staleIds,
    previewCheck,
    weakTests,
    run: runSolutionCheck,
    // After saving the solution or the comparison settings.
    recordAfterSave: sendReport,
    applyActual: applyActualAsExpected,
    applyBulk: applyBulkActualAsExpected,
    close,
  };
}
