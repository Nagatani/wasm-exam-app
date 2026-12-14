import { useEffect, useRef, useState } from 'react';

// Open/close state of a click-to-open popover (HelpPopover, the boundary-value
// checklist): an outside click closes it, Escape closes it and returns focus
// to the trigger button — same conventions as ConfirmDialog / UserDrawer.
// Attach `containerRef` to the element holding both the trigger and the
// popup, and `triggerRef` to the trigger.
export function usePopover<T extends HTMLElement>() {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<T>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return { open, setOpen, containerRef, triggerRef };
}
