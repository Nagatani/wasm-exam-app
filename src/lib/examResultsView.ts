import { normalizeSearch } from './searchText.ts';
import { SIGNALS, type SignalGroup, type SignalKind } from '../../shared/attemptSignals.js';
import { hasSignal, SIGNAL_GROUPS } from './attemptSignalsView.ts';
import type { ResultObjective, StudentResultRow, SubmissionOverallStatus } from '../types/exam';

// What 成績 (ExamResultsPage) and 提出の確認 (SubmissionReviewPage) show of the
// results: the filters, kept in the URL, and the figures of the overview.

export type StateFilter = 'all' | 'submitted' | 'in-progress' | 'grading' | 'not-started';
export type VerdictFilter = 'all' | SubmissionOverallStatus | 'not-ac' | 'none';

// 気になる点: any mark of a group, or one kind.
export type SignalFilter = 'all' | SignalGroup | SignalKind;

export interface ResultFilters {
  query: string;
  state: StateFilter;
  // '' = any task.
  taskId: string;
  verdict: VerdictFilter;
  uncommented: boolean;
  signal: SignalFilter;
}

const STATES: StateFilter[] = ['all', 'submitted', 'in-progress', 'grading', 'not-started'];
const SIGNAL_FILTERS: SignalFilter[] = ['all', ...SIGNAL_GROUPS, ...(Object.keys(SIGNALS) as SignalKind[])];
const VERDICTS: VerdictFilter[] = ['all', 'AC', 'not-ac', 'WA', 'CE', 'TLE', 'MLE', 'none'];

export const VERDICT_FILTER_LABEL: Record<VerdictFilter, string> = {
  all: 'すべての判定',
  AC: '✓ AC（正解）',
  'not-ac': '正解以外の提出',
  WA: '✗ WA（不正解）',
  CE: '⚠ CE（コンパイルエラー）',
  TLE: '⌛ TLE（時間超過）',
  MLE: '⌛ MLE（メモリ超過）',
  none: '未提出',
};

function oneOf<T extends string>(value: string | null, allowed: T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export function filtersFromParams(params: URLSearchParams): ResultFilters {
  return {
    query: params.get('q') ?? '',
    state: oneOf(params.get('state'), STATES, 'all'),
    taskId: params.get('task') ?? '',
    verdict: oneOf(params.get('verdict'), VERDICTS, 'all'),
    uncommented: params.get('uncommented') === '1',
    signal: oneOf(params.get('signal'), SIGNAL_FILTERS, 'all'),
  };
}

export function isFiltering(f: ResultFilters): boolean {
  return f.query.trim() !== '' || f.state !== 'all' || f.verdict !== 'all' || f.uncommented || f.signal !== 'all';
}

function matchesState(row: StudentResultRow, state: StateFilter): boolean {
  switch (state) {
    case 'all':
      return true;
    // Has a graded attempt, whatever a retake is doing now.
    case 'submitted':
      return row.lastSubmittedAt !== null;
    case 'in-progress':
      return row.state === 'IN_PROGRESS';
    case 'grading':
      return row.state === 'GRADING';
    case 'not-started':
      return row.state === 'NOT_STARTED';
  }
}

export function matchesText(row: { studentNumber: string; displayName: string }, query: string): boolean {
  const q = normalizeSearch(query);
  return normalizeSearch(row.studentNumber).includes(q) || normalizeSearch(row.displayName).includes(q);
}

export function filterStudents(rows: StudentResultRow[], f: ResultFilters): StudentResultRow[] {
  return rows.filter((row) => {
    if (!matchesText(row, f.query) || !matchesState(row, f.state)) return false;
    if (f.signal !== 'all' && !hasSignal(row.signals, f.signal)) return false;
    if (f.verdict === 'all' && !f.uncommented) return true;
    // One cell must meet every condition, not one each.
    return row.results.some((cell) => {
      if (f.taskId && cell.taskId !== f.taskId) return false;
      if (f.uncommented && (cell.status === null || cell.hasFeedback)) return false;
      switch (f.verdict) {
        case 'all':
          return true;
        // 未提出 within an attempt that was handed in.
        case 'none':
          return cell.status === null && row.lastSubmittedAt !== null;
        case 'not-ac':
          return cell.status !== null && cell.status !== 'AC';
        default:
          return cell.status === f.verdict;
      }
    });
  });
}

/** null for no values. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * How many scores fall in each tenth of the full marks: [0–9%, 10–19%, …,
 * 90–100%] (full marks belong to the last one).
 */
export function scoreDistribution(scores: number[], totalPoints: number): number[] {
  const bins = Array.from({ length: 10 }, () => 0);
  if (totalPoints <= 0) return bins;
  for (const score of scores) {
    bins[Math.max(0, Math.min(9, Math.floor((score * 10) / totalPoints)))] += 1;
  }
  return bins;
}

export const VERDICT_ORDER: SubmissionOverallStatus[] = ['AC', 'WA', 'CE', 'TLE', 'MLE'];

export interface TaskBreakdown {
  submitted: number;
  counts: Record<SubmissionOverallStatus, number>;
  // Of the submissions; null without one.
  averageScore: number | null;
  averageSeconds: number | null;
}

export function taskBreakdown(rows: StudentResultRow[], taskId: string): TaskBreakdown {
  const cells = rows.flatMap((r) => r.results.filter((c) => c.taskId === taskId && c.status !== null));
  const counts: TaskBreakdown['counts'] = { AC: 0, WA: 0, CE: 0, TLE: 0, MLE: 0 };
  for (const c of cells) counts[c.status!] += 1;
  const mean = (values: number[]) =>
    values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  return {
    submitted: cells.length,
    counts,
    averageScore: mean(cells.map((c) => c.score)),
    averageSeconds: mean(cells.flatMap((c) => c.timeSpentSeconds ?? [])),
  };
}

/** How a task went: of everyone who handed something in, the shares that solved it / of its points. */
export interface TaskFigure {
  order: number;
  objectiveId: string | null;
  // null without a submission.
  solvedRate: number | null;
  scoreRate: number | null;
}

/** Each objective with its tasks' numbers and the average of their figures. */
export function objectiveSummary(objectives: ResultObjective[], tasks: TaskFigure[]) {
  const mean = (values: (number | null)[]) => {
    const known = values.filter((v) => v !== null);
    return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
  };
  return objectives.map((o) => {
    const own = tasks.filter((t) => t.objectiveId === o.id);
    return {
      ...o,
      numbers: own.map((t) => t.order + 1),
      solvedRate: mean(own.map((t) => t.solvedRate)),
      scoreRate: mean(own.map((t) => t.scoreRate)),
    };
  });
}
