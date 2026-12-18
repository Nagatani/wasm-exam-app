import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { createExam, resetDb, signup, signupTeacher, startServer, stopServer } from './helpers.ts';
import { insert } from './testDb.ts';

// The student exam list's score-trend fields: latestSubmittedAt, and the
// class average — only once the results are released, from 5 graded
// students, counting each student's latest SUBMITTED attempt.

before(startServer);
after(stopServer);
beforeEach(resetDb);

async function graded(examId: string, studentId: string, scores: number[]) {
  await insert(
    'exam_attempts',
    scores.map((score, i) => ({
      examId,
      studentId,
      attemptNumber: i + 1,
      status: 'SUBMITTED' as const,
      score,
      submittedAt: new Date(Date.UTC(2026, 11, 1, 10, i)),
    })),
  );
}

async function listed(client: Awaited<ReturnType<typeof signup>>['client']) {
  const [exam] = (await client.get('/api/student/exams')).body.exams;
  return exam as { latestScore: number | null; latestSubmittedAt: string | null; classAverageScore: number | null };
}

describe('score trend fields', () => {
  it('give the class average only when released and with at least 5 graded students', async () => {
    const { client: teacher, userId: teacherId } = await signupTeacher();
    const { examId } = await createExam(teacher, { maxAttempts: null });
    const students = [];
    for (let i = 1; i <= 5; i++) students.push(await signup(`s00${i}`));
    // s001 retook: only the latest attempt (2) counts.
    await graded(examId, students[0]!.userId, [10, 2]);
    for (const [i, s] of students.slice(1, 4).entries()) await graded(examId, s.userId, [4 + i * 2]);
    // A teacher's attempt never counts.
    await graded(examId, teacherId, [10]);

    const first = await listed(students[0]!.client);
    expect(first.latestScore).toBe(2);
    expect(first.latestSubmittedAt).toBe('2026-12-01T10:01:00.000Z');
    // 4 graded students, not released.
    expect(first.classAverageScore).toBe(null);
    await teacher.patch(`/api/exams/${examId}`, { resultsReleased: true });
    expect((await listed(students[0]!.client)).classAverageScore).toBe(null);

    await graded(examId, students[4]!.userId, [9]);
    // (2 + 4 + 6 + 8 + 9) / 5
    expect((await listed(students[0]!.client)).classAverageScore).toBe(5.8);
    await teacher.patch(`/api/exams/${examId}`, { resultsReleased: false });
    expect((await listed(students[0]!.client)).classAverageScore).toBe(null);
  });
});
