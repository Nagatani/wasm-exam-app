import { useState } from 'react';
import { formatTime } from '../../lib/datetime';
import { readClosedNotices, writeClosedNotices } from '../../lib/examSeen';
import type { ExamNotice } from '../../types/exam';

/** 受験中の連絡 on the answering pages; closed ones can be opened again. */
export function ExamNotices({ attemptId, notices }: { attemptId: string; notices: ExamNotice[] }) {
  const [closed, setClosed] = useState(() => readClosedNotices(attemptId));
  const open = notices.filter((n) => !closed.includes(n.id));
  function close(ids: string[]) {
    setClosed(ids);
    writeClosedNotices(attemptId, ids);
  }
  if (notices.length === 0) return null;
  if (open.length === 0) {
    return (
      <div className="border-b border-default px-4 py-1 text-xs">
        <button type="button" className="link" onClick={() => close([])}>
          先生からの連絡（{notices.length}件）を表示
        </button>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2 border-b border-accent bg-accent-soft px-4 py-2 text-sm">
      <div role="alert" className="min-w-0 flex-1">
        <p className="font-bold">先生からの連絡</p>
        <ul>
          {open.map((n) => (
            <li key={n.id} className="whitespace-pre-wrap">
              <span className="text-muted">{formatTime(n.createdAt)}</span> {n.body}
            </li>
          ))}
        </ul>
      </div>
      <button type="button" className="btn btn--outline btn--sm" onClick={() => close(notices.map((n) => n.id))}>
        閉じる
      </button>
    </div>
  );
}
