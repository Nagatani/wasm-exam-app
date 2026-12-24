import { after, before, beforeEach, it } from 'node:test';
import { expect } from '../expect.ts';
import { createExam, draftBody, fakeProgram, one, outcomes, resetDb, signup, signupTeacher, startServer, stopServer, submitAndGrade } from './helpers.ts';

before(startServer);
after(stopServer);
beforeEach(resetDb);

// C's putchar(0), or one half of an emoji printed by JavaScript: PostgreSQL
// stores neither, and an attempt whose results can't be saved is never graded.
for (const [what, output] of [['a NUL', '3\u0000'], ['half an emoji', '3\ud83d']]) {
  it(`grades and records a program that prints ${what}`, async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId } = await signup('s001');
    const exam = await createExam(teacher);
    await student.post(`/api/student/exams/${exam.examId}/attempts`);
    await student.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, draftBody(fakeProgram({ out: [output, '30'] })));
    const result = await submitAndGrade(student, exam.examId);
    expect(result.perTask[0]).toMatchObject({ status: 'WA', score: 0 });

    const practice = await createExam(teacher, { mode: 'PRACTICE' });
    const [task] = practice.tasks;
    const res = await student.post(`/api/student/practice/tasks/${task.id}/submit`, {
      code: 'x', compileFailed: false, outcomes: outcomes(task.testCaseIds, [output, '30']),
    });
    expect(res.status).toBe(201);
    expect((await one('practice_submissions', { studentId: userId })).overallStatus).toBe('WA');
  });
}
