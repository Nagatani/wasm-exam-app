import { useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { CloseIcon } from './icons';

/**
 * An edge drawer: a modal panel that slides in from the left (navigation) or
 * the right (account), over a scrim. Closes on the scrim, the ✕, or Escape;
 * focus is trapped while open and returns to the trigger on close
 * (useDialogFocus).
 *
 * Always mounted, so the slide animates both ways; while closed, `inert`
 * takes every descendant out of the tab order and the accessibility tree.
 * Rendered into <body> so no ancestor's stacking context or overflow clips it.
 */
export function Drawer({
  open,
  onClose,
  side,
  label,
  header,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  side: 'left' | 'right';
  // The dialog's accessible name.
  label: string;
  // Shown left of the ✕ (a title, or the signed-in user).
  header: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(open, panelRef, onClose, closeButtonRef);

  return createPortal(
    <div inert={!open} aria-hidden={!open} className={`drawer drawer--${side}${open ? ' is-open' : ''}`}>
      <button
        type="button"
        tabIndex={-1}
        aria-label={`${label}を閉じる`}
        onClick={onClose}
        className="drawer__scrim"
      />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={label} className="drawer__panel">
        <div className="drawer__header">
          <div className="drawer__heading">{header}</div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="topbar-btn"
          >
            <CloseIcon />
          </button>
        </div>
        <div className="drawer__body">{children}</div>
        {footer && <div className="drawer__footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
