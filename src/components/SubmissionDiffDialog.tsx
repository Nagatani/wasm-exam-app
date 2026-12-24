import { useMemo, useRef } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { diffLines, diffStats } from '../lib/lineDiff';

// What changed between two versions of a student's code (two practice
// submissions, or a claimed and a submitted one), line by
// line: removed lines marked − on red, added lines + on green.
export function SubmissionDiffDialog({
  open,
  title = '前の提出との差分',
  oldLabel,
  newLabel,
  oldCode,
  newCode,
  onClose,
}: {
  open: boolean;
  title?: string;
  oldLabel: string;
  newLabel: string;
  oldCode: string;
  newCode: string;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(open, dialogRef, onClose, closeRef);
  const lines = useMemo(() => (open ? diffLines(oldCode, newCode) : []), [open, oldCode, newCode]);
  if (!open) return null;
  const { added, removed } = diffStats(lines);

  return (
    <div className="dialog-backdrop">
      <button
        type="button"
        tabIndex={-1}
        aria-label="閉じる"
        onClick={onClose}
        className="absolute inset-0 bg-scrim"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="diff-dialog-title"
        className="card relative flex max-h-[85vh] w-full max-w-3xl flex-col shadow-xl"
      >
        <h2 id="diff-dialog-title" className="mb-1 text-sm font-bold">
          {title}
        </h2>
        <p className="mb-3 text-xs text-muted">
          {oldLabel} → {newLabel}（
          <span className="text-success">追加 {added} 行</span>・
          <span className="text-danger">削除 {removed} 行</span>）
        </p>
        <div className="well min-h-0 flex-1 overflow-auto p-0">
          {added === 0 && removed === 0 ? (
            <p className="p-3 text-sm text-muted">コードは変わっていません。</p>
          ) : (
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
          )}
        </div>
        <div className="mt-3 flex justify-end">
          <button ref={closeRef} type="button" onClick={onClose} className="btn btn--sunken">
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}
