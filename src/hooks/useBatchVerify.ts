import { useEffect, useRef, useState } from 'react';
import { getVerificationBundle, type VerificationBundleTask } from '../api/exams';
import { ApiError } from '../api/client';
import type { Language } from '../types/exam';
import { judgeSubmission } from '../../shared/judging.js';
import { runWeakTests } from './runWeakTests';
import { previewDifference } from '../lib/javaPreviewCheck';
import { isServerExec } from '../lib/language';
import { runnableTestCase } from '../lib/runnableTestCase';
import { runClientSide } from '../runner/clientRunner';
import { checkSolution, reportSolutionCheck, type SolutionCheckResponse } from '../api/tasks';

// ExamDetailPage's 全問題の解答例を一括検証: run every task's reference solution
// against its test cases (Java on the judge, the others in this browser), one
// task at a time with progress.

export type BatchVerifyStatus = 'AC' | 'WA' | 'RE' | 'TLE' | 'MLE' | 'CE' | 'NO_SOLUTION' | 'NO_TESTS' | 'ERROR';

export interface BatchVerifyRow {
  taskId: string;
  order: number;
  title: string;
  language: Language;
  status: BatchVerifyStatus;
  passed: number;
  total: number;
  maxTimeMs: number | null;
  detail?: string;
  // Java: the student's 実行 differs from this result; the starter or a 誤答例 gets points.
  warning?: string;
}

// The solution once more, as the student's 実行 runs it (lib/javaPreviewCheck).
async function previewWarning(
  task: VerificationBundleTask,
  code: string,
  judged: SolutionCheckResponse['outcomes'],
): Promise<string | undefined> {
  try {
    const run = await runClientSide(
      task.language,
      code,
      task.testCases.map(runnableTestCase),
      () => {},
    );
    if (run.compileFailed) return '生徒の「実行」（ブラウザ内の簡易実行）では、コンパイルエラーになります。';
    const comparison = { mode: task.comparisonMode, floatTolerance: task.floatTolerance };
    const differing = task.testCases.flatMap((tc, i) => {
      const outcome = judged.find((o) => o.testCaseId === tc.id);
      if (!outcome) return [];
      const difference = previewDifference(outcome, run.outcomes.find((o) => o.testCaseId === tc.id), comparison);
      return difference ? [`テストケース ${i + 1}：${difference}`] : [];
    });
    if (differing.length === 0) return undefined;
    return `生徒の「実行」（ブラウザ内の簡易実行）では結果が違います（${differing.slice(0, 3).join('、')}${differing.length > 3 ? ' ほか' : ''}）。`;
  } catch (err) {
    return `生徒の「実行」の環境では確かめられませんでした：${err instanceof Error ? err.message : '実行に失敗しました。'}`;
  }
}

export function useBatchVerify() {
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [verifyProgress, setVerifyProgress] = useState<{
    current: number;
    total: number;
    title: string;
  } | null>(null);
  const [verifyRows, setVerifyRows] = useState<BatchVerifyRow[] | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  // Bumped by close() and on unmount: a run whose id is no longer current
  // stops after the task it's on and reports nothing more.
  const runIdRef = useRef(0);
  useEffect(
    () => () => {
      runIdRef.current += 1;
    },
    [],
  );

  async function verifyAll(examId: string) {
    if (verifyingAll) return;
    const runId = ++runIdRef.current;
    const active = () => runIdRef.current === runId;
    const addRow = (row: BatchVerifyRow) => {
      if (active()) setVerifyRows((prev) => [...(prev ?? []), row]);
    };
    setVerifyingAll(true);
    setVerifyError(null);
    setVerifyRows([]);
    setVerifyProgress(null);
    try {
      const { tasks } = await getVerificationBundle(examId);
      for (const [idx, task] of tasks.entries()) {
        if (!active()) return;
        setVerifyProgress({ current: idx + 1, total: tasks.length, title: task.title });
        if (task.solutionCode === null || task.solutionCode.trim() === '') {
          addRow({
            taskId: task.id,
            order: task.order,
            title: task.title,
            language: task.language,
            status: 'NO_SOLUTION',
            passed: 0,
            total: task.testCases.length,
            maxTimeMs: null,
          });
          continue;
        }
        if (task.testCases.length === 0) {
          addRow({
            taskId: task.id,
            order: task.order,
            title: task.title,
            language: task.language,
            status: 'NO_TESTS',
            passed: 0,
            total: 0,
            maxTimeMs: null,
          });
          continue;
        }
        try {
          const onJudge = isServerExec(task.language) ? await checkSolution(task.id, task.solutionCode) : null;
          const inBrowser = onJudge
            ? null
            : await runClientSide(
                task.language,
                task.solutionCode,
                task.testCases.map(runnableTestCase),
                () => {},
              );
          const run = onJudge ?? inBrowser!;
          const stderrOf = (id: string) =>
            onJudge?.outcomes.find((o) => o.testCaseId === id)?.stderr ?? inBrowser?.runtimeStderr[id];
          const solutionCode = task.solutionCode;
          const report = (passed: (id: string) => boolean) =>
            reportSolutionCheck(task.id, {
              code: solutionCode,
              comparisonMode: task.comparisonMode,
              floatTolerance: task.floatTolerance,
              cases: task.testCases.map((tc) => ({
                id: tc.id,
                input: tc.input,
                expectedOutput: tc.expectedOutput,
                files: tc.files,
                expectedFiles: tc.expectedFiles,
                passed: passed(tc.id),
              })),
            });
          if (run.compileFailed) {
            await report(() => false);
            addRow({
              taskId: task.id,
              order: task.order,
              title: task.title,
              language: task.language,
              status: 'CE',
              passed: 0,
              total: task.testCases.length,
              maxTimeMs: null,
              detail: run.compileStderr || 'コンパイル／構文エラー',
            });
            continue;
          }
          // What grading would decide, test case by test case.
          const verdict = judgeSubmission(
            task.testCases,
            0,
            { compileFailed: false, outcomes: run.outcomes },
            { mode: task.comparisonMode, floatTolerance: task.floatTolerance },
          );
          await report((id) => verdict.results.some((r) => r.testCaseId === id && r.status === 'AC'));
          const failedIndex = verdict.results.findIndex((r) => r.status !== 'AC');
          const failed = verdict.results[failedIndex];
          const times = run.outcomes.flatMap((o) => (typeof o.timeMs === 'number' ? [o.timeMs] : []));
          let warning: string | undefined;
          if (isServerExec(task.language)) {
            if (active()) {
              setVerifyProgress({ current: idx + 1, total: tasks.length, title: `${task.title}（生徒の「実行」の環境）` });
            }
            warning = await previewWarning(task, task.solutionCode, run.outcomes);
          }
          if (active()) {
            const weak = (await runWeakTests(task.id, task.language, task)).filter((f) => !f.ok);
            if (weak.length > 0) warning = [warning, ...weak.map((f) => f.message)].filter(Boolean).join(' ');
          }
          addRow({
            taskId: task.id,
            order: task.order,
            title: task.title,
            language: task.language,
            status: failed ? (failed.status as BatchVerifyStatus) : 'AC',
            passed: verdict.results.filter((r) => r.status === 'AC').length,
            total: task.testCases.length,
            maxTimeMs: times.length > 0 ? Math.max(...times) : null,
            ...(failed
              ? { detail: [`テストケース ${failedIndex + 1} で ${failed.status}`, stderrOf(failed.testCaseId)].filter(Boolean).join('\n') }
              : {}),
            warning,
          });
        } catch (err) {
          addRow({
            taskId: task.id,
            order: task.order,
            title: task.title,
            language: task.language,
            status: 'ERROR',
            passed: 0,
            total: task.testCases.length,
            maxTimeMs: null,
            detail: err instanceof Error ? err.message : '検証の実行に失敗しました。',
          });
        }
      }
    } catch (err) {
      if (active()) setVerifyError(err instanceof ApiError ? err.message : '検証データの取得に失敗しました。');
    } finally {
      if (active()) {
        setVerifyingAll(false);
        setVerifyProgress(null);
      }
    }
  }

  // Also stops a run in progress (after the task it's on).
  function close() {
    runIdRef.current += 1;
    setVerifyingAll(false);
    setVerifyProgress(null);
    setVerifyRows(null);
    setVerifyError(null);
  }

  return {
    running: verifyingAll,
    progress: verifyProgress,
    rows: verifyRows,
    error: verifyError,
    verifyAll,
    close,
  };
}
