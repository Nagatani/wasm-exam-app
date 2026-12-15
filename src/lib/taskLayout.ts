// Widths of the student task pages' three columns (statement | editor |
// results), adjustable by dragging the dividers between them and kept per
// browser. Left and right are percentages of the row; the editor takes the
// rest. Only applies at the md breakpoint and up (columns stack below it).

export interface TaskLayout {
  left: number;
  right: number;
}

export const DEFAULT_TASK_LAYOUT: TaskLayout = { left: 100 / 3, right: 100 / 3 };
export const SIDE_MIN = 15;
export const SIDE_MAX = 50;
export const CENTER_MIN = 25;

const STORAGE_KEY = 'wasm-exam-task-layout';

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}

// Keeps both side columns within [SIDE_MIN, SIDE_MAX] and leaves the editor
// at least CENTER_MIN. `changed` says which side was just moved: that side
// yields when the two together would squeeze the editor.
export function clampLayout(layout: TaskLayout, changed: 'left' | 'right' = 'left'): TaskLayout {
  let left = clamp(Number.isFinite(layout.left) ? layout.left : DEFAULT_TASK_LAYOUT.left, SIDE_MIN, SIDE_MAX);
  let right = clamp(Number.isFinite(layout.right) ? layout.right : DEFAULT_TASK_LAYOUT.right, SIDE_MIN, SIDE_MAX);
  const maxSides = 100 - CENTER_MIN;
  if (left + right > maxSides) {
    if (changed === 'left') left = maxSides - right;
    else right = maxSides - left;
  }
  return { left, right };
}

export function parseTaskLayout(raw: string | null): TaskLayout {
  if (!raw) return { ...DEFAULT_TASK_LAYOUT };
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return { ...DEFAULT_TASK_LAYOUT };
    const { left, right } = v as Record<string, unknown>;
    if (typeof left !== 'number' || typeof right !== 'number') return { ...DEFAULT_TASK_LAYOUT };
    return clampLayout({ left, right });
  } catch {
    return { ...DEFAULT_TASK_LAYOUT };
  }
}

export function loadTaskLayout(): TaskLayout {
  try {
    return parseTaskLayout(localStorage.getItem(STORAGE_KEY));
  } catch {
    return { ...DEFAULT_TASK_LAYOUT };
  }
}

export function saveTaskLayout(layout: TaskLayout): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // Not persisted; the layout still applies until the page is left.
  }
}

// Which side columns are shown (問題文 / 実行結果), toggled from the editor's
// toolbar so a student can give the editor the whole row. Kept per browser.
export interface TaskPanels {
  left: boolean;
  right: boolean;
}

export const DEFAULT_TASK_PANELS: TaskPanels = { left: true, right: true };

const PANELS_STORAGE_KEY = 'wasm-exam-task-panels';

export function parseTaskPanels(raw: string | null): TaskPanels {
  if (!raw) return { ...DEFAULT_TASK_PANELS };
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return { ...DEFAULT_TASK_PANELS };
    const { left, right } = v as Record<string, unknown>;
    return {
      left: typeof left === 'boolean' ? left : true,
      right: typeof right === 'boolean' ? right : true,
    };
  } catch {
    return { ...DEFAULT_TASK_PANELS };
  }
}

export function loadTaskPanels(): TaskPanels {
  try {
    return parseTaskPanels(localStorage.getItem(PANELS_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_TASK_PANELS };
  }
}

export function saveTaskPanels(panels: TaskPanels): void {
  try {
    localStorage.setItem(PANELS_STORAGE_KEY, JSON.stringify(panels));
  } catch {
    // Not persisted; the choice still applies until the page is left.
  }
}
