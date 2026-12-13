import { useEffect, useRef, useState } from 'react';
import { getVerificationBundle } from '../api/exams';
import { ApiError } from '../api/client';
import type { Language } from '../types/exam';
import { compareOutput } from '../lib/compareOutput';
import { isServerExec } from '../lib/language';
import { runClientSide } from '../runner/clientRunner';
import { checkSolution } from '../api/tasks';

// ExamDetailPage's 全問題の解答例を一括検証: run every task's reference solution
// against its test cases (Java on the judge, the others in this browser), one
// task at a time with progress.

export type BatchVerifyStatus = 'AC' | 'WA' | 'CE' | 'NO_SOLUTION' | 'NO_TESTS' | 'ERROR';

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
          const run = isServerExec(task.language)
            ? await checkSolution(task.id, task.solutionCode)
            : await runClientSide(
                task.language,
                task.solutionCode,
                task.testCases.map((tc) => ({ id: tc.id, input: tc.input })),
                () => {},
              );
          if (run.compileFailed) {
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
          let passed = 0;
          let maxTimeMs: number | null = null;
          for (const tc of task.testCases) {
            const outcome = run.outcomes.find((o) => o.testCaseId === tc.id);
            if (outcome && typeof outcome.timeMs === 'number') {
              maxTimeMs = maxTimeMs === null ? outcome.timeMs : Math.max(maxTimeMs, outcome.timeMs);
            }
            if (
              outcome &&
              outcome.stage === 'success' &&
              compareOutput(tc.expectedOutput, outcome.stdout, {
                mode: task.comparisonMode,
                floatTolerance: task.floatTolerance,
              })
            ) {
              passed += 1;
            }
          }
          addRow({
            taskId: task.id,
            order: task.order,
            title: task.title,
            language: task.language,
            status: passed === task.testCases.length ? 'AC' : 'WA',
            passed,
            total: task.testCases.length,
            maxTimeMs,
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
            detail: err instanceof ApiError ? err.message : '検証の実行に失敗しました。',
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
