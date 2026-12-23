import type { RegradeJob } from '../../types/exam';
import { ProgressBar } from '../DashboardCharts';
import { ErrorText } from '../ErrorText';

const who = (o: { studentNumber: string; displayName: string; attemptNumber: number | null; taskTitle: string }) =>
  `${o.studentNumber} ${o.displayName}${o.attemptNumber !== null ? `（${o.attemptNumber}回目）` : ''} ・ ${o.taskTitle}`;

/** A regrade's progress, then what it changed. */
export function RegradeStatus({ job, error }: { job: RegradeJob | null; error: string | null }) {
  if (!job && !error) return null;
  return (
    <div role="status" className="callout mb-4 space-y-2 px-3 py-2 text-sm">
      <ErrorText className="">{error}</ErrorText>
      {job?.status === 'RUNNING' && (
        <>
          <p>
            再採点中… {job.done} / {job.total} 件。この画面を閉じても続きます。
          </p>
          <ProgressBar value={job.total ? (job.done / job.total) * 100 : 0} label="再採点の進み具合" />
        </>
      )}
      {job?.status === 'DONE' && (
        <p>
          再採点が終わりました：{job.regraded} 件を再採点、{job.changes.length} 件で判定か得点が変わりました
          {job.failures.length > 0 && `（${job.failures.length} 件は実行環境のエラーで採点できず、前の結果のままです）`}。
        </p>
      )}
      {job && job.changes.length > 0 && (
        <details>
          <summary className="cursor-pointer">変わった提出（{job.changes.length}件）</summary>
          <ul className="mt-1 max-h-64 space-y-1 overflow-auto text-xs">
            {job.changes.map((c) => (
              <li key={`${c.studentId}-${c.attemptNumber}-${c.taskId}`}>
                {who(c)}：{c.from.status}（{c.from.score}点）→{' '}
                <span className="font-bold">
                  {c.to.status}（{c.to.score}点）
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {job && job.failures.length > 0 && (
        <details>
          <summary className="cursor-pointer text-danger">採点できなかった提出（{job.failures.length}件）</summary>
          <ul className="mt-1 max-h-64 space-y-1 overflow-auto text-xs">
            {job.failures.map((f) => (
              <li key={`${f.studentId}-${f.attemptNumber}-${f.taskId}`}>{who(f)}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
