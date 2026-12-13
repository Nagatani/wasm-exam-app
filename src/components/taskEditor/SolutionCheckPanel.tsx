import { SampleDiff } from '../SampleDiff';

export type SolutionCheckStatus = 'match' | 'mismatch' | 'error' | 'timeout' | 'missing';

export interface SolutionCheckRow {
  testCaseId: string;
  label: string;
  isSample: boolean;
  expected: string;
  actual: string | null;
  status: SolutionCheckStatus;
  timeMs?: number;
}

// 解答例の検証結果: the reference solution's output per test case, with
// 実際の出力を期待値にする.
export function SolutionCheckPanel({
  rows,
  error,
  applyingBulk,
  staleIds = [],
  onApply,
  onApplyBulk,
  onDismiss,
}: {
  rows: SolutionCheckRow[] | null;
  error: string | null;
  applyingBulk: boolean;
  // Rows whose test case input changed after the check ran.
  staleIds?: string[];
  onApply: (testCaseId: string, actual: string) => void;
  onApplyBulk: (targets: { testCaseId: string; actual: string }[]) => void;
  onDismiss: () => void;
}) {
  const STATUS_META: Record<SolutionCheckStatus, { label: string; cls: string }> = {
    match: { label: '一致', cls: 'text-mp-green' },
    mismatch: { label: '不一致', cls: 'text-mp-red' },
    error: { label: '実行時エラー', cls: 'text-mp-yellow' },
    timeout: { label: '時間／メモリ超過', cls: 'text-mp-orange' },
    missing: { label: '出力なし', cls: 'text-mp-muted' },
  };
  const mismatchCount = rows?.filter((r) => r.status !== 'match').length ?? 0;
  const mismatchTargets = (rows ?? [])
    .filter((r): r is SolutionCheckRow & { actual: string } => r.status === 'mismatch' && r.actual !== null)
    .map((r) => ({ testCaseId: r.testCaseId, actual: r.actual }));
  const emptyExpectedTargets = (rows ?? [])
    .filter(
      (r): r is SolutionCheckRow & { actual: string } =>
        r.status === 'mismatch' && r.actual !== null && r.expected.trim() === '',
    )
    .map((r) => ({ testCaseId: r.testCaseId, actual: r.actual }));

  return (
    <div className="mb-6 rounded-lg border border-mp-border bg-mp-surface p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-bold text-mp-muted">解答例の検証結果</h3>
        <button
          onClick={onDismiss}
          className="text-xs font-semibold text-mp-cyan hover:underline"
        >
          閉じる
        </button>
      </div>

      {staleIds.length > 0 && (
        <p className="mb-3 rounded border border-mp-orange bg-mp-orange/10 px-2 py-1 text-xs text-mp-orange">
          検証後に入力が変わったテストケースが {staleIds.length} 件あります。その結果は古いため、期待値には反映できません。もう一度検証してください。
        </p>
      )}

      {error && (
        <pre className="mb-3 whitespace-pre-wrap rounded bg-mp-bg p-3 text-xs text-mp-red">
          {error}
        </pre>
      )}
      {rows && rows.length > 0 ? (
        <>
          <p className="mb-2 text-xs text-mp-muted">
            {mismatchCount === 0
              ? 'すべてのテストケースで期待される出力と一致しました。'
              : `${mismatchCount} 件が期待される出力と一致していません。解答例が正しいことを確認できたら、「実際の出力を期待値にする」で期待される出力を上書きできます。`}
          </p>
          {(mismatchTargets.length > 0 || emptyExpectedTargets.length > 0) && (
            <div className="mb-3 flex flex-wrap gap-2">
              {emptyExpectedTargets.length > 0 && (
                <button
                  type="button"
                  onClick={() => onApplyBulk(emptyExpectedTargets)}
                  disabled={applyingBulk}
                  className="rounded bg-mp-cyan px-3 py-1.5 text-xs font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
                >
                  {applyingBulk
                    ? '反映中...'
                    : `期待値が空のケースのみ反映（${emptyExpectedTargets.length}件）`}
                </button>
              )}
              {mismatchTargets.length > 0 && (
                <button
                  type="button"
                  onClick={() => onApplyBulk(mismatchTargets)}
                  disabled={applyingBulk}
                  className="rounded border border-mp-border bg-mp-surface-hover px-3 py-1.5 text-xs font-bold hover:opacity-90 disabled:opacity-50"
                >
                  {applyingBulk
                    ? '上書き中...'
                    : `不一致の期待値をすべて上書き（${mismatchTargets.length}件）`}
                </button>
              )}
            </div>
          )}
          <div className="space-y-2">
            {rows.map((r) => {
              const meta = STATUS_META[r.status];
              return (
                <div key={r.testCaseId} className="rounded border border-mp-border bg-mp-bg p-2.5 text-xs">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      {r.label}
                      {r.isSample ? '（サンプル）' : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      {r.timeMs !== undefined && (
                        <span className="font-mono text-mp-muted">{r.timeMs} ms</span>
                      )}
                      <span className={`font-bold ${meta.cls}`}>{meta.label}</span>
                    </div>
                  </div>
                  {r.status === 'mismatch' && r.actual !== null ? (
                    <SampleDiff expected={r.expected} actual={r.actual} actualLabel="解答例の出力" />
                  ) : r.status !== 'match' ? (
                    <div className="grid grid-cols-1 gap-2 font-mono md:grid-cols-2">
                      <div>
                        <p className="text-mp-muted">期待される出力</p>
                        <pre className="whitespace-pre-wrap break-words">{r.expected || '(空)'}</pre>
                      </div>
                      <div>
                        <p className="text-mp-muted">解答例の出力</p>
                        <pre className="whitespace-pre-wrap break-words">
                          {r.actual === null ? '(なし)' : r.actual || '(空)'}
                        </pre>
                      </div>
                    </div>
                  ) : null}
                  {(r.status === 'mismatch' || r.status === 'error') && r.actual !== null && (
                    <button
                      onClick={() => onApply(r.testCaseId, r.actual as string)}
                      disabled={applyingBulk}
                      className="mt-2 rounded border border-mp-border bg-mp-surface-hover px-2 py-1 text-xs hover:opacity-90 disabled:opacity-50"
                    >
                      実際の出力を期待値にする
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      ) : !error ? (
        <p className="text-xs text-mp-muted">テストケースがありません。</p>
      ) : null}
    </div>
  );
}
