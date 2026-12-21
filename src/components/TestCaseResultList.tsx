import { useId } from 'react';
import { SampleDiff } from './SampleDiff';
import { statusGlyph, statusTextColor } from '../lib/status';
import type { JudgeVerdict, StudentTestCase } from '../types/student';

// Per-test-case results of a 実行 / 提出 on the student task pages (shared by
// the exam and practice pages, which used to carry identical copies).
//
// On top of the per-case cards: a one-line summary ("3 / 5 件 通過") and a
// row of status tiles; clicking a tile scrolls to and focuses that case's
// card, so a failing case further down a long list is one click away.
// Hidden cases still show only their status (and the non-revealing WA hint),
// plus — like every case that ended in RE / TLE / MLE — the program's own
// error output (`runtimeStderr`: it comes from the student's code and an
// input the student already has, never from an expected output).

const TILE_COLOR: Record<string, string> = {
  AC: 'border-success-soft bg-success-soft text-success',
  WA: 'border-danger-soft bg-danger-soft text-danger',
  RE: 'border-caution-soft bg-caution-soft text-caution',
  TLE: 'border-warning-soft bg-warning-soft text-warning',
  MLE: 'border-warning-soft bg-warning-soft text-warning',
};

interface TestCaseResultListProps {
  testCases: StudentTestCase[];
  verdict: JudgeVerdict;
  // stderr of each test case that didn't finish normally, by test case id.
  runtimeStderr?: Record<string, string>;
}

export function TestCaseResultList({ testCases, verdict, runtimeStderr }: TestCaseResultListProps) {
  const idPrefix = useId();
  const cardId = (index: number) => `${idPrefix}-case-${index}`;
  const resultFor = (id: string) => verdict.results.find((r) => r.testCaseId === id);
  const passed = testCases.filter((tc) => resultFor(tc.id)?.status === 'AC').length;

  function jumpTo(index: number) {
    const el = document.getElementById(cardId(index));
    if (!el) return;
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    el.focus({ preventScroll: true });
  }

  return (
    <div className="space-y-2">
      <div className="space-y-1.5">
        <p className="text-xs font-bold">
          テストケース {passed} / {testCases.length} 件 通過
        </p>
        <div className="flex flex-wrap gap-1" role="group" aria-label="テストケースごとの結果">
          {testCases.map((tc, index) => {
            const status = resultFor(tc.id)?.status;
            const label = `テストケース ${tc.order + 1}${tc.isSample ? '' : '（非公開）'}: ${status ?? '結果なし'}`;
            return (
              <button
                key={tc.id}
                type="button"
                onClick={() => jumpTo(index)}
                aria-label={`${label}（結果へ移動）`}
                title={label}
                className={`btn btn--outline btn--xs min-w-9 ${
                  status ? (TILE_COLOR[status] ?? TILE_COLOR.WA) : 'border-default text-muted'
                } px-1.5`}
              >
                {tc.order + 1} {statusGlyph(status) || '-'}
              </button>
            );
          })}
        </div>
      </div>

      {testCases.map((tc, index) => {
        const result = resultFor(tc.id);
        return (
          <div
            key={tc.id}
            id={cardId(index)}
            tabIndex={-1}
            className="rounded bg-base p-2 text-xs outline-none focus:ring-2 focus:ring-accent"
          >
            <div className="mb-1 flex items-center justify-between">
              <span className="font-semibold">
                テストケース {tc.order + 1}
                {tc.isSample ? '' : '（非公開）'}
              </span>
              <span className={statusTextColor(result?.status)}>
                {result?.status ? `${statusGlyph(result.status)} ${result.status}` : '-'}
                {result?.timeMs !== undefined && (
                  <span className="ml-1 font-normal text-muted" title="実行時間（この端末での目安）">
                    {result.timeMs}ms
                  </span>
                )}
              </span>
            </div>
            {tc.isSample && result && (
              <div className="text-muted">
                <p className="font-mono">入力: {tc.input || '(なし)'}</p>
                {result.status === 'AC' ? (
                  <p className="font-mono">出力: {result.actualOutput}</p>
                ) : result.status === 'RE' || result.status === 'TLE' || result.status === 'MLE' ? (
                  <p className="font-mono">
                    出力: {result.actualOutput || '(なし)'}
                    {result.status === 'TLE'
                      ? '（実行時間超過）'
                      : result.status === 'MLE'
                        ? '（メモリ超過）'
                        : '（実行時エラー）'}
                  </p>
                ) : (
                  <SampleDiff expected={tc.expectedOutput ?? ''} actual={result.actualOutput} />
                )}
              </div>
            )}
            {!tc.isSample && result?.status === 'WA' && result.hint && (
              <p className="text-muted">ヒント: {result.hint}</p>
            )}
            {result && result.status !== 'AC' && result.status !== 'WA' && runtimeStderr?.[tc.id] && (
              <div className="mt-1">
                <p className="font-semibold text-muted">エラー出力</p>
                <pre className="mt-0.5 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-surface p-2 font-mono text-danger">
                  {runtimeStderr[tc.id]}
                </pre>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
