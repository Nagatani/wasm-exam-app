import type { CourseGradeCell, CourseGradeItem, CourseGradeRow } from '../types/course';
import type { SignalGroup } from '../../shared/attemptSignals.js';
import { hasSignal } from './attemptSignalsView.ts';
import { matchesText } from './examResultsView.ts';

// What 成績一覧 (CourseGradesPage) and a student's record show of a cell.

const ROW_KEYS = ['studentNumber', 'displayName', 'missingCount', 'checkCount', 'supportCount'] as const;
export type GradeSortKey = (typeof ROW_KEYS)[number] | `item:${string}`;

export function isGradeSortKey(key: string): key is GradeSortKey {
  return ROW_KEYS.some((k) => k === key) || key.startsWith('item:');
}

/** An exam's points or a practice set's solved tasks as a share of all, in %; null without one. */
export function cellRate(item: CourseGradeItem, cell: CourseGradeCell): number | null {
  const [value, of] = item.mode === 'EXAM' ? [cell.score, item.totalPoints] : [cell.solved, item.taskCount];
  if (value === null || of === 0 || (item.mode === 'PRACTICE' && cell.state === 'NOT_STARTED')) return null;
  return Math.round((value / of) * 1000) / 10;
}

export function gradeSortValue(key: GradeSortKey, row: CourseGradeRow, items: CourseGradeItem[]): string | number | null {
  const own = ROW_KEYS.find((k) => k === key);
  if (own) return row[own];
  const i = items.findIndex((item) => `item:${item.id}` === key);
  return i < 0 ? null : cellRate(items[i], row.cells[i]);
}

/** 「得点率が under % 未満の試験が count 件以上」, or the same of practice sets' solved tasks. */
export interface LowFilter {
  under: number;
  count: number;
}

export interface GradeFilters {
  query: string;
  missingOnly: boolean;
  lowExam: LowFilter | null;
  lowPractice: LowFilter | null;
}

/** `60x2` in the page's URL; null when it isn't one. */
export function lowFilterFromParam(param: string | null): LowFilter | null {
  const m = /^(\d{1,3})x(\d{1,3})$/.exec(param ?? '');
  if (!m) return null;
  const [under, count] = [Number(m[1]), Number(m[2])];
  return under >= 1 && under <= 100 && count >= 1 ? { under, count } : null;
}

export const lowFilterToParam = (f: LowFilter | null) => (f ? `${f.under}x${f.count}` : '');

/** Whether the cell is one the chosen filters look for. What wasn't taken isn't low: 未提出 counts that. */
export function isLowCell(item: CourseGradeItem, cell: CourseGradeCell, f: Pick<GradeFilters, 'lowExam' | 'lowPractice'>): boolean {
  const low = item.mode === 'EXAM' ? f.lowExam : f.lowPractice;
  const rate = cellRate(item, cell);
  return low !== null && rate !== null && rate < low.under;
}

export function filterGradeRows(rows: CourseGradeRow[], items: CourseGradeItem[], f: GradeFilters): CourseGradeRow[] {
  const lowCount = (row: CourseGradeRow, mode: CourseGradeItem['mode']) =>
    items.filter((item, i) => item.mode === mode && isLowCell(item, row.cells[i], f)).length;
  return rows.filter(
    (r) =>
      matchesText(r, f.query) &&
      (!f.missingOnly || r.missingCount > 0) &&
      (!f.lowExam || lowCount(r, 'EXAM') >= f.lowExam.count) &&
      (!f.lowPractice || lowCount(r, 'PRACTICE') >= f.lowPractice.count),
  );
}

/** Of a student's marked items (checkCount / supportCount), how many are practice sets. */
export function markedSets(row: CourseGradeRow, items: CourseGradeItem[], group: SignalGroup): number {
  return items.filter((item, i) => item.mode === 'PRACTICE' && hasSignal(row.cells[i].signals, group)).length;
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
