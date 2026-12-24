import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attemptHistory, needsAttention, studentKpi } from './studentRecord.ts';

const exam = (over: Record<string, unknown> = {}) => ({
  isTrial: false,
  attemptsUsed: 1,
  hasInProgress: false,
  grading: false,
  latestScore: 5,
  totalPoints: 10,
  ...over,
});

test('studentKpi averages scored exams and leaves お試し out', () => {
  const kpi = studentKpi(
    [exam(), exam({ latestScore: 10 }), exam({ isTrial: true, latestScore: 0 }), exam({ attemptsUsed: 0, latestScore: null })],
    [{ taskCount: 4, solvedTaskCount: 1, submissionCount: 3 }, { taskCount: 0, solvedTaskCount: 0, submissionCount: 0 }],
  );
  assert.equal(kpi.avgExamRate, 75);
  assert.equal(kpi.submittedExamCount, 2);
  assert.equal(kpi.gradedExamCount, 3);
  assert.equal(kpi.practiceRate, 25);
  assert.equal(kpi.activePracticeSets, 1);
});

test('studentKpi has no average while the only score is hidden by a retake', () => {
  assert.equal(studentKpi([exam({ hasInProgress: true, latestScore: null })], []).avgExamRate, null);
});

test('needsAttention keeps what can or will be taken, and grading', () => {
  const base = { hasInProgress: false, canStart: false, notYetOpen: false, grading: false };
  assert.equal(needsAttention(base), false);
  assert.equal(needsAttention({ ...base, canStart: true }), true);
  assert.equal(needsAttention({ ...base, notYetOpen: true }), true);
  assert.equal(needsAttention({ ...base, grading: true }), true);
});

test('attemptHistory lists every attempt newest first and marks each exam latest', () => {
  const rows = attemptHistory([
    {
      id: 'a',
      title: 'A',
      courseName: null,
      isTrial: false,
      scoresHeld: false,
      totalPoints: 10,
      attempts: [
        { attemptNumber: 1, submittedAt: '2026-12-01T00:00:00Z', grading: false, score: 3 },
        { attemptNumber: 2, submittedAt: '2026-12-03T00:00:00Z', grading: false, score: 8 },
      ],
    },
    {
      id: 'b',
      title: 'B',
      courseName: 'X',
      isTrial: true,
      scoresHeld: true,
      totalPoints: 5,
      attempts: [{ attemptNumber: 1, submittedAt: '2026-12-02T00:00:00Z', grading: true, score: null }],
    },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.examId, r.attemptNumber, r.latest, r.held]),
    [
      ['a', 2, true, false],
      ['b', 1, true, true],
      ['a', 1, false, false],
    ],
  );
});
