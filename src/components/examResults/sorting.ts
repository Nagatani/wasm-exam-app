import type { StudentResultRow } from '../../types/exam';
import { signalSortValue } from '../../lib/attemptSignalsView.ts';
import { activityAttention } from '../../lib/activityTracker.ts';

// ExamResultsPage's table sorting.

export type SortKey =
  | 'studentNumber'
  | 'displayName'
  | 'totalScore'
  | 'attemptCount'
  | 'elapsedSeconds'
  | 'lastSubmittedAt'
  | 'activity'
  | 'signals'
  | `task:${string}`;
export type SortState = { key: SortKey; dir: 'asc' | 'desc' };

// Sort key -> comparable value. Numbers/strings sort naturally; null always
// sinks to the bottom regardless of direction (handled by the caller).
export function sortValue(key: SortKey, r: StudentResultRow): string | number | null {
  if (key.startsWith('task:')) {
    const cell = r.results.find((c) => c.taskId === key.slice('task:'.length));
    return cell?.status ? cell.score : null;
  }
  switch (key) {
    case 'attemptCount':
      return r.attemptCount;
    case 'studentNumber':
      return r.studentNumber;
    case 'displayName':
      return r.displayName;
    case 'totalScore':
      // Never taken isn't 0 points: last, like every row without the value.
      return r.lastSubmittedAt ? r.totalScore : null;
    case 'elapsedSeconds':
      return r.elapsedSeconds;
    case 'lastSubmittedAt':
      return r.lastSubmittedAt ? Date.parse(r.lastSubmittedAt) : null;
    case 'activity':
      return activityAttention(r.activity);
    case 'signals':
      return signalSortValue(r.signals);
    default:
      return null;
  }
}

// Score/time/date columns are most useful highest-first; name columns A→Z.
export function defaultDir(key: SortKey): 'asc' | 'desc' {
  return key === 'studentNumber' || key === 'displayName' ? 'asc' : 'desc';
}

/** The rows in `sort`'s order; a row without the value comes last either way. */
export function sortRows<T>(rows: T[], value: (row: T) => string | number | null, dir: 'asc' | 'desc'): T[] {
  return [...rows].sort((a, b) => {
    const av = value(a);
    const bv = value(b);
    if (av === null && bv === null) return 0;
    if (av === null) return 1;
    if (bv === null) return -1;
    const cmp = typeof av === 'string' ? av.localeCompare(String(bv), 'ja') : av - Number(bv);
    return dir === 'asc' ? cmp : -cmp;
  });
}

/** `key.dir` in the page's URL, so a reload keeps the order. */
export function sortToParam(sort: { key: string; dir: 'asc' | 'desc' } | null): string {
  return sort ? `${sort.key}.${sort.dir}` : '';
}

export function sortFromParam<K extends string>(
  param: string | null,
  isKey: (key: string) => key is K,
): { key: K; dir: 'asc' | 'desc' } | null {
  const m = /^(.+)\.(asc|desc)$/.exec(param ?? '');
  return m && isKey(m[1]) ? { key: m[1], dir: m[2] as 'asc' | 'desc' } : null;
}

const FIXED_KEYS = ['studentNumber', 'displayName', 'totalScore', 'attemptCount', 'elapsedSeconds', 'lastSubmittedAt', 'activity'];

export function isSortKey(key: string): key is SortKey {
  return FIXED_KEYS.includes(key) || key.startsWith('task:');
}
