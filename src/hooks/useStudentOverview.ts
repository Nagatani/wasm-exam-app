import { useEffect, useMemo, useState } from 'react';
import { listStudentExams } from '../api/student';
import { listPracticeExams } from '../api/practice';
import { ApiError } from '../api/client';
import { getRuntimeReadiness, prewarmClientRunner, type RunnerReadiness } from '../runner/clientRunner';
import { neededHeavyRuntimes, type HeavyRuntime } from '../lib/runtimeNeeds';
import type { Language } from '../types/exam';
import type { StudentExamSummary } from '../types/student';
import type { PracticeExamSummary } from '../types/practice';

export type Readiness = { c: RunnerReadiness; python: RunnerReadiness };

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
 * once per page and shared by the summary card and every start button.
 */
export function useStudentOverview() {
  const [exams, setExams] = useState<StudentExamSummary[]>([]);
  const [practiceExams, setPracticeExams] = useState<PracticeExamSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [practiceLoaded, setPracticeLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState<Readiness>(getRuntimeReadiness());

  useEffect(() => {
    let cancelled = false;
    listStudentExams()
      .then(({ exams }) => {
        if (!cancelled) setExams(exams);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : '試験一覧の取得に失敗しました。');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    listPracticeExams()
      .then(({ exams }) => {
        if (!cancelled) setPracticeExams(exams);
      })
      .catch(() => {
        if (!cancelled) setPracticeExams([]);
      })
      .finally(() => {
        if (!cancelled) setPracticeLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setReady(getRuntimeReadiness()), 1500);
    return () => clearInterval(id);
  }, []);

  const neededRuntimes = useMemo<HeavyRuntime[]>(
    () => (loading || !practiceLoaded ? [] : neededHeavyRuntimes(exams, practiceExams)),
    [loading, practiceLoaded, exams, practiceExams],
  );
  useEffect(() => {
    neededRuntimes.forEach((l) => prewarmClientRunner(l));
  }, [neededRuntimes]);

  return { exams, practiceExams, loading, practiceLoaded, error, ready, neededRuntimes };
}
