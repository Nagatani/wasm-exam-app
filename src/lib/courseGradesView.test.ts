import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CourseGradeCell, CourseGradeItem, CourseGradeRow } from '../types/course';
import { cellNote, cellRate, filterGradeRows, gradeSortValue, isGradeSortKey, unsettledReasons } from './courseGradesView.ts';

const item = (over: Partial<CourseGradeItem> = {}): CourseGradeItem => ({
  id: 'e1',
  title: '第1回',
  mode: 'EXAM',
  published: true,
  notYetOpen: false,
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
  submissionCount: 1,
  lastSubmittedAt: null,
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
  cells: [cell()],
  ...over,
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
  assert.deepEqual(filterGradeRows(rows, '佐', false).map((r) => r.id), ['s2']);
  assert.deepEqual(filterGradeRows(rows, '', true).map((r) => r.id), ['s2']);
});

test('unsettledReasons: what may still change the scores', () => {
  assert.deepEqual(unsettledReasons(item()), []);
  assert.deepEqual(unsettledReasons(item({ staleCount: 2, pendingClaims: 1, gradingCount: 3 })), [
    '採点中 3件',
    '設定の変更後に再採点していない提出 2件',
    '未対応の申告 1件',
  ]);
});
