import type { WeakTestFinding } from '../../lib/weakTests';
import { FileDiffs } from '../FileDiffs';
import { SampleDiff } from '../SampleDiff';
import type { FileResult } from '../../../shared/judging.js';

export type SolutionCheckStatus = 'match' | 'mismatch' | 'error' | 'tle' | 'mle' | 'missing';

export interface SolutionCheckRow {
  testCaseId: string;
  label: string;
  isSample: boolean;
  expected: string;
  actual: string | null;
  status: SolutionCheckStatus;
  // The expected files, when the program finished.
  files?: (FileResult & { expected: string })[];
  timeMs?: number;
  // What a failed run printed to stderr.
  stderr?: string;
  // Java: how the student's 実行 (Demitasse in the browser) differs from this
  // result, with its stderr.
  preview?: { difference: string; stderr?: string };
}

// Java: whether the student's 実行 was tried too, and why it couldn't be.
export type PreviewCheck =
  | { state: 'running' | 'done' }
  | { state: 'compile_error' | 'failed'; message: string };

// 解答例の検証結果: the reference solution's output per test case, with
// 実際の出力を期待値にする.
export function SolutionCheckPanel({
  rows,
  error,
  applyingBulk,
  staleIds = [],
  previewCheck,
  weakTests,
  onApply,
  onApplyBulk,
  onDismiss,
}: {
  rows: SolutionCheckRow[] | null;
  error: string | null;
  applyingBulk: boolean;
  // Rows whose test case input changed after the check ran.
  staleIds?: string[];
  previewCheck?: PreviewCheck | null;
  // What the starter and the 誤答例 got.
  weakTests?: WeakTestFinding[] | 'running' | null;
  onApply: (testCaseId: string, actual: string) => void;
  onApplyBulk: (targets: { testCaseId: string; actual: string }[]) => void;
  onDismiss: () => void;
}) {
  const STATUS_META: Record<SolutionCheckStatus, { label: string; cls: string }> = {
    match: { label: '一致', cls: 'text-success' },
    mismatch: { label: '不一致', cls: 'text-danger' },
    error: { label: '実行時エラー', cls: 'text-caution' },
    tle: { label: '時間超過', cls: 'text-warning' },
    mle: { label: 'メモリ超過', cls: 'text-warning' },
    missing: { label: '出力なし', cls: 'text-muted' },
  };
  const mismatchCount = rows?.filter((r) => r.status !== 'match').length ?? 0;
  const mismatchTargets = (rows ?? [])
    .filter((r): r is SolutionCheckRow & { actual: string } => r.status === 'mismatch' && r.actual !== null)
    .map((r) => ({ testCaseId: r.testCaseId, actual: r.actual }));
  const emptyExpectedTargets = (rows ?? [])
    .filter(
      (r): r is SolutionCheckRow & { actual: string } =>
        r.status === 'mismatch' &&
        r.actual !== null &&
        r.expected.trim() === '' &&
        (r.files ?? []).every((f) => f.expected.trim() === ''),
    )
    .map((r) => ({ testCaseId: r.testCaseId, actual: r.actual }));

  return (
    <div className="card mb-6">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-bold text-muted">解答例の検証結果</h3>
        <button
          onClick={onDismiss}
          className="link text-xs font-semibold"
        >
          閉じる
        </button>
      </div>

      {staleIds.length > 0 && (
        <p className="callout callout--warning mb-3 px-2 py-1 text-xs text-warning">
          検証後に入力が変わったテストケースが {staleIds.length} 件あります。その結果は古いため、期待値には反映できません。もう一度検証してください。
        </p>
      )}

      {error && (
        <pre className="mb-3 whitespace-pre-wrap rounded bg-base p-3 text-xs text-danger">
          {error}
        </pre>
      )}
      {rows && rows.length > 0 ? (
        <>
          <p className="mb-2 text-xs text-muted">
            {mismatchCount === 0
              ? 'すべてのテストケースで期待される出力と一致しました。'
              : `${mismatchCount} 件が期待される出力と一致していません。解答例が正しいことを確認できたら、「実際の出力を期待値にする」で期待される出力を上書きできます。`}
          </p>
          {weakTests === 'running' && <p className="mb-2 text-xs text-muted">初期コードと誤答例を確かめています...</p>}
          {Array.isArray(weakTests) && weakTests.length > 0 && (
            <ul className="mb-3 space-y-1 text-xs">
              {weakTests.map((f) => (
                <li key={f.message} className={f.ok ? 'text-success' : 'callout callout--warning px-2 py-1'}>
                  {f.ok ? '✓ ' : '△ '}
                  {f.message}
                </li>
              ))}
            </ul>
          )}
          {previewCheck && <PreviewCheckNote check={previewCheck} rows={rows} />}
          {(mismatchTargets.length > 0 || emptyExpectedTargets.length > 0) && (
            <div className="mb-3 flex flex-wrap gap-2">
              {emptyExpectedTargets.length > 0 && (
                <button
                  type="button"
                  onClick={() => onApplyBulk(emptyExpectedTargets)}
                  disabled={applyingBulk}
                  className="btn btn--primary text-xs"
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
                  className="btn btn--quiet text-xs"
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
                <div key={r.testCaseId} className="well p-2.5 text-xs">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      {r.label}
                      {r.isSample ? '（サンプル）' : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      {r.timeMs !== undefined && (
                        <span className="font-mono text-muted">{r.timeMs} ms</span>
                      )}
                      <span className={`font-bold ${meta.cls}`}>{meta.label}</span>
                    </div>
                  </div>
                  {r.status === 'mismatch' && r.actual !== null ? (
                    <>
                      <SampleDiff expected={r.expected} actual={r.actual} actualLabel="解答例の出力" />
                      <FileDiffs files={r.files} actualLabel="解答例が書いた内容" />
                    </>
                  ) : r.status !== 'match' ? (
                    <div className="grid grid-cols-1 gap-2 font-mono md:grid-cols-2">
                      <div>
                        <p className="text-muted">期待される出力</p>
                        <pre className="whitespace-pre-wrap break-words">{r.expected || '(空)'}</pre>
                      </div>
                      <div>
                        <p className="text-muted">解答例の出力</p>
                        <pre className="whitespace-pre-wrap break-words">
                          {r.actual === null ? '(なし)' : r.actual || '(空)'}
                        </pre>
                      </div>
                    </div>
                  ) : null}
                  {r.stderr && (
                    <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words text-danger">{r.stderr}</pre>
                  )}
                  {r.preview && (
                    <div className="callout callout--warning mt-2 px-2 py-1">
                      生徒の「実行」では結果が違います：{r.preview.difference}
                      {r.preview.stderr && (
                        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words">{r.preview.stderr}</pre>
                      )}
                    </div>
                  )}
                  {r.status === 'mismatch' && r.actual !== null && (
                    <button
                      onClick={() => onApply(r.testCaseId, r.actual as string)}
                      disabled={applyingBulk}
                      className="btn btn--quiet btn--sm mt-2 font-normal px-2"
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
        <p className="text-xs text-muted">テストケースがありません。</p>
      ) : null}
    </div>
  );
}

// Whether the solution also works with the student's 実行 (Java only).
function PreviewCheckNote({ check, rows }: { check: PreviewCheck; rows: SolutionCheckRow[] }) {
  if (check.state === 'running') {
    return <p role="status" className="mb-2 text-xs text-muted">生徒の「実行」と同じ環境（ブラウザ内の簡易実行）でも確かめています...</p>;
  }
  const differing = rows.filter((r) => r.preview).length;
  if (check.state === 'done' && differing === 0) {
    return <p role="status" className="mb-2 text-xs text-muted">✓ 生徒の「実行」（ブラウザ内の簡易実行）でも同じ結果になりました。</p>;
  }
  return (
    <div role="status" className="callout callout--warning mb-2 px-2 py-1 text-xs">
      <p>
        {check.state === 'failed'
          ? `生徒の「実行」と同じ環境では確かめられませんでした：${check.message}`
          : check.state === 'compile_error'
            ? 'この解答例は、生徒の「実行」（ブラウザ内の簡易実行）ではコンパイルエラーになります。'
            : `この解答例は、${differing} 件のテストケースで生徒の「実行」（ブラウザ内の簡易実行）と結果が違います。`}
        {check.state !== 'failed' && '採点と提出は上の結果（JDK）のとおりですが、生徒が「実行」で試すと戸惑うおそれがあります。'}
      </p>
      {check.state === 'compile_error' && (
        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words">{check.message}</pre>
      )}
    </div>
  );
}
