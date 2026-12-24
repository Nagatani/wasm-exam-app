import { useRef, useState } from 'react';
import { useDialogFocus } from '../../hooks/useDialogFocus';

export interface IssuedPassword {
  studentNumber: string;
  displayName: string;
  initialPassword: string;
}

/** The new initial password after a パスワード再発行, wherever it was done. */
export function IssuedPasswordDialog({ issued, onClose }: { issued: IssuedPassword; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(true, dialogRef, onClose, closeRef);
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');

  async function copy() {
    try {
      await navigator.clipboard.writeText(issued.initialPassword);
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  }

  return (
    <div className="dialog-backdrop">
      {/* No click-outside: the password would be gone by a slip. */}
      <div className="absolute inset-0 bg-scrim" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="issued-password-title"
        className="card relative w-full max-w-sm shadow-xl"
      >
        <h2 id="issued-password-title" className="mb-2 text-sm font-bold">
          初期パスワードを再発行しました
        </h2>
        <p className="text-sm">
          {issued.studentNumber} {issued.displayName}
        </p>
        <p className="mt-2 mb-3 flex flex-wrap items-center gap-2">
          <code className="well px-3 py-1 font-mono text-lg font-bold tracking-wider">{issued.initialPassword}</code>
          <button type="button" onClick={() => void copy()} className="btn btn--sm">
            コピー
          </button>
          <span role="status" className="text-xs text-muted">
            {copied === 'yes' ? 'コピーしました' : copied === 'failed' ? 'コピーできませんでした。選択してコピーしてください。' : ''}
          </span>
        </p>
        <p className="mb-4 text-xs text-muted">
          本人に伝えてください。次のログインで、パスワードの変更を求められます。前のパスワードは使えなくなり、ログイン中の端末はログアウトされ、ログイン失敗によるロックも解除されました。
        </p>
        <div className="flex justify-end">
          <button ref={closeRef} type="button" onClick={onClose} className="btn btn--primary">
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}
