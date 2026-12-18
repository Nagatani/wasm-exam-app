import type { StudentResultRow } from '../../types/exam';
import { activityAttention } from '../../lib/activityTracker';

// ExamResultsPage's table sorting.

export type SortKey = 'studentNumber' | 'displayName' | 'totalScore' | 'elapsedSeconds' | 'lastSubmittedAt' | 'activity';
export type SortState = { key: SortKey; dir: 'asc' | 'desc' };

// Sort key -> comparable value. Numbers/strings sort naturally; null always
// sinks to the bottom regardless of direction (handled by the caller).
export function sortValue(key: SortKey, r: StudentResultRow): string | number | null {
  switch (key) {
    case 'studentNumber':
      return r.studentNumber;
    case 'displayName':
      return r.displayName;
    case 'totalScore':
      return r.totalScore;
    case 'elapsedSeconds':
      return r.elapsedSeconds;
    case 'lastSubmittedAt':
      return r.lastSubmittedAt ? Date.parse(r.lastSubmittedAt) : null;
    case 'activity':
      return activityAttention(r.activity);
  }
}

// Score/time/date columns are most useful highest-first; name columns A→Z.
export function defaultDir(key: SortKey): 'asc' | 'desc' {
  return key === 'studentNumber' || key === 'displayName' ? 'asc' : 'desc';
}
