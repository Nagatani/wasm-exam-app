import { useState } from 'react';
import { rememberAppCopy } from '../../hooks/useActivityLog';
import { clearBackup, examBackupKey, readBackup, type LocalBackup } from '../../lib/localBackup';
import { formatDateTime } from '../../lib/datetime';
import type { StudentTaskSummary } from '../../types/student';

/**
 * After an attempt ended: code this browser still holds that never reached the
 * server (the connection was down at the end). It isn't part of the answer and
 * can't be submitted any more, but the student can show it to the teacher, who
 * decides what to do. The time is this device's clock, so it proves nothing.
 */
export function UnsentCodeNotice({
  userId,
  attemptId,
  tasks,
}: {
  userId: string;
  attemptId: string;
  tasks: StudentTaskSummary[];
}) {
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const unsent = tasks.flatMap((task) => {
    const backup = dismissed.includes(task.id) ? null : readBackup(examBackupKey(userId, attemptId, task.id));
    return backup ? [{ task, backup }] : [];
  });
  if (unsent.length === 0) return null;

  async function copy(taskId: string, backup: LocalBackup) {
    try {
      await navigator.clipboard.writeText(backup.code);
      rememberAppCopy(backup.code);
      setCopiedId(taskId);
    } catch {
      setCopiedId(null); // the code is on the page to select by hand
    }
  }

  function save(name: string, backup: LocalBackup) {
    const url = URL.createObjectURL(new Blob([backup.code], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section aria-labelledby="unsent-heading" className="callout callout--warning mb-6 space-y-3 text-sm">
      <h2 id="unsent-heading" className="font-bold text-warning">
        提出に含まれていないコードが、このブラウザに残っています
      </h2>
      <p className="text-xs">
        サーバーに保存できないまま受験が終わったコードです。採点されるのは、最後に保存できた下書きです。必要なら、コピーかファイルに保存して先生に相談してください（24時間後、またはログアウトすると消えます）。
      </p>
      <ul className="space-y-2">
        {unsent.map(({ task, backup }) => (
          <li key={task.id} className="well p-2">
            <details>
              <summary className="cursor-pointer font-bold">
                問題 {task.order + 1}: {task.title}
                <span className="ml-2 text-xs font-normal text-muted">{formatDateTime(new Date(backup.savedAt).toISOString())} 時点</span>
              </summary>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-xs">{backup.code}</pre>
            </details>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn--sm" onClick={() => void copy(task.id, backup)}>
                コピー
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => save(`mondai-${task.order + 1}.txt`, backup)}
              >
                ファイルに保存
              </button>
              <button
                type="button"
                className="btn btn--outline btn--sm font-normal"
                onClick={() => {
                  clearBackup(examBackupKey(userId, attemptId, task.id));
                  setDismissed((prev) => [...prev, task.id]);
                }}
              >
                消す
              </button>
              <span role="status" className="text-xs text-success">
                {copiedId === task.id ? 'コピーしました' : ''}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
