import { useEffect, useState } from 'react';
import { getTaskUsage } from '../api/tasks';
import type { TaskUsage } from '../types/exam';

/**
 * In the task editor: that students can see this task, how many are on it or
 * have submitted it, and — after a saved change to its points, comparison or
 * test cases — that the submissions need regrading. `version` changes with
 * every save (and after a regrade), to ask the server again.
 */
export function TaskUsageNotice({
  taskId,
  version,
  busy,
  onRegrade,
}: {
  taskId: string;
  version: string;
  busy: boolean;
  onRegrade: () => void;
}) {
  const [usage, setUsage] = useState<TaskUsage | null>(null);
  useEffect(() => {
    let cancelled = false;
    // Advisory: without it the editor works as usual.
    getTaskUsage(taskId)
      .then((u) => {
        if (!cancelled) setUsage(u);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [taskId, version]);

  if (!usage || (usage.examStatus !== 'PUBLISHED' && usage.submissions === 0)) return null;
  const needsRegrade = usage.stale > 0 && !busy;
  return (
    <div
      role="status"
      className={`callout mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm ${needsRegrade ? 'callout--warning' : ''}`}
    >
      <span>
        {usage.examStatus === 'PUBLISHED' && <span className="font-bold">公開中の問題です。</span>}
        {usage.inProgress > 0 && ` 受験中 ${usage.inProgress}人。`}
        {usage.submissions > 0 && ` 提出 ${usage.submissions}件。`}
        {usage.examStatus === 'PUBLISHED' && ' 保存した変更は、すぐに生徒の画面と採点に反映されます。'}
      </span>
      {needsRegrade && (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-bold">採点後に配点・比較設定・テストケースが変更されています（{usage.stale}件が前の設定の採点）。</span>
          <button type="button" className="btn btn--sm" onClick={onRegrade}>
            再採点する
          </button>
        </span>
      )}
    </div>
  );
}
