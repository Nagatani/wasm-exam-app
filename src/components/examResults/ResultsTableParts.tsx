import type { SortKey, SortState } from './sorting';

// Small building blocks of ExamResultsPage's summary and table header.
export function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-mp-border bg-mp-surface p-3">
      <p className="text-xs text-mp-muted">{label}</p>
      <p className="mt-1 text-lg font-bold">{value}</p>
    </div>
  );
}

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
        className="flex items-center gap-1 font-bold hover:text-mp-fg"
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
