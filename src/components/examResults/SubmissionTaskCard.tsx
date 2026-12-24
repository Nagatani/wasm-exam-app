import { setSubmissionFeedback } from '../../api/exams';
import type { SubmissionDetailTask, TaskActivity } from '../../types/exam';
import type { FeedbackDrafts } from '../../hooks/useFeedbackDrafts';
import { statusGlyph, statusTextColor } from '../../lib/status';
import { ActivityLogDetail } from '../ActivityLogView';
import { FeedbackEditor } from './FeedbackEditor';
import { formatDuration } from './format';
import { TestCaseResultTable } from './TestCaseResultTable';
import { NO_VALUE } from '../../lib/noValue';

// One task of a submitted attempt (teacher view): the code, the comment to
// the student and the per-test results.
export function SubmissionTaskCard({
  examId,
  task: t,
  activity,
  readOnly,
  feedback,
  onFeedbackSaved,
}: {
  examId: string;
  task: SubmissionDetailTask;
  activity: TaskActivity | null;
  readOnly: boolean;
  feedback: FeedbackDrafts;
  onFeedbackSaved: (submissionId: string, comment: string | null) => void;
}) {
  return (
    <div className="card card--compact">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="font-bold">
          {t.order + 1}. {t.title}
        </span>
        <span className="text-muted">{t.language}</span>
        {t.submitted ? (
          <span className={`font-bold ${statusTextColor(t.overallStatus)}`}>
            {t.overallStatus ? `${statusGlyph(t.overallStatus)} ${t.overallStatus}` : ''}
          </span>
        ) : (
          <span className="text-muted">未提出</span>
        )}
        <span className="text-muted">
          {t.score} / {t.points} 点
        </span>
        {t.submitted && (
          <span className="text-muted">
            打鍵 {t.keystrokeCount ?? NO_VALUE} ・ 貼り付け {t.pasteCount ?? NO_VALUE}回 ・ 解答時間{' '}
            {formatDuration(t.timeSpentSeconds)}
          </span>
        )}
      </div>

      {t.stale && (
        <p className="callout callout--warning mb-2 px-2 py-1 text-xs">
          採点した後に、この問題のテストケース・比較設定・配点が変更されています。下の判定は変更前のもので、いまのテストケースとは合わないことがあります。再採点してください。
        </p>
      )}

      <div className="mb-2">
        <ActivityLogDetail activity={activity} label={t.title} />
      </div>

      {t.submitted && t.code !== null && (
        <pre className="mb-2 max-h-64 overflow-auto rounded bg-base p-2 text-xs">
          {t.code || '(空)'}
        </pre>
      )}

      {t.submissionId && (
        <FeedbackEditor
          key={t.submissionId}
          targetId={t.submissionId}
          save={(comment) => setSubmissionFeedback(examId, t.submissionId!, comment)}
          placeholder="例: 境界値（0 のとき）の扱いを見直しましょう。"
          taskId={t.taskId}
          saved={t.feedback}
          feedback={feedback}
          readOnly={readOnly}
          label={`${t.title}への生徒へのコメント`}
          onSaved={(comment) => onFeedbackSaved(t.submissionId!, comment)}
        />
      )}

      {t.results.length > 0 && <TestCaseResultTable title={t.title} testCases={t.testCases} results={t.results} />}
    </div>
  );
}
