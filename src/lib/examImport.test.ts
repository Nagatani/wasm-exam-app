import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ExamSettings } from '../types/exam.ts';
import {
  clearDates, daysUntil, firstDate, initialSettings, matchCourse, settingsToSend, settingsWarnings, shiftDates,
} from './examImport.ts';

const local = (y: number, m: number, d: number, h = 9) => new Date(y, m - 1, d, h).toISOString();

const settings: ExamSettings = {
  title: '中間', description: null, mode: 'EXAM', status: 'PUBLISHED', courseId: null, timeLimitMinutes: 60, maxAttempts: 1,
  defaultLanguage: 'C', opensAt: local(2026, 4, 10), closesAt: local(2026, 4, 10, 12), dueAt: null, startCode: null,
  editorCompletion: true, practiceDuringExam: false, shuffleTasks: false, isTrial: false, scoresHeld: true,
  resultsReleased: true, solutionsReleased: true,
};
const course = (id: string, name: string, term: string | null, archivedAt: string | null = null) => ({ id, name, term, archivedAt });

describe('importing exams', () => {
  it('finds the class by name, preferring the term, never an archived one', () => {
    const courses = [course('a', 'P1', '2026'), course('b', 'P1', '2027'), course('c', 'P2', '2027'), course('d', 'P3', null, 'x')];
    assert.equal(matchCourse({ name: 'P1', term: '2027' }, courses), 'b');
    assert.equal(matchCourse({ name: 'P1', term: null }, courses), null);
    assert.equal(matchCourse({ name: 'P2', term: '2026' }, courses), 'c');
    assert.equal(matchCourse({ name: 'P3', term: null }, courses), null);
    assert.equal(matchCourse(null, courses), null);
  });

  it('starts private and with nothing released, the rest as in the file', () => {
    const { courseId: _, ...inFile } = settings;
    const exam = { settings: inFile, course: { name: 'P', term: null }, parts: [], objectiveCount: 0, totalPoints: 0, tasks: [] };
    assert.deepEqual(initialSettings(exam, [course('p', 'P', null)]), {
      ...settings, courseId: 'p', status: 'DRAFT', resultsReleased: false, solutionsReleased: false,
    });
  });

  it('moves every date by whole days, keeping the time', () => {
    const practice = { ...settings, mode: 'PRACTICE' as const, opensAt: null, closesAt: local(2020, 1, 1), dueAt: local(2026, 4, 17) };
    const first = firstDate([practice, settings])!;
    assert.equal(first, settings.opensAt);
    assert.equal(firstDate([clearDates(settings)]), null);
    const days = daysUntil(first, '2027-04-09')!;
    assert.equal(days, 364);
    assert.equal(shiftDates(settings, days).closesAt, local(2027, 4, 9, 12));
    assert.equal(shiftDates(practice, -1).dueAt, local(2026, 4, 16));
    assert.equal(daysUntil(first, ''), null);
  });

  it('warns about a missing class and dates that are over or crossed', () => {
    const before = Date.parse(local(2026, 4, 1));
    const warn = (s: Partial<ExamSettings>, now = before) => settingsWarnings({ ...settings, ...s }, { name: 'P', term: null }, now);
    assert.deepEqual(warn({ courseId: 'p' }), []);
    assert.match(warn({}).join(), /すべての生徒/);
    assert.match(warn({ status: 'DRAFT' }).join(), /「P」が見つからない/);
    assert.match(warn({ courseId: 'p' }, Date.parse(local(2026, 5, 1))).join(), /受付終了日時が過ぎ/);
    assert.match(warn({ courseId: 'p', mode: 'PRACTICE', dueAt: local(2026, 4, 2) }).join(), /目安の期限より後/);
  });

  it('sends an empty start code as none', () => {
    assert.equal(settingsToSend({ ...settings, startCode: '  ' }).startCode, null);
  });
});
