import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { StudentResultRow, StudentTaskCell } from '../types/exam.ts';
import { matchesText, objectiveSummary,
  filterStudents,
  filtersFromParams,
  isFiltering,
  median,
  scoreDistribution,
  taskBreakdown,
} from './examResultsView.ts';
import type { SignalKind } from '../../shared/attemptSignals.js';
import { signalCounts } from './attemptSignalsView.ts';
import { isSortKey, sortFromParam, sortRows, sortToParam, sortValue } from '../components/examResults/sorting.ts';

const cell = (taskId: string, status: StudentTaskCell['status'], over: Partial<StudentTaskCell> = {}): StudentTaskCell => ({
  taskId,
  status,
  score: status === 'AC' ? 10 : 0,
  submittedAt: null,
  keystrokeCount: null,
  pasteCount: null,
  pastedCharCount: null,
  timeSpentSeconds: null,
  hasFeedback: false,
  ...over,
});

const row = (studentNumber: string, over: Partial<StudentResultRow> = {}): StudentResultRow => ({
  id: studentNumber,
  studentNumber,
  displayName: `生徒 ${studentNumber}`,
  enrolled: true,
  state: 'SUBMITTED',
  inProgress: null,
  results: [],
  totalScore: 0,
  lastSubmittedAt: '2026-12-01T00:00:00.000Z',
  startedAt: null,
  elapsedSeconds: null,
  attemptCount: 1,
  extraMinutes: 0,
  extraAttempts: 0, lateClosesAt: null,
  grading: false,
  activity: null,
  devices: [],
  taskNumbers: null,
  gradedAttemptId: null,
  gradedAttemptNumber: null,
  signals: [],
  signalReview: null,
  ...over,
});

const rows = [
  row('s1', { results: [cell('a', 'AC'), cell('b', 'WA', { hasFeedback: true })] }),
  row('s2', { results: [cell('a', 'CE'), cell('b', null)], state: 'IN_PROGRESS' }),
  row('s3', { results: [cell('a', null), cell('b', null)], state: 'NOT_STARTED', lastSubmittedAt: null }),
];
const filter = (query: string) =>
  filterStudents(rows, filtersFromParams(new URLSearchParams(query))).map((r) => r.id);

describe('filterStudents', () => {
  it('reads the filters from the URL, ignoring values it does not know', () => {
    assert.deepEqual(filter(''), ['s1', 's2', 's3']);
    assert.deepEqual(filter('state=bogus&verdict=RE'), ['s1', 's2', 's3']);
    assert.equal(isFiltering(filtersFromParams(new URLSearchParams('task=a'))), false);
  });

  it('by where the attempt stands: a retake still counts as submitted', () => {
    assert.deepEqual(filter('state=submitted'), ['s1', 's2']);
    assert.deepEqual(filter('state=in-progress'), ['s2']);
    assert.deepEqual(filter('state=not-started'), ['s3']);
  });

  it('by a verdict, on one task or on any', () => {
    assert.deepEqual(filter('verdict=not-ac'), ['s1', 's2']);
    assert.deepEqual(filter('verdict=not-ac&task=a'), ['s2']);
    // 未提出 is about a handed-in attempt, not about who never took the exam.
    assert.deepEqual(filter('verdict=none'), ['s2']);
  });

  it('without a comment: the same submission must meet both conditions', () => {
    assert.deepEqual(filter('uncommented=1'), ['s1', 's2']);
    assert.deepEqual(filter('uncommented=1&verdict=WA'), []);
  });

  it('by a mark of a group or of one kind', () => {
    const mark = (kind: SignalKind, reviewed = false) => ({ kind, taskIds: [], detail: '', reviewed });
    const marked = [
      row('m1', { signals: [mark('LONG_LEAVE')] }),
      row('m2', { signals: [mark('LOW_SCORE'), mark('EXTERNAL_PASTE')] }),
      row('m3'),
      row('m4', { signals: [mark('LONG_LEAVE', true), mark('LOW_SCORE')] }),
    ];
    const ids = (query: string) =>
      filterStudents(marked, filtersFromParams(new URLSearchParams(query))).map((r) => r.id);
    assert.deepEqual(ids('signal=CHECK'), ['m1', 'm2']);
    assert.deepEqual(ids('signal=SUPPORT'), ['m2', 'm4']);
    assert.deepEqual(ids('signal=LONG_LEAVE'), ['m1']);
    assert.deepEqual(ids('signal=REVIEWED'), ['m4']);
    assert.deepEqual(ids('signal=bogus'), ['m1', 'm2', 'm3', 'm4']);
    assert.equal(isFiltering(filtersFromParams(new URLSearchParams('signal=CHECK'))), true);
    const counts = signalCounts(marked);
    assert.deepEqual([counts.CHECK, counts.SUPPORT, counts.EXTERNAL_PASTE, counts.STUCK, counts.REVIEWED], [2, 2, 1, 0, 1]);
  });

  it('by number or name', () => {
    assert.deepEqual(filter('q=S2'), ['s2']);
  });
});

describe('the overview figures', () => {
  it('median', () => {
    assert.equal(median([]), null);
    assert.equal(median([10, 2, 100]), 10);
    assert.equal(median([1, 2, 3, 10]), 2.5);
  });

  it('scoreDistribution puts full marks in the last tenth', () => {
    assert.deepEqual(scoreDistribution([0, 1, 5, 9, 10, 10], 10), [1, 1, 0, 0, 0, 1, 0, 0, 0, 3]);
    // 7 of 10 points, where 7 / 10 * 10 would be a rounding trap.
    assert.equal(scoreDistribution([29], 100)[2], 1);
    assert.deepEqual(scoreDistribution([3], 0), Array.from({ length: 10 }, () => 0));
  });

  it('taskBreakdown counts submissions only', () => {
    const b = taskBreakdown(rows, 'b');
    assert.deepEqual([b.submitted, b.counts.WA, b.averageScore, b.averageSeconds], [1, 1, 0, null]);
    assert.equal(taskBreakdown([], 'a').averageScore, null);
  });
});

describe('sorting', () => {
  it('by a task: who did not submit it comes last either way', () => {
    const by = (dir: 'asc' | 'desc') => sortRows(rows, (r) => sortValue('task:a', r), dir).map((r) => r.id);
    assert.deepEqual(by('asc'), ['s2', 's1', 's3']);
    assert.deepEqual(by('desc'), ['s1', 's2', 's3']);
  });

  it('survives the URL', () => {
    assert.equal(sortToParam({ key: 'task:a', dir: 'asc' }), 'task:a.asc');
    assert.deepEqual(sortFromParam('task:a.asc', isSortKey), { key: 'task:a', dir: 'asc' });
    assert.equal(sortFromParam('nope.asc', isSortKey), null);
    assert.equal(sortFromParam(null, isSortKey), null);
  });
});

describe('matchesText', () => {
  it('ignores spaces, width and case, like the account search', () => {
    const row = { studentNumber: 'B2026001', displayName: '山田 太郎' };
    for (const q of ['山田太郎', '山田\u3000太郎', '山田 太郎', '２０２６００１', 'b2026', '']) {
      assert.equal(matchesText(row, q), true, q);
    }
    assert.equal(matchesText(row, '佐藤'), false);
  });
});

it('objectiveSummary averages the tasks of each objective', () => {
  const o = (id: string) => ({ id, unit: '', description: id });
  const t = (order: number, objectiveId: string | null, solvedRate: number | null, scoreRate: number | null) => ({
    order, objectiveId, solvedRate, scoreRate,
  });
  const rows = objectiveSummary([o('a'), o('b')], [t(0, 'a', 1, 1), t(1, 'a', 0, 0.5), t(2, null, 0, 0)]);
  assert.deepEqual(rows.map((r) => [r.numbers, r.solvedRate, r.scoreRate]), [[[1, 2], 0.5, 0.75], [[], null, null]]);
});
