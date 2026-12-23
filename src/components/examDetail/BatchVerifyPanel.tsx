import { Link } from '../../lib/router';
import { LANGUAGE_LABEL } from '../../lib/language';
import type { BatchVerifyRow, BatchVerifyStatus } from '../../hooks/useBatchVerify';
import { ErrorText } from '../ErrorText';

const VERIFY_STATUS_META: Record<BatchVerifyStatus, { label: string; cls: string }> = {
  AC: { label: 'AC', cls: 'text-success' },
  WA: { label: 'WA', cls: 'text-danger' },
  RE: { label: 'RE', cls: 'text-danger' },
  TLE: { label: 'TLE', cls: 'text-danger' },
  MLE: { label: 'MLE', cls: 'text-danger' },
  CE: { label: 'CE', cls: 'text-danger' },
  NO_SOLUTION: { label: '解答例未登録', cls: 'text-caution' },
  NO_TESTS: { label: 'テストケース未登録', cls: 'text-muted' },
  ERROR: { label: 'エラー', cls: 'text-danger' },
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
    <div className="card card--compact mb-4 text-sm">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="font-bold text-muted">
          全問題の解答例検証結果
          {progress && (
            <span className="ml-2 text-xs font-normal text-accent">
              ({progress.current} / {progress.total}：{progress.title} を検証中...)
            </span>
          )}
        </p>
        {!running && (
          <button
            type="button"
            onClick={onClose}
            className="link text-xs font-semibold"
          >
            閉じる
          </button>
        )}
      </div>
      <ErrorText className="mb-2 text-xs">{error}</ErrorText>
      {rows && rows.length > 0 && (
        <>
          {!running && (
            <p className="mb-2 text-xs text-muted">
              AC: {rows.filter((r) => r.status === 'AC').length} 問 / 不一致・エラー:{' '}
              {rows.filter((r) => !['AC', 'NO_SOLUTION', 'NO_TESTS'].includes(r.status)).length}{' '}
              問 / 未登録:{' '}
              {rows.filter((r) => r.status === 'NO_SOLUTION' || r.status === 'NO_TESTS').length} 問
            </p>
          )}
          <ul className="well divide-y">
            {rows.map((r) => {
              const meta = VERIFY_STATUS_META[r.status];
              return (
                <li key={r.taskId} className="px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Link
                        to={`/teacher/exams/${examId}/tasks/${r.taskId}`}
                        className="link font-semibold"
                      >
                        {r.order + 1}. {r.title}
                      </Link>
                      <span className="rounded border border-default px-1.5 py-0.5 text-2xs text-muted">
                        {LANGUAGE_LABEL[r.language]}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      {r.total > 0 && r.status !== 'NO_SOLUTION' && (
                        <span className="font-mono text-muted">
                          {r.passed} / {r.total} 通過
                        </span>
                      )}
                      {r.maxTimeMs !== null && (
                        <span className="font-mono text-muted">最大 {r.maxTimeMs} ms</span>
                      )}
                      <span className={`font-bold ${meta.cls}`}>{meta.label}</span>
                    </div>
                  </div>
                  {r.warning && <p className="callout callout--warning mt-1 px-2 py-1">{r.warning}</p>}
                  {r.detail && (
                    <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap rounded bg-surface p-2 text-2xs text-danger">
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
