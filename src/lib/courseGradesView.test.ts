import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CourseGradeCell, CourseGradeItem, CourseGradeRow } from '../types/course';
import { lowFilterFromParam, lowFilterToParam, markedSets, cellNote, cellRate, filterGradeRows, gradeSortValue, isGradeSortKey, unsettledReasons } from './courseGradesView.ts';

const item = (over: Partial<CourseGradeItem> = {}): CourseGradeItem => ({
  id: 'e1',
  title: '第1回',
  mode: 'EXAM',
  published: true,
  notYetOpen: false,
  dueAt: null,
  taskCount: 3,
  totalPoints: 30,
  averageRate: null,
  staleCount: 0,
  pendingClaims: 0,
  gradingCount: 0,
  ...over,
});
const cell = (over: Partial<CourseGradeCell> = {}): CourseGradeCell => ({
  state: 'SUBMITTED',
  score: 20,
  solved: null,
  solvedOnTime: null,
  submissionCount: 1,
  lastSubmittedAt: null,
  signals: [],
  signalReview: null,
  ...over,
});
const practice = item({ id: 'p1', mode: 'PRACTICE' });
const row = (over: Partial<CourseGradeRow> = {}): CourseGradeRow => ({
  id: 's1',
  studentNumber: 's001',
  displayName: '山田',
  enrolled: true,
  disabled: false,
  missingCount: 0,
  checkCount: 0,
  supportCount: 0,
  cells: [cell()],
  ...over,
});

test('markedSets: the practice sets among the marked items, 確認済み left out', () => {
  const stuck = (reviewed: boolean) => cell({ signals: [{ kind: 'STUCK', taskIds: ['t'], detail: '', reviewed }] });
  const items = [item(), practice, practice];
  assert.equal(markedSets(row({ cells: [stuck(false), stuck(false), stuck(true)] }), items, 'SUPPORT'), 1);
  assert.equal(markedSets(row({ cells: [stuck(false), stuck(false), cell()] }), items, 'CHECK'), 0);
});

test('cellRate: points of an exam, solved tasks of a practice set', () => {
  assert.equal(cellRate(item(), cell()), 66.7);
  assert.equal(cellRate(item(), cell({ score: 0 })), 0);
  assert.equal(cellRate(item(), cell({ score: null, state: 'NOT_STARTED' })), null);
  assert.equal(cellRate(item({ totalPoints: 0 }), cell({ score: 0 })), null);
  assert.equal(cellRate(practice, cell({ score: null, solved: 1 })), 33.3);
  assert.equal(cellRate(practice, cell({ score: null, solved: 0 })), 0);
  assert.equal(cellRate(practice, cell({ score: null, solved: 0, state: 'NOT_STARTED' })), null);
});

test('cellNote names what is missing', () => {
  assert.equal(cellNote(item(), cell()), null);
  assert.equal(cellNote(item(), cell({ state: 'NOT_STARTED' })), '未受験');
  assert.equal(cellNote(practice, cell({ state: 'NOT_STARTED' })), '未着手');
  assert.equal(cellNote(item({ notYetOpen: true }), cell({ state: 'NOT_STARTED' })), '開始前');
  assert.equal(cellNote(item(), cell({ state: 'GRADING' })), '採点中');
});

test('sorting and filtering', () => {
  assert.ok(isGradeSortKey('item:e1') && !isGradeSortKey('x'));
  assert.equal(gradeSortValue('item:e1', row(), [item()]), 66.7);
  assert.equal(gradeSortValue('item:gone', row(), [item()]), null);
  assert.equal(gradeSortValue('missingCount', row({ missingCount: 2 }), []), 2);
  const rows = [row(), row({ id: 's2', studentNumber: 's002', displayName: '佐藤', missingCount: 1 })];
  const none = { query: '', missingOnly: false, lowExam: null, lowPractice: null };
  assert.deepEqual(filterGradeRows(rows, [], { ...none, query: '佐' }).map((r) => r.id), ['s2']);
  assert.deepEqual(filterGradeRows(rows, [], { ...none, missingOnly: true }).map((r) => r.id), ['s2']);
});

test('the low-score filters count exams and practice sets apart, not what was never taken', () => {
  const items = [item(), item({ id: 'e2' }), practice];
  const never = cell({ state: 'NOT_STARTED', score: null });
  const low = row({ id: 'low', cells: [cell({ score: 9 }), cell({ score: 0 }), cell({ score: null, solved: 3 })] });
  const once = row({ id: 'once', cells: [cell({ score: 9 }), never, cell({ score: null, solved: 0 })] });
  const ids = (exam: string | null, practiceSets: string | null) =>
    filterGradeRows([low, once], items, {
      query: '',
      missingOnly: false,
      lowExam: lowFilterFromParam(exam),
      lowPractice: lowFilterFromParam(practiceSets),
    }).map((r) => r.id);
  assert.deepEqual(ids('60x1', null), ['low', 'once']);
  assert.deepEqual(ids('60x2', null), ['low']);
  assert.deepEqual(ids(null, '50x1'), ['once']);
  for (const bad of ['', '0x1', '101x1', '60', '60x0']) assert.equal(lowFilterFromParam(bad), null, bad);
  assert.equal(lowFilterToParam({ under: 60, count: 2 }), '60x2');
});

test('unsettledReasons: what may still change the scores', () => {
  assert.deepEqual(unsettledReasons(item()), []);
  assert.deepEqual(unsettledReasons(item({ staleCount: 2, pendingClaims: 1, gradingCount: 3 })), [
    '採点中 3件',
    '設定の変更後に再採点していない提出 2件',
    '未対応の申告 1件',
  ]);
});
