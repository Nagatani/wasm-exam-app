import { useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { answerEditConflict, currentEditConflict, subscribeEditConflict } from '../lib/editConflict';
import { COMPARISON_MODE_SHORT } from '../lib/compareOutput';
import { withFiles, type TaskFile } from '../../shared/taskFiles.js';
import { formatDateTime } from '../lib/datetime';
import { LineDiffTable } from './LineDiffTable';

const later = () => answerEditConflict(null);

const isText = (v: unknown) => typeof v === 'string' && (v.includes('\n') || v.length > 60);

// A test case's files as one text; any other value as it is.
const asText = (v: unknown) =>
  Array.isArray(v) && typeof v[0] === 'object' ? withFiles('', v as TaskFile[]) : v;

function show(name: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '（なし）';
  if (typeof value === 'boolean') return value ? 'オン' : 'オフ';
  if (Array.isArray(value)) return value.length > 0 ? value.join('、') : '（なし）';
  if (name === 'comparisonMode') return COMPARISON_MODE_SHORT[value as keyof typeof COMPARISON_MODE_SHORT] ?? String(value);
  if (name === 'courseId' || name === 'objectiveId') return '別のものを選択';
  if (name.endsWith('At')) return formatDateTime(String(value));
  return String(value);
}

/** The app's one 「先に変更されています」 dialog, asked through askEditConflict(). */
export function EditConflictDialog() {
  const conflict = useSyncExternalStore(subscribeEditConflict, currentEditConflict);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Focus on the text: neither version is the obvious answer to an Enter.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useDialogFocus(conflict !== null, dialogRef, later, headingRef);
  if (!conflict) return null;

  return createPortal(
    <div className="dialog-backdrop">
      <div className="absolute inset-0 bg-scrim" onClick={later} />
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="edit-conflict-title"
        aria-describedby="edit-conflict-message"
        className="card relative flex max-h-[85vh] w-full max-w-3xl flex-col shadow-xl"
      >
        <h2 ref={headingRef} tabIndex={-1} id="edit-conflict-title" className="mb-2 text-sm font-bold outline-none">
          同じ項目が、先に変更されています
        </h2>
        <p id="edit-conflict-message" className="mb-3 text-sm text-muted">
          この画面を開いたあとに、{conflict.fields.map((f) => `「${f.label}」`).join('')}が変更されました
          {conflict.updatedBy && `（最後に保存した人：${conflict.updatedBy}）`}。上書きしないよう、まだ保存していません。
          どちらを残すか選んでください。
        </p>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto">
          {conflict.fields.map((f) => {
            const mine = asText(conflict.mine[f.name]);
            const current = asText(f.current);
            return (
              <section key={f.name} aria-label={f.label}>
                <h3 className="mb-1 text-xs font-bold text-muted">{f.label}</h3>
                {isText(mine) || isText(current) ? (
                  <>
                    <p className="mb-1 text-xs text-muted">
                      <span className="font-bold text-danger">−</span> は保存されている内容だけにある行、
                      <span className="font-bold text-success">+</span> はこの画面だけにある行です。
                    </p>
                    <div className="well overflow-auto p-0">
                      <LineDiffTable oldCode={String(current ?? '')} newCode={String(mine ?? '')} />
                    </div>
                  </>
                ) : (
                  <p className="well p-2 text-sm">
                    保存されている内容：<b>{show(f.name, current)}</b> ／ この画面：<b>{show(f.name, mine)}</b>
                  </p>
                )}
              </section>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={later} className="btn">
            あとで決める
          </button>
          <button type="button" onClick={() => answerEditConflict('theirs')} className="btn btn--outline">
            相手の内容にする
          </button>
          <button type="button" onClick={() => answerEditConflict('mine')} className="btn btn--outline">
            自分の内容で保存
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
