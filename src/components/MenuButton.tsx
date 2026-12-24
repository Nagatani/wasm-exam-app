import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { usePopover } from '../hooks/usePopover';

export interface MenuItem {
  label: string;
  description?: string;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
}

const GAP_PX = 4;
const EDGE_PX = 8;

// Beside its button, inside the window: below, or above where there is more room.
function place(popup: HTMLElement, trigger: HTMLElement, align: 'start' | 'end') {
  const button = trigger.getBoundingClientRect();
  popup.style.maxHeight = '';
  const { width, height } = popup.getBoundingClientRect();
  const below = window.innerHeight - button.bottom - GAP_PX - EDGE_PX;
  const above = button.top - GAP_PX - EDGE_PX;
  const up = height > below && above > below;
  const shown = Math.min(height, Math.max(up ? above : below, 0));
  const left = align === 'end' ? button.right - width : button.left;
  popup.style.maxHeight = `${shown}px`;
  popup.style.top = `${up ? button.top - GAP_PX - shown : button.bottom + GAP_PX}px`;
  popup.style.left = `${Math.max(EDGE_PX, Math.min(left, document.documentElement.clientWidth - width - EDGE_PX))}px`;
}

/**
 * A button that opens a small menu of actions (WAI-ARIA menu button): the
 * "+ 新規作成 ▾" button of a list, or the "…" button of a row that holds
 * its less-used actions. Arrow keys / Home / End move between items, Escape
 * or a click outside closes it and returns focus to the button. The menu is in
 * the browser's top layer, so a scrolling table around the button doesn't cut
 * it off.
 */
export function MenuButton({
  label,
  ariaLabel,
  items,
  className = 'btn',
  align = 'end',
}: {
  label: ReactNode;
  // Required when `label` isn't text (the "…" button).
  ariaLabel?: string;
  items: MenuItem[];
  className?: string;
  align?: 'start' | 'end';
}) {
  const { open, setOpen, containerRef, triggerRef } = usePopover<HTMLDivElement>();
  const menuRef = useRef<HTMLDivElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    const popup = menuRef.current;
    const trigger = triggerRef.current;
    if (!open || !popup || !trigger) return;
    popup.showPopover?.();
    const follow = () => place(popup, trigger, align);
    follow();
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => {
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
    };
  }, [open, align, triggerRef]);

  useEffect(() => {
    if (open) menuItems()[0]?.focus({ preventScroll: true });
  }, [open]);

  function menuItems(): HTMLButtonElement[] {
    return [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
  }

  function onMenuKeyDown(e: React.KeyboardEvent) {
    const list = menuItems();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | null = null;
    if (e.key === 'ArrowDown') next = (at + 1) % list.length;
    else if (e.key === 'ArrowUp') next = (at - 1 + list.length) % list.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = list.length - 1;
    else if (e.key === 'Tab') setOpen(false);
    if (next !== null) {
      e.preventDefault();
      list[next]?.focus();
    }
  }

  return (
    <div ref={containerRef} className="menu">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        className={className}
      >
        {label}
      </button>
      {open && (
        <div
          ref={menuRef}
          id={id}
          role="menu"
          popover="manual"
          aria-label={ariaLabel ?? (typeof label === 'string' ? label : undefined)}
          onKeyDown={onMenuKeyDown}
          className="menu__popup"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus();
                item.onSelect();
              }}
              className={`menu__item${item.danger ? ' menu__item--danger' : ''}`}
            >
              <span className="menu__label">{item.label}</span>
              {item.description && <span className="menu__description">{item.description}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
