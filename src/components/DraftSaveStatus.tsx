import type { DraftAutosave } from '../hooks/useDraftAutosave';

/** A failed autosave of the exam draft, with the button to try again now. */
export function DraftSaveFailure({ autosave }: { autosave: DraftAutosave }) {
  return (
    <>
      <span className="font-bold text-danger">
        ⚠ 下書きを保存できませんでした（{autosave.errorMessage}）。自動で再試行します。
      </span>
      <button type="button" onClick={() => void autosave.saveNow()} className="btn btn--outline btn--xs text-xs">
        今すぐ再試行
      </button>
    </>
  );
}
