import { useRef, type ReactNode } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  // A choice that belongs to the decision, below the message.
  children?: ReactNode;
  confirmLabel?: string;
  // While what `children` asks for is missing.
  confirmDisabled?: boolean;
  // 'primary' for a decision that destroys nothing.
  tone?: 'danger' | 'primary';
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Centered confirmation modal for irreversible actions (delete exam/task/
 * course, 差し戻し, final submit) — replaces the browser's native
 * window.confirm() for those specifically, so the moment that most needs
 * clarity doesn't jump out to an unstyled OS dialog. Follows the same
 * backdrop + role="dialog" + focus + Escape pattern as UserDrawer /
 * TaskBankPicker; unlike those it's a small centered box, not a drawer, since
 * there's no content to browse — just a decision to make.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  children,
  confirmLabel = '実行する',
  confirmDisabled = false,
  cancelLabel = 'キャンセル',
  tone = 'danger',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  useDialogFocus(open, dialogRef, onCancel, cancelButtonRef);

  if (!open) return null;

  return (
    <div className="dialog-backdrop">
      <button
        type="button"
        tabIndex={-1}
        aria-label="キャンセル"
        onClick={onCancel}
        className="absolute inset-0 bg-scrim"
      />
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-message"
        className="card relative w-full max-w-sm shadow-xl"
      >
        <h2 id="confirm-dialog-title" className="mb-2 text-sm font-bold text-default">
          {title}
        </h2>
        <p id="confirm-dialog-message" className="mb-4 text-sm text-muted">
          {message}
        </p>
        {children}
        <div className="flex items-center justify-end gap-2">
          <button
            ref={cancelButtonRef}
            type="button"
            onClick={onCancel}
            className="btn btn--sunken font-normal"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={confirmDisabled}
            className={`btn ${tone === 'danger' ? 'btn--danger-solid' : 'btn--primary'}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
