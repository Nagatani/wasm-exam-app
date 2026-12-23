import { useCallback, useEffect, useState } from 'react';
import { getRegradeJob, startExamRegrade, startTaskRegrade } from '../api/exams';
import { ApiError } from '../api/client';
import type { RegradeJob } from '../types/exam';
import { useLatestRef } from './useLatestRef';

const POLL_MS = 1_500;

/**
 * The exam's regrade job: the one running (also when somebody else started
 * it, or the page was reloaded) or the one this page started. `onFinished`
 * is called when a running one ends.
 */
export function useRegradeJob(examId: string | undefined, enabled: boolean, onFinished: () => void) {
  const [job, setJob] = useState<RegradeJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const finished = useLatestRef(onFinished);
  const running = job?.status === 'RUNNING';

  useEffect(() => {
    if (!examId || !enabled) return;
    let cancelled = false;
    // An old finished job says nothing about this visit.
    getRegradeJob(examId)
      .then(({ job }) => {
        if (!cancelled && job?.status === 'RUNNING') setJob(job);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [examId, enabled]);

  useEffect(() => {
    if (!examId || !running) return;
    let cancelled = false;
    const timer = setInterval(() => {
      getRegradeJob(examId)
        .then(({ job }) => {
          if (cancelled) return;
          setError(null);
          setJob(job);
          if (job === null) setError('サーバーが再起動したため、再採点が途中で止まりました。残りをもう一度再採点してください。');
          if (job?.status !== 'RUNNING') finished.current();
        })
        .catch((err) => {
          if (!cancelled) setError(err instanceof ApiError ? err.message : '再採点の進み具合を取得できませんでした。');
        });
    }, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [examId, running, finished]);

  const start = useCallback(
    async (target: { taskId: string } | { scope: 'all' | 'stale' }) => {
      if (!examId) return;
      setStarting(true);
      setError(null);
      try {
        const { job } =
          'taskId' in target ? await startTaskRegrade(target.taskId) : await startExamRegrade(examId, target.scope);
        setJob(job);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : '再採点を開始できませんでした。');
      } finally {
        setStarting(false);
      }
    },
    [examId],
  );

  return { job, error, busy: starting || running, start };
}
