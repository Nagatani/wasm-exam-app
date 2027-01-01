// Line-by-line comparison of a sample test case's expected vs. actual output.
// Naive index alignment (no LCS) — enough for exam output, where line counts
// usually match or are off by one, and far clearer than two plain text blobs.
// The judge trims the whole string before comparing, so a leading/trailing
// whitespace-only difference is NOT a failure; interior differences are.

import { outputLines } from '../lib/outputLines';

interface SampleDiffProps {
  expected: string;
  actual: string;
  expectedLabel?: string;
  actualLabel?: string;
}

// Render a line, making trailing spaces/tabs visible.
function withVisibleTrailing(line: string) {
  const m = line.match(/[ \t]+$/);
  if (!m) return line === '' ? <span className="text-muted">(空行)</span> : <>{line}</>;
  return (
    <>
      {line.slice(0, line.length - m[0].length)}
      <span className="rounded bg-caution-tint text-default" title="末尾の空白">
        {'·'.repeat(m[0].length)}
      </span>
    </>
  );
}

function Column({
  label,
  lines,
  otherLines,
}: {
  label: string;
  lines: string[];
  otherLines: string[];
}) {
  return (
    <div>
      <p className="mb-0.5 text-muted">{label}</p>
      <div className="overflow-x-auto rounded bg-base">
        {lines.length === 0 && <div className="px-1 text-muted">(出力なし)</div>}
        {lines.map((line, i) => {
          const same = i < otherLines.length && otherLines[i] === line;
          return (
            <div
              key={i}
              className={`flex whitespace-pre pr-1 ${same ? '' : 'bg-danger-tint text-default'}`}
            >
              <span className="w-8 shrink-0 select-none pr-2 text-right text-muted" aria-hidden="true">
                {same ? '' : '≠'}
                {i + 1}
              </span>
              {!same && <span className="sr-only">違う行: </span>}
              <span>{withVisibleTrailing(line)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SampleDiff({
  expected,
  actual,
  expectedLabel = '期待される出力',
  actualLabel = 'あなたの出力',
}: SampleDiffProps) {
  const expectedLines = outputLines(expected);
  const actualLines = outputLines(actual);
  const lineCountDiffers = expectedLines.length !== actualLines.length;

  return (
    <div className="mt-1 space-y-1 text-xs">
      {lineCountDiffers && (
        <p className="font-bold text-caution">
          行数が違います（期待 {expectedLines.length} 行 / 出力 {actualLines.length} 行）
        </p>
      )}
      <div className="space-y-1.5">
        <Column label={expectedLabel} lines={expectedLines} otherLines={actualLines} />
        <Column label={actualLabel} lines={actualLines} otherLines={expectedLines} />
      </div>
      <p className="text-muted">※ 先頭・末尾の空白だけの違いは判定では無視されます。</p>
    </div>
  );
}
