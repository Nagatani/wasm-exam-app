import type { SubmissionDetail } from '../../types/exam';
import type { FeedbackDrafts } from '../../hooks/useFeedbackDrafts';
import { setAttemptFeedback } from '../../api/exams';
import { FeedbackEditor } from './FeedbackEditor';
import { formatDateTime } from './format';
import { SubmissionTaskCard } from './SubmissionTaskCard';

// The submitted code and per-test results of one attempt (teacher view).
export function SubmissionDetailView({
  examId,
  detail,
  loading,
  readOnly,
  feedback,
  onSelectAttempt,
  onFeedbackSaved,
  onAttemptFeedbackSaved,
}: {
  examId: string;
  detail: SubmissionDetail;
  loading: boolean;
  readOnly: boolean;
  feedback: FeedbackDrafts;
  onSelectAttempt: (attemptNumber: number) => void;
  onFeedbackSaved: (submissionId: string, comment: string | null) => void;
  onAttemptFeedbackSaved: (attemptId: string, comment: string | null) => void;
}) {
  const isLatest = detail.attemptNumber === detail.latestAttemptNumber;
  const attempt = detail.attempts.find((a) => a.attemptNumber === detail.attemptNumber);
  return (
    <div className="mt-2 space-y-4">
      {detail.attempts.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label="受験回">
          <span className="mr-1 text-muted">受験回:</span>
          {detail.attempts.map((a) => {
            const selected = a.attemptNumber === detail.attemptNumber;
            return (
              <button
                key={a.attemptNumber}
                type="button"
                disabled={loading || selected}
                aria-pressed={selected}
                onClick={() => onSelectAttempt(a.attemptNumber)}
                title={`提出: ${formatDateTime(a.submittedAt)}`}
                className={`btn btn--outline btn--xs ${
                  selected
                    ? 'border-accent bg-accent-tint font-bold text-accent'
                    : 'border-default bg-surface hover:bg-raised disabled:opacity-50'
                } font-normal`}
              >
                {a.attemptNumber}回目（{a.score}点）
                {a.attemptNumber === detail.latestAttemptNumber ? ' ★' : ''}
              </button>
            );
          })}
          <span className="text-muted">★ = 成績に採用（最後に提出した回）</span>
        </div>
      )}
      {detail.attemptNumber !== null && (
        <p className="text-xs text-muted">
          {detail.attemptNumber} 回目の受験の提出
          {detail.attempts.length > 1 &&
            (isLatest ? '（成績に採用されている回）' : '（過去の回 — 成績には反映されていません）')}
          {(() => {
            const a = detail.attempts.find((x) => x.attemptNumber === detail.attemptNumber);
            return a ? ` ・ 提出 ${formatDateTime(a.submittedAt)}` : '';
          })()}
        </p>
      )}
      {attempt && (
        <FeedbackEditor
          key={attempt.id}
          targetId={attempt.id}
          taskId=""
          save={(comment) => setAttemptFeedback(examId, attempt.id, comment)}
          heading="試験全体への講評"
          placeholder="例: 全体によく書けています。次は変数名も工夫してみましょう。"
          saved={attempt.feedback}
          feedback={feedback}
          readOnly={readOnly}
          label="試験全体への講評"
          onSaved={(comment) => onAttemptFeedbackSaved(attempt.id, comment)}
        />
      )}
      {detail.tasks.map((t) => (
        <SubmissionTaskCard
          key={t.taskId}
          examId={examId}
          task={t}
          activity={detail.activity.find((a) => a.taskId === t.taskId) ?? null}
          readOnly={readOnly}
          feedback={feedback}
          onFeedbackSaved={onFeedbackSaved}
        />
      ))}
    </div>
  );
}
