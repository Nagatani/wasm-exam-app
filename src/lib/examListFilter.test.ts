import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ALL_COURSES, ARCHIVED, courseFilterOptions, matchesExamFilter, UNSCOPED } from './examListFilter.ts';

const exam = (mode: 'EXAM' | 'PRACTICE', course: string | null, courseArchived = false) => ({
  mode, courseId: course, courseName: course && `クラス${course}`, courseArchived,
});
const exams = [exam('EXAM', 'a'), exam('PRACTICE', 'a'), exam('EXAM', null), exam('EXAM', 'old', true)];
const matching = (mode: 'ALL' | 'EXAM' | 'PRACTICE', course: string) =>
  exams.flatMap((e, i) => (matchesExamFilter(e, mode, course) ? [i] : []));

describe('the exam lists’ filters', () => {
  it('match by type and class; archived classes only when asked for', () => {
    assert.deepEqual(matching('ALL', ALL_COURSES), [0, 1, 2]);
    assert.deepEqual(matching('EXAM', 'a'), [0]);
    assert.deepEqual(matching('ALL', UNSCOPED), [2]);
    assert.deepEqual(matching('ALL', ARCHIVED), [3]);
  });

  it('offer the classes there are', () => {
    assert.deepEqual(courseFilterOptions(exams).map((o) => o.value), [ALL_COURSES, 'a', UNSCOPED, ARCHIVED]);
    assert.deepEqual(courseFilterOptions([exam('EXAM', 'a')]).map((o) => o.label), ['すべてのクラス', 'クラスa']);
  });
});
