import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listStudentExams } from '../api/student';
import { listPracticeExams } from '../api/practice';
import { ApiError } from '../api/client';
import { getRuntimeReadiness, prewarmClientRunner, type RunnerReadiness } from '../runner/clientRunner';
import { nextRefreshDelay } from '../lib/examSchedule';
import { neededHeavyRuntimes, type HeavyRuntime } from '../lib/runtimeNeeds';
import type { Language } from '../types/exam';
import type { StudentExamSummary } from '../types/student';
import type { PracticeExamSummary } from '../types/practice';
import { loadMonaco, monacoReadiness, type MonacoReadiness } from '../runner/monacoLoader';

const REFRESH_SPREAD_MS = 4_000;
const RETRY_MS = 15_000;
const STALE_MS = 30_000;

export type Readiness = { c: RunnerReadiness; python: RunnerReadiness; editor: MonacoReadiness };

const readiness = (): Readiness => ({ ...getRuntimeReadiness(), editor: monacoReadiness() });

// Languages this exam needs that aren't ready yet — only C/Python ever need
// warm-up, so JS/TS/Java always come back clear.
export function missingRuntimes(languages: Language[], ready: Readiness): Language[] {
  return languages.filter(
    (l) => (l === 'C' && ready.c !== 'ready') || (l === 'PYTHON' && ready.python !== 'ready'),
  );
}

/**
 * What the student pages (dashboard, 試験, 演習, 成績・受験記録) all start
 * from: the student's exams and practice sets, and the browser runtimes they
 * need. Begins fetching those heavy runtimes (clang ~106MB, Pyodide ~10MB) so
 * they're likely ready by the time a task opens — but only those: in a
 * 100-student Python class, prewarming clang too would pull ~10GB through the
 * campus network for nothing (prewarm is idempotent). Readiness is polled
 * once per page and shared by the summary card and every start button. The
 * lists load again when the next exam opens or closes and on returning to the
 * tab.
 */
export function useStudentOverview() {
  const [exams, setExams] = useState<StudentExamSummary[]>([]);
  const [practiceExams, setPracticeExams] = useState<PracticeExamSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [practiceLoaded, setPracticeLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [practiceError, setPracticeError] = useState<string | null>(null);
  const [ready, setReady] = useState<Readiness>(readiness);
  // The last load of the exams: when, and how far this device's clock is off.
  const [examLoad, setExamLoad] = useState<{ at: number; clockOffset: number; failed: boolean } | null>(null);
  const aliveRef = useRef(true);
  const lastLoadRef = useRef(0);

  // State is only set once an answer arrives; a failed reload keeps what is
  // already shown.
  const load = useCallback(() => {
    lastLoadRef.current = Date.now();
    listStudentExams()
      .then(({ exams, serverNow }) => {
        if (!aliveRef.current) return;
        const at = Date.now();
        setExams(exams);
        setError(null);
        setExamLoad({ at, clockOffset: at - new Date(serverNow).getTime(), failed: false });
      })
      .catch((err) => {
        if (!aliveRef.current) return;
        setError(err instanceof ApiError ? err.message : '試験一覧の取得に失敗しました。');
        setExamLoad((prev) => ({ at: Date.now(), clockOffset: prev?.clockOffset ?? 0, failed: true }));
      })
      .finally(() => {
        if (aliveRef.current) setLoading(false);
      });
    listPracticeExams()
      .then(({ exams }) => {
        if (!aliveRef.current) return;
        setPracticeExams(exams);
        setPracticeError(null);
      })
      .catch((err) => {
        if (aliveRef.current) {
          setPracticeError(err instanceof ApiError ? err.message : '演習の一覧の取得に失敗しました。');
        }
      })
      .finally(() => {
        if (aliveRef.current) setPracticeLoaded(true);
      });
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    load();
    return () => {
      aliveRef.current = false;
    };
  }, [load]);

  // Whether an exam can be started is the server's answer, so the list is
  // loaded again when the next one opens or closes. Spread over a few seconds:
  // a whole class waits on this page for the same moment.
  useEffect(() => {
    if (!examLoad) return;
    const wait = examLoad.failed ? RETRY_MS : nextRefreshDelay(exams, Date.now(), examLoad.clockOffset);
    if (wait === null) return;
    const id = setTimeout(load, Math.max(wait, 1_000) + Math.random() * REFRESH_SPREAD_MS);
    return () => clearTimeout(id);
  }, [examLoad, exams, load]);

  // Back on this tab after a while: the timer above may have been throttled,
  // and the teacher may have changed something.
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden && Date.now() - lastLoadRef.current > STALE_MS) load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  useEffect(() => {
    const id = setInterval(() => setReady(readiness()), 1500);
    return () => clearInterval(id);
  }, []);

  const neededRuntimes = useMemo<HeavyRuntime[]>(
    () => (loading || !practiceLoaded ? [] : neededHeavyRuntimes(exams, practiceExams)),
    [loading, practiceLoaded, exams, practiceExams],
  );
  useEffect(() => {
    neededRuntimes.forEach((l) => prewarmClientRunner(l));
  }, [neededRuntimes]);

  // The editor too: every task needs it. It never holds an exam back, since a
  // plain text field stands in for it (components/PlainEditor.tsx).
  const hasTasks = exams.some((e) => e.canStart || e.hasInProgress || e.notYetOpen) || practiceExams.length > 0;
  useEffect(() => {
    if (hasTasks) loadMonaco().catch(() => {});
  }, [hasTasks]);

  return {
    exams,
    practiceExams,
    loading,
    practiceLoaded,
    error,
    practiceError,
    reload: load,
    ready,
    neededRuntimes,
  };
}
