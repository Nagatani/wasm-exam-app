import type { StudentTestCase } from '../types/student';

// Sample test cases on the student task pages. Input and expected output are
// shown as preformatted blocks so multi-line data keeps its line breaks
// (they used to be flattened into one line). With `onTryInput`, each sample
// gets 「この入力で試す」, which copies the input into the 自由入力で実行 box
// (CustomInputRunner) — in-app only, so nothing goes through the clipboard
// or the editor's paste counter.

interface SampleCaseListProps {
  samples: StudentTestCase[];
  onTryInput?: (input: string) => void;
}

function Block({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <p className="mb-0.5 font-sans text-[11px] font-semibold text-mp-muted">{label}</p>
      <pre className="overflow-x-auto whitespace-pre rounded border border-mp-border bg-mp-surface px-2 py-1">
        {text === '' ? <span className="text-mp-muted">(なし)</span> : text}
      </pre>
    </div>
  );
}

export function SampleCaseList({ samples, onTryInput }: SampleCaseListProps) {
  if (samples.length === 0) {
    return <p className="text-sm text-mp-muted">サンプルはありません。</p>;
  }
  return (
    <div className="space-y-3">
      {samples.map((tc, index) => (
        <div key={tc.id} className="space-y-1.5 rounded bg-mp-bg p-2.5 font-mono text-xs">
          <div className="flex items-center justify-between gap-2 font-sans">
            <span className="text-xs font-bold">サンプル {index + 1}</span>
            {onTryInput && (
              <button
                type="button"
                onClick={() => onTryInput(tc.input)}
                className="rounded border border-mp-border px-2 py-0.5 text-[11px] hover:bg-mp-surface-hover"
              >
                この入力で試す
              </button>
            )}
          </div>
          <Block label="入力例" text={tc.input} />
          <Block label="期待される出力例" text={tc.expectedOutput ?? ''} />
        </div>
      ))}
    </div>
  );
}
