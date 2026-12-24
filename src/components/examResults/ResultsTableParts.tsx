import type { ReactNode } from 'react';
import { SortIcon } from '../layout/icons';
import { pinStyle } from './pinnedColumns';

// The sortable column header of the exam results and the practice stats tables.
export function SortHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  title,
  align = 'start',
  pin,
  wrap = false,
  children,
}: {
  label: string;
  sortKey: K;
  sort: { key: K; dir: 'asc' | 'desc' } | null;
  onSort: (key: K) => void;
  // The full name when `label` is cut short.
  title?: string;
  // 'end' for a column of numbers.
  align?: 'start' | 'end';
  // Keeps the column in view (.data-table__pin): its offset from the left.
  pin?: string;
  // A title: up to two lines instead of being cut short.
  wrap?: boolean;
  // Under the button (a badge, a link).
  children?: ReactNode;
}) {
  const activeDir = sort?.key === sortKey ? sort.dir : null;
  const ariaSort = activeDir === 'asc' ? 'ascending' : activeDir === 'desc' ? 'descending' : 'none';
  return (
    <th scope="col" aria-sort={ariaSort} className={`whitespace-nowrap px-3 py-2 ${align === 'end' ? 'text-right' : 'text-left'} ${pin === undefined ? '' : 'data-table__pin'}`}
      style={pinStyle(pin)}
      title={title}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 font-bold hover:text-default ${activeDir ? 'text-default' : ''}`}
        aria-label={`${title ?? label}で並べ替え`}
      >
        {wrap ? <span className={`data-table__title ${align === 'end' ? 'text-right' : 'text-left'}`}>{label}</span> : label}
        <SortIcon dir={activeDir} />
      </button>
      {children}
    </th>
  );
}
