import { useEffect, useState } from 'react';
import { Link } from '../../lib/router';
import { getPracticeReview } from '../../api/practice';
import { readPracticeResume, type PracticeResume } from '../../lib/practiceResume';
import { formatDateTime } from '../../lib/datetime';
import { statusTextColor } from '../../lib/status';
import type { PracticeReviewTask } from '../../types/practice';

const REVIEW_SHOWN = 5;

// Above the dashboard's practice list: 続きから (the task last opened in this
// browser) and the 復習リスト (tasks submitted but not solved yet). Renders
// nothing when there's neither.
export function PracticeShortcuts({ userId }: { userId: string }) {
  const [resume] = useState<PracticeResume | null>(() => readPracticeResume(userId));
  const [review, setReview] = useState<PracticeReviewTask[]>([]);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getPracticeReview()
      .then(({ tasks }) => {
        if (!cancelled) setReview(tasks);
      })
      .catch(() => {
        /* the list is a convenience; the practice sets are still listed below */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!resume && review.length === 0) return null;
  const shown = showAll ? review : review.slice(0, REVIEW_SHOWN);

  return (
    <div className="mb-3 space-y-3">
      {resume && (
        <Link
          to={`/student/practice/exams/${resume.examId}/tasks/${resume.taskId}`}
          className="card card--compact flex items-center justify-between gap-3 hover:bg-raised"
        >
          <span className="min-w-0">
            <span className="block text-xs text-muted">続きから</span>
            <span className="block truncate font-bold">
              {resume.examTitle} / {resume.taskTitle}
            </span>
          </span>
          <span className="shrink-0 text-sm text-accent" aria-hidden="true">
            開く →
          </span>
        </Link>
      )}
      {review.length > 0 && (
        <section className="card card--compact" aria-labelledby="review-list-heading">
          <div className="card__header">
            <h3 id="review-list-heading" className="card__title">
              復習リスト
            </h3>
            <span className="card__meta">まだ正解していない問題 {review.length}問</span>
          </div>
          <ul className="space-y-1">
            {shown.map((t) => (
              <li key={t.taskId}>
                <Link
                  to={`/student/practice/exams/${t.examId}/tasks/${t.taskId}`}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 rounded px-2 py-1 text-sm hover:bg-raised"
                >
                  <span className="min-w-0">
                    <span className="font-bold">{t.taskTitle}</span>
                    <span className="ml-2 text-xs text-muted">{t.examTitle}</span>
                  </span>
                  <span className="text-xs text-muted">
                    <span className={`font-bold ${statusTextColor(t.lastStatus)}`}>{t.lastStatus}</span> ・ 提出{' '}
                    {t.submissionCount}回 ・ {formatDateTime(t.lastSubmittedAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {review.length > REVIEW_SHOWN && (
            <button type="button" className="btn btn--sm mt-2" onClick={() => setShowAll((v) => !v)}>
              {showAll ? '少なく表示' : `すべて表示（${review.length}問）`}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
