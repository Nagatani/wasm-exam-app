import { useId } from 'react';
import { fileNameProblem, MAX_TASK_FILES, type TaskFile } from '../../shared/taskFiles.js';

/** A test case's input or expected files, as a list of name + text. */
export function FileListEditor({
  label,
  files,
  onChange,
  addLabel,
}: {
  label: string;
  files: TaskFile[];
  onChange: (files: TaskFile[]) => void;
  addLabel: string;
}) {
  const idPrefix = useId();
  const change = (index: number, part: Partial<TaskFile>) =>
    onChange(files.map((f, i) => (i === index ? { name: f.name, content: f.content, ...part } : f)));

  return (
    <div role="group" aria-label={label} className="space-y-2">
      <p className="field-label field-label--sm">{label}</p>
      {files.map((file, i) => {
        const problem = file.name === '' ? null : fileNameProblem(file.name);
        return (
          <div key={i} className="well space-y-1 p-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                aria-label={`${label} ${i + 1} のファイル名`}
                aria-invalid={problem !== null}
                aria-describedby={problem ? `${idPrefix}-${i}` : undefined}
                placeholder="data.txt"
                spellCheck={false}
                className="input input--surface min-w-0 flex-1 px-2 py-1 font-mono text-sm"
                value={file.name}
                onChange={(e) => change(i, { name: e.target.value })}
              />
              <button
                type="button"
                aria-label={`${label} ${i + 1} を削除`}
                onClick={() => onChange(files.filter((_, n) => n !== i))}
                className="btn btn--quiet btn--sm font-normal"
              >
                削除
              </button>
            </div>
            {problem && (
              <p id={`${idPrefix}-${i}`} className="text-xs text-danger">
                {problem}
              </p>
            )}
            <textarea
              aria-label={`${label} ${i + 1} の内容`}
              rows={3}
              spellCheck={false}
              className="input input--surface w-full px-2 py-1 font-mono text-sm"
              value={file.content}
              onChange={(e) => change(i, { content: e.target.value })}
            />
          </div>
        );
      })}
      {files.length < MAX_TASK_FILES && (
        <button
          type="button"
          onClick={() => onChange([...files, { name: '', content: '' }])}
          className="btn btn--quiet btn--sm font-normal"
        >
          {addLabel}
        </button>
      )}
    </div>
  );
}
