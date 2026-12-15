import type { TaskPanels } from '../lib/taskLayout';
import { PanelLeftIcon, PanelRightIcon } from './layout/icons';

// The editor toolbar's two buttons that show / hide the task page's side
// columns (hooks/useTaskLayout). Toggle buttons: the name stays the same and
// aria-pressed says whether the column is shown.
export function TaskColumnToggles({
  panels,
  onToggle,
  leftLabel = '問題文',
  rightLabel = '実行結果',
}: {
  panels: TaskPanels;
  onToggle: (side: keyof TaskPanels) => void;
  leftLabel?: string;
  rightLabel?: string;
}) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label="列の表示">
      <button
        type="button"
        aria-pressed={panels.left}
        aria-label={`${leftLabel}の列を表示`}
        title={panels.left ? `${leftLabel}を隠す` : `${leftLabel}を表示`}
        onClick={() => onToggle('left')}
        className="icon-btn icon-btn--boxed"
      >
        <PanelLeftIcon filled={panels.left} />
      </button>
      <button
        type="button"
        aria-pressed={panels.right}
        aria-label={`${rightLabel}の列を表示`}
        title={panels.right ? `${rightLabel}を隠す` : `${rightLabel}を表示`}
        onClick={() => onToggle('right')}
        className="icon-btn icon-btn--boxed"
      >
        <PanelRightIcon filled={panels.right} />
      </button>
    </div>
  );
}
