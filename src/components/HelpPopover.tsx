import { useId, useLayoutEffect, useRef } from 'react';
import { usePopover } from '../hooks/usePopover';

/**
 * A small "?" button next to a form label that reveals a short explanation
 * in a popup on click — for setting items whose meaning/caveats don't fit as
 * permanently-visible caption text (e.g. `<p className="text-xs">` blocks
 * elsewhere in this app) without cluttering the form. Complements, doesn't
 * replace, that existing pattern: use HelpPopover for the "more detail if
 * you want it" case, plain caption text for anything every teacher should
 * see regardless of whether they click.
 *
 * Click-to-open/close (not hover) so it works the same on touch as desktop.
 * Closes on an outside click, focus leaving the container, or Escape
 * (restoring focus to the trigger button), same conventions as ConfirmDialog /
 * UserDrawer.
 *
 * Opens below the button, starting at its left edge; when that would cross
 * the viewport's edge it is moved back inside (and above the button when
 * there's more room there), so a "?" near the right edge isn't cut off.
 */
/** Kept between the popover and the viewport's edges (px). */
const VIEWPORT_MARGIN = 8;

export function HelpPopover({ text, label = '説明を表示' }: { text: string; label?: string }) {
  const { open, setOpen, containerRef, triggerRef } = usePopover<HTMLSpanElement>();
  const id = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);

  // Measured before paint, from the default placement, then nudged inside the
  // viewport. Written to the element's style directly: the position depends
  // only on the layout, never on React state.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    const rect = panel.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    let dx = 0;
    if (rect.right > viewportWidth - VIEWPORT_MARGIN) dx = viewportWidth - VIEWPORT_MARGIN - rect.right;
    if (rect.left + dx < VIEWPORT_MARGIN) dx = VIEWPORT_MARGIN - rect.left;
    panel.style.left = `${dx}px`;
    const anchorTop = rect.top - panel.offsetTop; // the container's top edge
    const spaceAbove = anchorTop - VIEWPORT_MARGIN;
    if (rect.bottom > viewportHeight - VIEWPORT_MARGIN && spaceAbove > viewportHeight - rect.top) {
      panel.style.top = 'auto';
      panel.style.bottom = '100%';
      panel.style.marginTop = '0';
      panel.style.marginBottom = '0.25rem';
    }
  }, [open]);

  return (
    <span
      ref={containerRef}
      className="relative inline-block"
      onBlur={(e) => {
        if (open && !containerRef.current?.contains(e.relatedTarget as Node | null)) {
          setOpen(false);
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded-full border border-default text-xs leading-none text-muted hover:border-accent hover:text-accent"
      >
        ?
      </button>
      {open && (
        <div
          id={id}
          role="region"
          aria-label={label}
          ref={panelRef}
          className="card card--compact absolute left-0 top-full z-20 mt-1 w-72 whitespace-pre-wrap text-xs text-default shadow-xl"
          style={{ maxWidth: `calc(100vw - ${2 * VIEWPORT_MARGIN}px)` }}
        >
          {text}
        </div>
      )}
    </span>
  );
}
