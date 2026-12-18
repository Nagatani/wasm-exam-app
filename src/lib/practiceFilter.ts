// The student dashboard's practice-set filter. Pure, for unit tests.
export type PracticeFilter = 'all' | 'todo' | 'doing' | 'done';

export const PRACTICE_FILTER_OPTIONS: ReadonlyArray<readonly [PracticeFilter, string]> = [
  ['all', 'すべて'],
  ['todo', '未着手'],
  ['doing', '挑戦中'],
  ['done', '完了'],
];

interface PracticeProgress {
  taskCount: number;
  solvedTaskCount: number;
  submissionCount: number;
}

export function practiceState(p: PracticeProgress): Exclude<PracticeFilter, 'all'> {
  if (p.taskCount > 0 && p.solvedTaskCount >= p.taskCount) return 'done';
  if (p.submissionCount > 0) return 'doing';
  return 'todo';
}

export function filterPractice<T extends PracticeProgress>(sets: readonly T[], filter: PracticeFilter): T[] {
  return filter === 'all' ? [...sets] : sets.filter((p) => practiceState(p) === filter);
}
