import { Link } from '../../lib/router';
import { LANGUAGE_LABEL } from '../../lib/language';
import type { BatchVerifyRow, BatchVerifyStatus } from '../../hooks/useBatchVerify';

const VERIFY_STATUS_META: Record<BatchVerifyStatus, { label: string; cls: string }> = {
  AC: { label: 'AC', cls: 'text-mp-green' },
  WA: { label: 'WA', cls: 'text-mp-red' },
  CE: { label: 'CE', cls: 'text-mp-red' },
  NO_SOLUTION: { label: '解答例未登録', cls: 'text-mp-yellow' },
  NO_TESTS: { label: 'テストケース未登録', cls: 'text-mp-muted' },
  ERROR: { label: 'エラー', cls: 'text-mp-red' },
};

// The result of ExamDetailPage's 全問題の解答例を一括検証 (useBatchVerify).
export function BatchVerifyPanel({
  examId,
  rows,
  error,
  running,
  progress,
  onClose,
}: {
  examId: string;
  rows: BatchVerifyRow[] | null;
  error: string | null;
  running: boolean;
  progress: { current: number; total: number; title: string } | null;
  onClose: () => void;
}) {
  return (
    <div className="mb-4 rounded-lg border border-mp-border bg-mp-surface p-3 text-sm">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="font-bold text-mp-muted">
          全問題の解答例検証結果
          {progress && (
            <span className="ml-2 text-xs font-normal text-mp-cyan">
              ({progress.current} / {progress.total}：{progress.title} を検証中...)
            </span>
          )}
        </p>
        {!running && (
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-semibold text-mp-cyan hover:underline"
          >
            閉じる
          </button>
        )}
      </div>
      {error && <p className="mb-2 text-xs text-mp-red">{error}</p>}
      {rows && rows.length > 0 && (
        <>
          {!running && (
            <p className="mb-2 text-xs text-mp-muted">
              AC: {rows.filter((r) => r.status === 'AC').length} 問 / 不一致・エラー:{' '}
              {rows.filter((r) => r.status === 'WA' || r.status === 'CE' || r.status === 'ERROR').length}{' '}
              問 / 未登録:{' '}
              {rows.filter((r) => r.status === 'NO_SOLUTION' || r.status === 'NO_TESTS').length} 問
            </p>
          )}
          <ul className="divide-y divide-mp-border rounded border border-mp-border bg-mp-bg">
            {rows.map((r) => {
              const meta = VERIFY_STATUS_META[r.status];
              return (
                <li key={r.taskId} className="px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Link
                        to={`/teacher/exams/${examId}/tasks/${r.taskId}`}
                        className="font-semibold text-mp-cyan hover:underline"
                      >
                        {r.order + 1}. {r.title}
                      </Link>
                      <span className="rounded border border-mp-border px-1.5 py-0.5 text-[11px] text-mp-muted">
                        {LANGUAGE_LABEL[r.language]}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      {r.total > 0 && r.status !== 'NO_SOLUTION' && (
                        <span className="font-mono text-mp-muted">
                          {r.passed} / {r.total} 通過
                        </span>
                      )}
                      {r.maxTimeMs !== null && (
                        <span className="font-mono text-mp-muted">最大 {r.maxTimeMs} ms</span>
                      )}
                      <span className={`font-bold ${meta.cls}`}>{meta.label}</span>
                    </div>
                  </div>
                  {r.detail && (
                    <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap rounded bg-mp-surface p-2 text-[11px] text-mp-red">
                      {r.detail}
                    </pre>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
