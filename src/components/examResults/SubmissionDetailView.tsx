import type { SubmissionDetail } from '../../types/exam';
import { statusGlyph } from '../../lib/status';
import { STATUS_COLOR, formatDateTime, formatDuration, statusColor } from './format';

// The submitted code and per-test results of one attempt (teacher view).
export function SubmissionDetailView({
  detail,
  loading,
  onSelectAttempt,
}: {
  detail: SubmissionDetail;
  loading: boolean;
  onSelectAttempt: (attemptNumber: number) => void;
}) {
  const isLatest = detail.attemptNumber === detail.latestAttemptNumber;
  return (
    <div className="mt-2 space-y-4">
      {detail.attempts.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label="受験回">
          <span className="mr-1 text-mp-muted">受験回:</span>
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
                className={`rounded border px-2 py-0.5 ${
                  selected
                    ? 'border-mp-cyan bg-mp-cyan/15 font-bold text-mp-cyan'
                    : 'border-mp-border bg-mp-surface hover:bg-mp-surface-hover disabled:opacity-50'
                }`}
              >
                {a.attemptNumber}回目（{a.score}点）
                {a.attemptNumber === detail.latestAttemptNumber ? ' ★' : ''}
              </button>
            );
          })}
          <span className="text-mp-muted">★ = 成績に採用（最後に提出した回）</span>
        </div>
      )}
      {detail.attemptNumber !== null && (
        <p className="text-xs text-mp-muted">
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
        <div key={t.taskId} className="rounded-lg border border-mp-border bg-mp-surface p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold">
              {t.order + 1}. {t.title}
            </span>
            <span className="text-mp-muted">{t.language}</span>
            {t.submitted ? (
              <span className={`font-bold ${t.overallStatus ? STATUS_COLOR[t.overallStatus] : ''}`}>
                {t.overallStatus ? `${statusGlyph(t.overallStatus)} ${t.overallStatus}` : ''}
              </span>
            ) : (
              <span className="text-mp-muted">未提出</span>
            )}
            <span className="text-mp-muted">
              {t.score} / {t.points} 点
            </span>
            {t.submitted && (
              <span className="text-mp-muted">
                打鍵 {t.keystrokeCount ?? '-'} ・ 貼り付け {t.pasteCount ?? '-'}回 ・ 解答時間{' '}
                {formatDuration(t.timeSpentSeconds)}
              </span>
            )}
          </div>

          {t.submitted && t.code !== null && (
            <pre className="mb-2 max-h-64 overflow-auto rounded bg-mp-bg p-2 text-xs">
              {t.code || '(空)'}
            </pre>
          )}

          {t.results.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-max text-xs">
                <caption className="sr-only">{t.title}のテストケース別判定結果</caption>
                <thead className="text-mp-muted">
                  <tr>
                    <th scope="col" className="px-2 py-1 text-left">#</th>
                    <th scope="col" className="px-2 py-1 text-left">入力</th>
                    <th scope="col" className="px-2 py-1 text-left">期待</th>
                    <th scope="col" className="px-2 py-1 text-left">実際</th>
                    <th scope="col" className="px-2 py-1 text-left">判定</th>
                    <th scope="col" className="px-2 py-1 text-left" title="実行時間。C/JS/TS/Python は生徒の端末で計測した目安、Java は judge での計測（JVM の起動時間を含む）">
                      時間
                    </th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {t.testCases.map((tc, i) => {
                    const r = t.results.find((x) => x.testCaseId === tc.id);
                    return (
                      <tr key={tc.id} className="border-t border-mp-border/50 align-top">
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
                            <span className={`font-bold ${statusColor(r.status)}`}>
                              {statusGlyph(r.status)} {r.status}
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1 text-mp-muted">
                          {r?.timeMs !== undefined ? `${r.timeMs}ms` : '-'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="mt-1 text-xs text-mp-muted">* は非公開テストケース</p>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
