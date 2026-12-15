import { useCallback, useRef, useState, type CSSProperties } from 'react';
import {
  clampLayout,
  DEFAULT_TASK_LAYOUT,
  loadTaskLayout,
  loadTaskPanels,
  saveTaskLayout,
  saveTaskPanels,
  type TaskLayout,
  type TaskPanels,
} from '../lib/taskLayout';

// Column widths and visibility for the student task pages (lib/taskLayout).
// `mainRef` goes on the row container, `style` on it too (CSS variables read
// by the columns' md:w-(--task-col-*) classes), and each ColumnDivider gets
// `update`/`reset`. `panels` says which side columns are shown;
// TaskColumnToggles flips them, and `showPanel` reopens one (a run opens the
// results column so its outcome is never hidden).
export function useTaskLayout() {
  const [layout, setLayout] = useState<TaskLayout>(loadTaskLayout);
  const [panels, setPanels] = useState<TaskPanels>(loadTaskPanels);
  const mainRef = useRef<HTMLElement | null>(null);

  const togglePanel = useCallback((side: keyof TaskPanels) => {
    setPanels((prev) => {
      const next = { ...prev, [side]: !prev[side] };
      saveTaskPanels(next);
      return next;
    });
  }, []);

  const showPanel = useCallback((side: keyof TaskPanels) => {
    setPanels((prev) => {
      if (prev[side]) return prev;
      const next = { ...prev, [side]: true };
      saveTaskPanels(next);
      return next;
    });
  }, []);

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

  return { layout, mainRef, style, update, reset, panels, togglePanel, showPanel };
}
