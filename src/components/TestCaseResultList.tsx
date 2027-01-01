import { useId } from 'react';
import { SampleBlock } from './SampleCaseList';
import { FileDiffs } from './FileDiffs';
import { SampleDiff } from './SampleDiff';
import { statusGlyph, statusLabel, statusName, statusTextColor } from '../lib/status';
import type { JudgeVerdict, StudentTestCase } from '../types/student';
import { NO_VALUE } from '../lib/noValue';
import type { WrittenFiles } from '../runner/writtenFiles';
import { WrittenFileList } from './WrittenFileList';

// Per-test-case results of a 実行 / 提出 on the student task pages (shared by
// the exam and practice pages, which used to carry identical copies).
//
// On top of the per-case cards: a one-line summary ("3 / 5 件 通過") and a
// row of status tiles; clicking a tile scrolls to and focuses that case's
// card, so a failing case further down a long list is one click away.
// Hidden cases show only their status (and the non-revealing WA hint) — never
// their error output. A sample that ended in RE also shows the program's own
// error output (`runtimeStderr`), so students learn to read runtime errors,
// and a sample's card the files the program wrote (`writtenFiles`).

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
  // stderr of each test case that didn't finish normally, by test case id;
  // shown only for a sample that ended in RE.
  runtimeStderr?: Record<string, string>;
  // The files each test case's run wrote (Java in the browser); samples only.
  writtenFiles?: Record<string, WrittenFiles>;
}

export function TestCaseResultList({ testCases, verdict, runtimeStderr, writtenFiles }: TestCaseResultListProps) {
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
        <p className="text-sm font-bold">
          テストケース {passed} / {testCases.length} 件 通過
        </p>
        <div className="flex flex-wrap gap-1" role="group" aria-label="テストケースごとの結果">
          {testCases.map((tc, index) => {
            const status = resultFor(tc.id)?.status;
            const label = `テストケース ${tc.order + 1}${tc.isSample ? '' : '（非公開）'}: ${status ? statusName(status) : '結果なし'}`;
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
                {tc.order + 1} {statusGlyph(status) || NO_VALUE}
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
            className="rounded bg-base p-2 text-sm outline-none focus:ring-2 focus:ring-accent"
          >
            <div className="mb-1 flex items-center justify-between">
              <span className="font-semibold">
                テストケース {tc.order + 1}
                {tc.isSample ? '' : '（非公開）'}
              </span>
              <span className={statusTextColor(result?.status)}>
                {result?.status ? statusLabel(result.status) : NO_VALUE}
                {result?.timeMs !== undefined && (
                  <span className="ml-1 font-normal text-muted" title="実行時間（この端末での目安）">
                    {result.timeMs}ms
                  </span>
                )}
              </span>
            </div>
            {tc.isSample && result && (
              <div className="space-y-1.5 font-mono text-muted">
                <SampleBlock label="入力" text={tc.input} />
                {tc.files.map((f) => (
                  <SampleBlock key={f.name} label={`入力ファイル ${f.name}`} text={f.content} />
                ))}
                {result.status === 'AC' ? (
                  <SampleBlock label="出力" text={result.actualOutput} />
                ) : result.status === 'RE' || result.status === 'TLE' || result.status === 'MLE' ? (
                  <SampleBlock
                    label={`出力（${
                      result.status === 'TLE'
                        ? '実行時間超過'
                        : result.status === 'MLE'
                          ? 'メモリ超過'
                          : '実行時エラー'
                    }）`}
                    text={result.actualOutput}
                  />
                ) : (
                  <SampleDiff expected={tc.expectedOutput ?? ''} actual={result.actualOutput} />
                )}
                <FileDiffs
                  files={result.files?.map((f) => ({
                    ...f,
                    expected: tc.expectedFiles.find((e) => e.name === f.name)?.content ?? '',
                  }))}
                  actualLabel="あなたが書いた内容"
                />
              </div>
            )}
            {!tc.isSample && result?.status === 'WA' && result.hint && (
              <p className="text-muted">ヒント: {result.hint}</p>
            )}
            {tc.isSample && result?.status === 'RE' && runtimeStderr?.[tc.id] && (
              <div className="mt-1">
                <p className="font-semibold text-muted">エラー出力</p>
                <pre className="mt-0.5 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-surface p-2 font-mono text-danger">
                  {runtimeStderr[tc.id]}
                </pre>
              </div>
            )}
            {tc.isSample && writtenFiles?.[tc.id] && (
              <div className="mt-2">
                <WrittenFileList written={writtenFiles[tc.id]} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
