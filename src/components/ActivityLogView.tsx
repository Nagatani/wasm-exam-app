import { ACTIVITY_EVENT_LABEL, activitySummaryParts, formatSeconds, isNotableEvent } from '../lib/activityTracker';
import type { ActivityCounts } from '../lib/activityTracker';
import type { ActivityEvent, TaskActivity } from '../types/exam';

// 操作の記録 for teachers (server/src/lib/activityLog.ts): the summary line
// and the list of events with their times. Shared by the exam results'
// submission detail and the practice stats' per-task history.

/** The one-line summary; notable items (pastes from outside, …) stand out. */
function ActivitySummaryLine({ activity, empty = '記録された操作はありません' }: { activity: ActivityCounts | null; empty?: string }) {
  const parts = activity ? activitySummaryParts(activity) : [];
  if (parts.length === 0) return <span className="text-muted">{empty}</span>;
  return (
    <span>
      {parts.map((p, i) => (
        <span key={p.text} className={p.notable ? 'font-bold text-warning' : 'text-muted'}>
          {i > 0 && <span className="font-normal text-muted"> ・ </span>}
          {p.text}
        </span>
      ))}
    </span>
  );
}

/**
 * A table cell's form: the notable counts only, the full summary as a tooltip
 * (the detail view shows the rest).
 */
export function ActivityCompact({ activity }: { activity: ActivityCounts }) {
  const full = activitySummaryParts(activity)
    .map((p) => p.text)
    .join(' ・ ');
  const notable = [
    activity.externalPasteCount > 0 && `外部貼付 ${activity.externalPasteCount}`,
    activity.leaveCount > 0 && `離脱 ${activity.leaveCount}`,
    activity.pageCopyCount > 0 && `問題文コピー ${activity.pageCopyCount}`,
  ].filter(Boolean);
  return (
    <span title={full || '記録された操作はありません'} className={notable.length > 0 ? 'font-bold text-warning' : 'text-muted'}>
      {notable.length > 0 ? notable.join(' ・ ') : 'なし'}
    </span>
  );
}

function formatEventTime(iso: string): string {
  return new Date(iso).toLocaleString('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function eventDetail(e: ActivityEvent): string {
  if (e.type === 'LEAVE') return formatSeconds(e.seconds ?? 0);
  if (e.type === 'RUN') return e.status ?? '';
  return e.chars !== undefined ? `${e.chars}字` : '';
}

/** The summary plus, folded, every kept event of one task. */
export function ActivityLogDetail({ activity, label }: { activity: TaskActivity | null; label: string }) {
  return (
    <div className="text-xs">
      <p>
        <span className="text-muted">操作の記録: </span>
        <ActivitySummaryLine activity={activity} />
      </p>
      {activity && activity.events.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer text-muted">記録の一覧（{activity.events.length}件）</summary>
          {activity.droppedEvents > 0 && (
            <p className="mt-1 text-muted">
              古い {activity.droppedEvents}件は時刻を残していません（回数には含まれています）。
            </p>
          )}
          <div className="mt-1 max-h-64 overflow-auto">
            <table className="w-full min-w-max">
              <caption className="sr-only">{label}の操作の記録</caption>
              <thead className="text-muted">
                <tr>
                  <th scope="col" className="px-2 py-1 text-left">時刻</th>
                  <th scope="col" className="px-2 py-1 text-left">操作</th>
                  <th scope="col" className="px-2 py-1 text-left">文字数・時間・判定</th>
                </tr>
              </thead>
              <tbody>
                {activity.events.map((e, i) => (
                  <tr key={`${e.at}-${i}`} className="border-t border-faint">
                    <td className="whitespace-nowrap px-2 py-1 font-mono">{formatEventTime(e.at)}</td>
                    <td className={`px-2 py-1 ${isNotableEvent(e.type) ? 'font-bold text-warning' : ''}`}>
                      {ACTIVITY_EVENT_LABEL[e.type]}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1">{eventDetail(e)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
