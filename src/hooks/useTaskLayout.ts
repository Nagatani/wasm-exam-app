import { useCallback, useRef, useState, type CSSProperties } from 'react';
import {
  clampLayout,
  DEFAULT_TASK_LAYOUT,
  loadTaskLayout,
  saveTaskLayout,
  type TaskLayout,
} from '../lib/taskLayout';

// Column widths for the student task pages (lib/taskLayout). `mainRef` goes on
// the row container, `style` on it too (CSS variables read by the columns'
// md:w-(--task-col-*) classes), and each ColumnDivider gets `update`/`reset`.
export function useTaskLayout() {
  const [layout, setLayout] = useState<TaskLayout>(loadTaskLayout);
  const mainRef = useRef<HTMLElement | null>(null);

  const update = useCallback((next: TaskLayout, changed: 'left' | 'right') => {
    const clamped = clampLayout(next, changed);
    setLayout(clamped);
    saveTaskLayout(clamped);
  }, []);

  const reset = useCallback(() => {
    setLayout({ ...DEFAULT_TASK_LAYOUT });
    saveTaskLayout({ ...DEFAULT_TASK_LAYOUT });
  }, []);

  const style = {
    '--task-col-left': `${layout.left}%`,
    '--task-col-right': `${layout.right}%`,
  } as CSSProperties;

  return { layout, mainRef, style, update, reset };
}
