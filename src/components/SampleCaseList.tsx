import type { StudentTestCase } from '../types/student';

// Sample test cases on the student task pages. Input and expected output are
// shown as preformatted blocks so multi-line data keeps its line breaks
// (they used to be flattened into one line). With `onTryInput`, each sample
// gets 「この入力で試す」, which copies the input (and the input files) into the 自由入力で実行 box
// (CustomInputRunner) — in-app only, so nothing goes through the clipboard
// or the editor's paste counter.

interface SampleCaseListProps {
  samples: StudentTestCase[];
  onTryInput?: (sample: StudentTestCase) => void;
}

export function SampleBlock({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <p className="mb-0.5 font-sans text-2xs font-semibold text-muted">{label}</p>
      <pre className="well well--surface overflow-x-auto whitespace-pre px-2 py-1">
        {text === '' ? <span className="text-muted">(なし)</span> : text}
      </pre>
    </div>
  );
}

export function SampleCaseList({ samples, onTryInput }: SampleCaseListProps) {
  if (samples.length === 0) {
    return <p className="text-sm text-muted">サンプルはありません。</p>;
  }
  return (
    <div className="space-y-3">
      {samples.map((tc, index) => (
        <div key={tc.id} className="space-y-1.5 rounded bg-base p-2.5 font-mono text-xs">
          <div className="flex items-center justify-between gap-2 font-sans">
            <span className="text-xs font-bold">サンプル {index + 1}</span>
            {onTryInput && (
              <button
                type="button"
                onClick={() => onTryInput(tc)}
                className="btn btn--outline btn--xs font-normal"
              >
                この入力で試す
              </button>
            )}
          </div>
          <SampleBlock label="入力例" text={tc.input} />
          {tc.files.map((f) => (
            <SampleBlock key={f.name} label={`入力ファイル ${f.name}`} text={f.content} />
          ))}
          <SampleBlock label="期待される出力例" text={tc.expectedOutput ?? ''} />
          {tc.expectedFiles.map((f) => (
            <SampleBlock key={f.name} label={`期待するファイル ${f.name}`} text={f.content ?? ''} />
          ))}
        </div>
      ))}
    </div>
  );
}
