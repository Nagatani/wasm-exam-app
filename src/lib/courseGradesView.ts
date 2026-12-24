import type { CourseGradeCell, CourseGradeItem, CourseGradeRow } from '../types/course';
import { matchesText } from './examResultsView.ts';

// What 成績一覧 (CourseGradesPage) and a student's record show of a cell.

export type GradeSortKey = 'studentNumber' | 'displayName' | 'missingCount' | `item:${string}`;

export function isGradeSortKey(key: string): key is GradeSortKey {
  return ['studentNumber', 'displayName', 'missingCount'].includes(key) || key.startsWith('item:');
}

/** An exam's points or a practice set's solved tasks as a share of all, in %; null without one. */
export function cellRate(item: CourseGradeItem, cell: CourseGradeCell): number | null {
  const [value, of] = item.mode === 'EXAM' ? [cell.score, item.totalPoints] : [cell.solved, item.taskCount];
  if (value === null || of === 0 || (item.mode === 'PRACTICE' && cell.state === 'NOT_STARTED')) return null;
  return Math.round((value / of) * 1000) / 10;
}

export function gradeSortValue(key: GradeSortKey, row: CourseGradeRow, items: CourseGradeItem[]): string | number | null {
  if (key === 'studentNumber' || key === 'displayName' || key === 'missingCount') return row[key];
  const i = items.findIndex((item) => `item:${item.id}` === key);
  return i < 0 ? null : cellRate(items[i], row.cells[i]);
}

export function filterGradeRows(rows: CourseGradeRow[], query: string, missingOnly: boolean): CourseGradeRow[] {
  return rows.filter((r) => matchesText(r, query) && (!missingOnly || r.missingCount > 0));
}

/** Why a cell shows no figure, or what is going on besides it; null = nothing to say. */
export function cellNote(item: CourseGradeItem, cell: CourseGradeCell): string | null {
  switch (cell.state) {
    case 'IN_PROGRESS':
      return '受験中';
    case 'GRADING':
      return '採点中';
    case 'NOT_STARTED':
      return item.notYetOpen ? '開始前' : item.mode === 'EXAM' ? '未受験' : '未着手';
    case 'SUBMITTED':
      return null;
  }
}

/** What may still change an item's scores, in words; none when they are final. */
export function unsettledReasons(item: Pick<CourseGradeItem, 'staleCount' | 'pendingClaims' | 'gradingCount'>): string[] {
  return [
    item.gradingCount > 0 && `採点中 ${item.gradingCount}件`,
    item.staleCount > 0 && `設定の変更後に再採点していない提出 ${item.staleCount}件`,
    item.pendingClaims > 0 && `未対応の申告 ${item.pendingClaims}件`,
  ].filter((reason) => reason !== false);
}
