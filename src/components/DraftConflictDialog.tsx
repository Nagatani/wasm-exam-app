import { useRef } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { LineDiffTable } from './LineDiffTable';

const stay = () => {};

/**
 * The exam's draft was changed by another tab or computer since this page
 * loaded it: nothing is saved until the student picks one of the two. No way
 * to close it without choosing, since autosave waits for the answer.
 */
export function DraftConflictDialog({
  open,
  mine,
  theirs,
  theirsSavedAt,
  onKeepMine,
  onUseTheirs,
}: {
  open: boolean;
  mine: string;
  theirs: string;
  theirsSavedAt: string;
  onKeepMine: () => void;
  onUseTheirs: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  // Focus on the text, so an Enter meant for the editor chooses nothing.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useDialogFocus(open, dialogRef, stay, headingRef);
  if (!open) return null;
  const time = new Date(theirsSavedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="dialog-backdrop">
      <div className="absolute inset-0 bg-scrim" />
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="draft-conflict-title"
        aria-describedby="draft-conflict-message"
        className="card relative flex max-h-[85vh] w-full max-w-3xl flex-col shadow-xl"
      >
        <h2 ref={headingRef} tabIndex={-1} id="draft-conflict-title" className="mb-2 text-sm font-bold outline-none">
          この問題は、別の画面でも編集されています
        </h2>
        <p id="draft-conflict-message" className="mb-3 text-sm text-muted">
          別のタブまたは端末で {time} に保存された解答があります。上書きしないよう、この画面の内容はまだ保存していません。
          どちらを残すか選んでください。選ばなかった方は残りません。試験時間は進んでいます。
        </p>
        <p className="mb-1 text-xs text-muted">
          <span className="font-bold text-danger">−</span> は別の画面だけにある行、
          <span className="font-bold text-success">+</span> はこの画面だけにある行です。
        </p>
        <div className="well min-h-0 flex-1 overflow-auto p-0">
          <LineDiffTable oldCode={theirs} newCode={mine} />
        </div>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onUseTheirs} className="btn btn--outline">
            別の画面の内容を使う
          </button>
          <button type="button" onClick={onKeepMine} className="btn btn--outline">
            この画面の内容を残す
          </button>
        </div>
      </div>
    </div>
  );
}
