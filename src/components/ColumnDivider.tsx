import type { KeyboardEvent, PointerEvent, RefObject } from 'react';
import type { TaskLayout } from '../lib/taskLayout';

// Draggable divider between two columns of a student task page
// (hooks/useTaskLayout). Drag with the mouse / pen / finger, or focus it and
// use ←/→ (Home resets); double-click resets to three equal columns. Hidden
// below md, where the columns stack.

interface ColumnDividerProps {
  side: 'left' | 'right'; // which side column this divider resizes
  label: string;
  layout: TaskLayout;
  containerRef: RefObject<HTMLElement | null>;
  onChange: (layout: TaskLayout, changed: 'left' | 'right') => void;
  onReset: () => void;
}

const KEY_STEP = 2; // percent per arrow key press

export function ColumnDivider({ side, label, layout, containerRef, onChange, onReset }: ColumnDividerProps) {
  const value = layout[side];

  function setFromPointer(clientX: number) {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const percent =
      side === 'left'
        ? ((clientX - rect.left) / rect.width) * 100
        : ((rect.right - clientX) / rect.width) * 100;
    onChange({ ...layout, [side]: percent }, side);
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    e.preventDefault(); // no text selection while dragging
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    setFromPointer(e.clientX);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    // Moving the divider right widens the left column / narrows the right one.
    const direction = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (direction !== 0) {
      e.preventDefault();
      const delta = side === 'left' ? direction * KEY_STEP : -direction * KEY_STEP;
      onChange({ ...layout, [side]: value + delta }, side);
    } else if (e.key === 'Home') {
      e.preventDefault();
      onReset();
    }
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={15}
      aria-valuemax={50}
      tabIndex={0}
      title="ドラッグで幅を変更（ダブルクリックで元に戻す）"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onDoubleClick={onReset}
      onKeyDown={handleKeyDown}
      className="group hidden w-4 shrink-0 cursor-col-resize touch-none items-stretch justify-center outline-none md:flex"
    >
      <div className="my-2 w-1 rounded bg-mp-border transition-colors group-hover:bg-mp-cyan group-focus-visible:bg-mp-cyan" />
    </div>
  );
}
