import { SIGNAL_LIMITS } from '../../shared/attemptSignals.js';

// "つまずき" in the teacher's 演習の状況 (PracticeStatsPage): a task a student
// has submitted at least STRUGGLE_MIN_SUBMISSIONS times without ever getting
// AC. A prompt for the teacher/TA to check in — not a grade, and computed
// only from data the page already has.

export const STRUGGLE_MIN_SUBMISSIONS = SIGNAL_LIMITS.stuckSubmissions;

interface CellLike {
  taskId: string;
  submissionCount: number;
  solved: boolean;
}

export function isStruggling(cell: CellLike, minSubmissions = STRUGGLE_MIN_SUBMISSIONS): boolean {
  return !cell.solved && cell.submissionCount >= minSubmissions;
}

export function strugglingTaskIds(cells: CellLike[], minSubmissions = STRUGGLE_MIN_SUBMISSIONS): string[] {
  return cells.filter((c) => isStruggling(c, minSubmissions)).map((c) => c.taskId);
}
