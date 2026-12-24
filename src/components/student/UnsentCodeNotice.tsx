import { useState } from 'react';
import { rememberAppCopy } from '../../hooks/useActivityLog';
import { clearBackup, examBackupKey, readBackup, type LocalBackup } from '../../lib/localBackup';
import { formatDateTime } from '../../lib/datetime';
import { ApiError } from '../../api/client';
import { sendCodeClaim } from '../../api/student';
import type { StudentCodeClaim, StudentTaskSummary } from '../../types/student';
import { ErrorText } from '../ErrorText';

const CLAIM_TEXT: Record<StudentCodeClaim['status'], string> = {
  PENDING: '申告済み（先生の確認を待っています）',
  ACCEPTED: '採用されました（この問題は、申告したコードで採点し直されています）',
  REJECTED: '採用されませんでした（得点は変わりません）',
};

/**
 * After an attempt ended: code this browser still holds that never reached the
 * server (the connection was down at the end), and what became of the code
 * already sent to the teacher (申告). It isn't part of the answer; the teacher
 * decides. The time is this device's clock, so it proves nothing.
 */
export function UnsentCodeNotice({
  examId,
  userId,
  attemptId,
  tasks,
  claims,
  canClaim,
  onClaimed,
}: {
  examId: string;
  userId: string;
  attemptId: string;
  tasks: StudentTaskSummary[];
  claims: StudentCodeClaim[];
  canClaim: boolean;
  onClaimed: () => void;
}) {
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const claimOf = (taskId: string) => claims.find((c) => c.taskId === taskId);
  // Not what was sent already: the teacher has it.
  const unsent = tasks.flatMap((task) => {
    const backup = dismissed.includes(task.id) ? null : readBackup(examBackupKey(userId, attemptId, task.id));
    return backup ? [{ task, backup }] : [];
  });
  if (unsent.length === 0 && claims.length === 0) return null;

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
    <>
      {claims.length > 0 && (
        <section aria-labelledby="claims-heading" className="well mb-6 space-y-2 p-3 text-sm">
          <h2 id="claims-heading" className="font-bold">
            保存できなかったコードの申告
          </h2>
          <ul className="space-y-2">
            {tasks.map((task) => {
              const claim = claimOf(task.id);
              return (
                claim && (
                  <li key={task.id}>
                    問題 {task.order + 1}: {task.title} ・ {CLAIM_TEXT[claim.status]}
                    {claim.reply && (
                      <span className="mt-1 block whitespace-pre-wrap text-xs text-accent">先生から: {claim.reply}</span>
                    )}
                  </li>
                )
              );
            })}
          </ul>
        </section>
      )}
      {unsent.length > 0 && (
        <section aria-labelledby="unsent-heading" className="callout callout--warning mb-6 space-y-3 text-sm">
          <h2 id="unsent-heading" className="font-bold text-warning">
            提出に含まれていないコードが、このブラウザに残っています
          </h2>
          <p className="text-xs">
            サーバーに保存できないまま受験が終わったコードです。採点されるのは、最後に保存できた下書きです。{canClaim ? '「先生に申告する」で送ると、先生が採用するかどうかを決めます。' : '必要なら、コピーかファイルに保存して先生に相談してください。'}ブラウザに残ったコードは、24時間後、またはログアウトすると消えます。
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
                {canClaim && (
                  <ClaimForm examId={examId} attemptId={attemptId} task={task} backup={backup} onClaimed={onClaimed} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function ClaimForm({
  examId,
  attemptId,
  task,
  backup,
  onClaimed,
}: {
  examId: string;
  attemptId: string;
  task: StudentTaskSummary;
  backup: LocalBackup;
  onClaimed: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setSending(true);
    setError(null);
    try {
      await sendCodeClaim(examId, { attemptId, taskId: task.id, code: backup.code, note: note.trim(), savedAt: backup.savedAt });
      onClaimed();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '申告を送れませんでした。');
    } finally {
      setSending(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="btn btn--primary btn--sm mt-2" onClick={() => setOpen(true)}>
        先生に申告する
      </button>
    );
  }
  return (
    <div className="mt-2 space-y-2">
      <label className="block text-xs">
        <span className="mb-1 block font-bold">何があったか（任意）</span>
        <textarea
          className="input w-full text-sm"
          rows={2}
          maxLength={500}
          value={note}
          disabled={sending}
          onChange={(e) => setNote(e.target.value)}
          placeholder="例: 10時50分ごろから、保存できないと表示されていました。"
        />
      </label>
      <p className="text-xs text-muted">申告は、1つの問題につき1回だけです。送った後は、直したり取り消したりできません。</p>
      <div className="flex gap-2">
        <button type="button" className="btn btn--primary btn--sm" disabled={sending} onClick={() => void send()}>
          {sending ? '送信中...' : 'このコードを申告する'}
        </button>
        <button type="button" className="btn btn--sm" disabled={sending} onClick={() => setOpen(false)}>
          やめる
        </button>
      </div>
      <ErrorText className="text-xs">{error}</ErrorText>
    </div>
  );
}
