import { useEffect } from 'react';
import { getExamLive, type ExamLive } from '../api/student';
import { useLatestRef } from './useLatestRef';

const INTERVAL_MS = 30_000;

/**
 * While `examId` is set, asks every half minute what a teacher changed during
 * the exam (messages, deadline, corrected statements): at once, while the page
 * is visible, and on coming back to it. A failure is left to the next time.
 */
export function useExamLive(
  examId: string | null,
  onLive: (live: ExamLive) => void,
  onError: (err: unknown) => void = () => {},
): void {
  const latest = useLatestRef({ onLive, onError });
  useEffect(() => {
    if (!examId) return;
    let stopped = false;
    const ask = () => {
      if (document.visibilityState !== 'visible') return;
      getExamLive(examId).then(
        (live) => {
          if (!stopped) latest.current.onLive(live);
        },
        (err: unknown) => {
          if (!stopped) latest.current.onError(err);
        },
      );
    };
    ask();
    const timer = setInterval(ask, INTERVAL_MS);
    document.addEventListener('visibilitychange', ask);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [examId, latest]);
}
