import type { FileResult } from '../../shared/judging.js';
import { SampleDiff } from './SampleDiff';

/** The expected files of a test case that the program got wrong, each as a diff. */
export function FileDiffs({
  files,
  actualLabel,
}: {
  files: (FileResult & { expected: string })[] | undefined;
  actualLabel: string;
}) {
  return files
    ?.filter((f) => !f.ok)
    .map((f) => (
      <div key={f.name} className="mt-2">
        <p className="font-sans text-xs font-bold text-danger">
          ファイル <span className="font-mono">{f.name}</span>
          {f.content === null ? ' が作られていません' : ' の内容が違います'}
        </p>
        {f.content !== null && (
          <SampleDiff expected={f.expected} actual={f.content} expectedLabel="期待する内容" actualLabel={actualLabel} />
        )}
      </div>
    ));
}
