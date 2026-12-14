import type { SortKey, SortState } from './sorting';

// The sortable column header of ExamResultsPage's table.
export function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
}: {
  label: string;
  sortKey: SortKey;
  sort: SortState | null;
  onSort: (key: SortKey) => void;
}) {
  const activeDir = sort?.key === sortKey ? sort.dir : null;
  const ariaSort = activeDir === 'asc' ? 'ascending' : activeDir === 'desc' ? 'descending' : 'none';
  return (
    <th scope="col" aria-sort={ariaSort} className="whitespace-nowrap px-3 py-2 text-left">
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="flex items-center gap-1 font-bold hover:text-default"
        aria-label={`${label}で並べ替え`}
      >
        {label}
        <span className="text-xs" aria-hidden="true">
          {activeDir === 'asc' ? '▲' : activeDir === 'desc' ? '▼' : '↕'}
        </span>
      </button>
    </th>
  );
}

// Inline number input for a per-student setting, saved on blur / Enter.
