// The sortable column header of the exam results and the practice stats tables.
export function SortHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  title,
}: {
  label: string;
  sortKey: K;
  sort: { key: K; dir: 'asc' | 'desc' } | null;
  onSort: (key: K) => void;
  // The full name when `label` is cut short.
  title?: string;
}) {
  const activeDir = sort?.key === sortKey ? sort.dir : null;
  const ariaSort = activeDir === 'asc' ? 'ascending' : activeDir === 'desc' ? 'descending' : 'none';
  return (
    <th scope="col" aria-sort={ariaSort} className="whitespace-nowrap px-3 py-2 text-left" title={title}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="flex items-center gap-1 font-bold hover:text-default"
        aria-label={`${title ?? label}で並べ替え`}
      >
        {label}
        <span className="text-xs" aria-hidden="true">
          {activeDir === 'asc' ? '▲' : activeDir === 'desc' ? '▼' : '↕\uFE0E'}
        </span>
      </button>
    </th>
  );
}
