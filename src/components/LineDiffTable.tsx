import { useMemo } from 'react';
import { diffLines } from '../lib/lineDiff';

/** Two versions of a code, line by line: removed lines − on red, added + on green. */
export function LineDiffTable({ oldCode, newCode }: { oldCode: string; newCode: string }) {
  const lines = useMemo(() => diffLines(oldCode, newCode), [oldCode, newCode]);
  return (
    <table className="w-full border-collapse font-mono text-xs">
      <caption className="sr-only">
        行ごとの差分。− は削除された行、+ は追加された行
      </caption>
      <tbody>
        {lines.map((l, i) => (
          <tr
            key={i}
            className={l.kind === 'added' ? 'bg-success-soft' : l.kind === 'removed' ? 'bg-danger-soft' : undefined}
          >
            <td className="w-8 select-none px-1 text-right align-top text-muted">{l.oldNumber ?? ''}</td>
            <td className="w-8 select-none px-1 text-right align-top text-muted">{l.newNumber ?? ''}</td>
            <td className="w-6 select-none px-1 align-top font-bold">
              {l.kind === 'added' ? (
                <span className="text-success">
                  +<span className="sr-only">追加</span>
                </span>
              ) : l.kind === 'removed' ? (
                <span className="text-danger">
                  −<span className="sr-only">削除</span>
                </span>
              ) : (
                ''
              )}
            </td>
            <td className="whitespace-pre-wrap break-all px-1">{l.text || ' '}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
