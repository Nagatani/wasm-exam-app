import { useEffect, useState } from 'react';
import { listAuditLogs, type AuditLog } from '../../api/admin';
import { ApiError } from '../../api/client';
import { useUrlParams } from '../../hooks/useUrlParams';
import { formatDateTimeSeconds } from '../../lib/datetime';
import { NO_VALUE } from '../../lib/noValue';
import { EmptyState } from '../EmptyState';
import { LoadErrorNotice } from '../LoadErrorNotice';

const SEARCH_DEBOUNCE_MS = 300;

/**
 * 操作履歴 (server/src/lib/auditLog.ts), newest first. The word and the exam
 * (`?exam=`, from the exam's own pages) are in the URL.
 */
export function AuditHistory() {
  const [params, setParams] = useUrlParams();
  const examId = params.get('exam') ?? '';
  const q = params.get('q') ?? '';
  const [text, setText] = useState(q);
  const [logs, setLogs] = useState<AuditLog[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    if (text.trim() === q) return;
    const id = setTimeout(() => setParams({ q: text.trim() }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [text, q, setParams]);

  function fail(err: unknown) {
    setError(err instanceof ApiError ? err.message : '操作履歴を取得できませんでした。');
  }

  useEffect(() => {
    // Only the latest search's answer counts.
    let current = true;
    listAuditLogs({ examId, q })
      .then((page) => {
        if (!current) return;
        setLogs(page.logs);
        setHasMore(page.hasMore);
        setError(null);
      })
      .catch((err) => current && fail(err));
    return () => {
      current = false;
    };
  }, [examId, q, reloads]);

  function loadOlder() {
    listAuditLogs({ examId, q, offset: logs?.length ?? 0 })
      .then((page) => {
        setLogs((prev) => {
          const known = new Set((prev ?? []).map((l) => l.id));
          return [...(prev ?? []), ...page.logs.filter((l) => !known.has(l.id))];
        });
        setHasMore(page.hasMore);
        setError(null);
      })
      .catch(fail);
  }

  const examTitle = examId ? logs?.find((l) => l.examTitle)?.examTitle : null;
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="field-label field-label--sm" htmlFor="audit-q">
            学籍番号・氏名・試験名・内容で絞り込み
          </label>
          <input
            id="audit-q"
            type="search"
            className="input input--sm px-3 py-1.5"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        {examId && (
          <p className="flex flex-wrap items-center gap-2">
            <span>{examTitle ? `「${examTitle}」の履歴だけを表示中` : '1つの試験の履歴だけを表示中'}</span>
            <button type="button" className="btn btn--outline btn--xs" onClick={() => setParams({ exam: '' })}>
              すべて表示
            </button>
          </p>
        )}
      </div>

      {error && <LoadErrorNotice message={error} onRetry={() => setReloads((n) => n + 1)} />}
      {logs === null
        ? !error && <p className="text-muted">読み込み中...</p>
        : logs.length === 0
          ? <EmptyState message="該当する操作はありません。" />
          : (
            <div className="well overflow-x-auto p-0">
              <table className="w-full text-left text-xs">
                <caption className="sr-only">操作履歴（新しい順）</caption>
                <thead>
                  <tr className="text-muted">
                    <th scope="col" className="px-3 py-2">日時</th>
                    <th scope="col" className="px-3 py-2">操作した人</th>
                    <th scope="col" className="px-3 py-2">操作</th>
                    <th scope="col" className="px-3 py-2">対象</th>
                    <th scope="col" className="px-3 py-2">内容</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id} className="border-t border-default align-top">
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatDateTimeSeconds(l.at)}</td>
                      <td className="px-3 py-2">{l.actorLabel}</td>
                      <td className="whitespace-nowrap px-3 py-2 font-bold">{l.actionLabel}</td>
                      <td className="px-3 py-2">
                        {l.subject && <span className="block">{l.subject}</span>}
                        {l.examTitle && <span className="block text-muted">{l.examTitle}</span>}
                        {!l.subject && !l.examTitle && NO_VALUE}
                      </td>
                      <td className="px-3 py-2">{l.detail || NO_VALUE}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      {hasMore && (
        <button type="button" onClick={loadOlder} className="btn btn--sunken btn--sm">
          以前の操作も表示
        </button>
      )}
    </div>
  );
}
