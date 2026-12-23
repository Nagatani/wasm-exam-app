import type { SubmissionDetail } from '../../types/exam';
import { statusGlyph } from '../../lib/status';
import { formatDateTime, formatDuration } from './format';
import { statusTextColor } from '../../lib/status';
import { FeedbackEditor } from './FeedbackEditor';
import { ActivityLogDetail } from '../ActivityLogView';

// The submitted code and per-test results of one attempt (teacher view).
export function SubmissionDetailView({
  examId,
  detail,
  loading,
  readOnly,
  onSelectAttempt,
  onFeedbackSaved,
}: {
  examId: string;
  detail: SubmissionDetail;
  loading: boolean;
  readOnly: boolean;
  onSelectAttempt: (attemptNumber: number) => void;
  onFeedbackSaved: (submissionId: string, feedback: string | null) => void;
}) {
  const isLatest = detail.attemptNumber === detail.latestAttemptNumber;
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
      {detail.tasks.map((t) => (
        <div key={t.taskId} className="card card--compact">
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
                打鍵 {t.keystrokeCount ?? '-'} ・ 貼り付け {t.pasteCount ?? '-'}回 ・ 解答時間{' '}
                {formatDuration(t.timeSpentSeconds)}
              </span>
            )}
          </div>

          <div className="mb-2">
            <ActivityLogDetail
              activity={detail.activity.find((a) => a.taskId === t.taskId) ?? null}
              label={t.title}
            />
          </div>

          {t.submitted && t.code !== null && (
            <pre className="mb-2 max-h-64 overflow-auto rounded bg-base p-2 text-xs">
              {t.code || '(空)'}
            </pre>
          )}

          {t.submissionId && (
            <FeedbackEditor
              key={t.submissionId}
              examId={examId}
              submissionId={t.submissionId}
              initial={t.feedback}
              readOnly={readOnly}
              label={`${t.title}への生徒へのコメント`}
              onSaved={(feedback) => onFeedbackSaved(t.submissionId!, feedback)}
            />
          )}

          {t.results.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-max text-xs">
                <caption className="sr-only">{t.title}のテストケース別判定結果</caption>
                <thead className="text-muted">
                  <tr>
                    <th scope="col" className="px-2 py-1 text-left">#</th>
                    <th scope="col" className="px-2 py-1 text-left">入力</th>
                    <th scope="col" className="px-2 py-1 text-left">期待</th>
                    <th scope="col" className="px-2 py-1 text-left">実際</th>
                    <th scope="col" className="px-2 py-1 text-left">判定</th>
                    <th scope="col" className="px-2 py-1 text-left" title="実行時間。judge での計測（Java は JVM の起動時間を含む）。判定には使いません">
                      時間
                    </th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {t.testCases.map((tc, i) => {
                    const r = t.results.find((x) => x.testCaseId === tc.id);
                    return (
                      <tr key={tc.id} className="border-t border-faint align-top">
                        <th scope="row" className="px-2 py-1 text-left font-normal">
                          {i + 1}
                          {tc.isSample ? '' : '*'}
                        </th>
                        <td className="max-w-[12rem] px-2 py-1">
                          <pre className="whitespace-pre-wrap break-words">{tc.input || '(なし)'}</pre>
                        </td>
                        <td className="max-w-[12rem] px-2 py-1">
                          <pre className="whitespace-pre-wrap break-words">
                            {tc.expectedOutput || '(空)'}
                          </pre>
                        </td>
                        <td className="max-w-[12rem] px-2 py-1">
                          <pre className="whitespace-pre-wrap break-words">
                            {r ? r.actualOutput || '(空)' : '-'}
                          </pre>
                        </td>
                        <td className="px-2 py-1">
                          {r ? (
                            <span className={`font-bold ${statusTextColor(r.status)}`}>
                              {statusGlyph(r.status)} {r.status}
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1 text-muted">
                          {r?.timeMs !== undefined ? `${r.timeMs}ms` : '-'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="mt-1 text-xs text-muted">* は非公開テストケース</p>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
