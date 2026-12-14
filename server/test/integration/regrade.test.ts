import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  createExam,
  draftBody,
  fakeJudge,
  fakeProgram,
  prisma,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  submitAndGrade,
} from './helpers.ts';

before(startServer);
after(stopServer);
beforeEach(resetDb);

// One student's graded attempt on a 2-task exam: task 0 prints 3 / 30 (AC on
// the default cases 1 2→3, 10 20→30), task 1 prints the same (also AC).
async function gradedExam() {
  const { client: teacher } = await signupTeacher();
  const { client: student, userId: studentId } = await signup('s001');
  const exam = await createExam(teacher, { tasks: [{ points: 10 }, { points: 5 }] });
  await student.post(`/api/student/exams/${exam.examId}/attempts`);
  for (const t of exam.tasks) {
    await student.put(`/api/student/tasks/${t.id}/draft`, draftBody(fakeProgram({ out: ['3', '30'] })));
  }
  await submitAndGrade(student, exam.examId);
  return { teacher, student, studentId, ...exam };
}

describe('POST /api/tasks/:taskId/regrade', () => {
  it('re-judges against the current test cases and recomputes the attempt score', async () => {
    const { teacher, studentId, tasks } = await gradedExam();
    expect((await prisma.examAttempt.findFirstOrThrow({ where: { studentId } })).score).toBe(15);

    // Fix the second test case's expected output: the stored AC becomes WA.
    await teacher.patch(`/api/test-cases/${tasks[0].testCaseIds[1]}`, { expectedOutput: '31' });
    const res = await teacher.post(`/api/tasks/${tasks[0].id}/regrade`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ regraded: 1, changed: 1, failed: 0 });

    const sub = await prisma.submission.findFirstOrThrow({ where: { taskId: tasks[0].id } });
    expect(sub).toMatchObject({ overallStatus: 'WA', score: 0 });
    // Results stay in test-case order.
    expect((sub.results as Array<{ testCaseId: string }>).map((r) => r.testCaseId)).toEqual(tasks[0].testCaseIds);
    expect((await prisma.examAttempt.findFirstOrThrow({ where: { studentId } })).score).toBe(5);
  });

  it('runs each submission in the language it was written in', async () => {
    const { teacher, tasks } = await gradedExam();
    // (The API refuses a language change once students answered; simulate an
    // older one.)
    await prisma.task.update({ where: { id: tasks[0].id }, data: { language: 'PYTHON' } });
    fakeJudge.runs = [];
    await teacher.post(`/api/tasks/${tasks[0].id}/regrade`);
    expect(fakeJudge.runs.map((r) => r.language)).toEqual(['JS']);
  });

  it('counts a judge failure without changing the submission', async () => {
    const { teacher, tasks } = await gradedExam();
    fakeJudge.down = true;
    const res = await teacher.post(`/api/tasks/${tasks[0].id}/regrade`);
    expect(res.body).toEqual({ regraded: 0, changed: 0, failed: 1 });
    expect((await prisma.submission.findFirstOrThrow({ where: { taskId: tasks[0].id } })).overallStatus).toBe('AC');
  });

  it('refuses a second regrade of the same task while one runs, and skips a submission removed meanwhile', async () => {
    const { teacher, studentId, examId, tasks } = await gradedExam();
    const release = fakeJudge.hold();
    const first = teacher.post(`/api/tasks/${tasks[0].id}/regrade`);
    await expect.poll(() => fakeJudge.runs.length).toBeGreaterThan(2); // its run reached the judge
    expect((await teacher.post(`/api/tasks/${tasks[0].id}/regrade`)).status).toBe(409);
    // 差し戻し while the regrade waits on the judge.
    expect((await teacher.delete(`/api/exams/${examId}/students/${studentId}/results`)).status).toBe(204);
    release();
    const res = await first;
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ regraded: 0, changed: 0, failed: 0 });
    expect(await prisma.submission.count()).toBe(0);
  });

  it('is teacher-only and 404s for an unknown task', async () => {
    const { student, teacher, tasks } = await gradedExam();
    expect((await student.post(`/api/tasks/${tasks[0].id}/regrade`)).status).toBe(403);
    expect((await teacher.post('/api/tasks/nope/regrade')).status).toBe(404);
  });
});

describe('without a judge', () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.JUDGE_URL;
  });
  afterEach(() => {
    process.env.JUDGE_URL = saved;
  });

  it('regrade answers 503', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false });
    process.env.JUDGE_URL = '';
    expect((await teacher.post(`/api/tasks/${exam.tasks[0].id}/regrade`)).status).toBe(503);
  });
});

describe('PATCH /api/tasks/:taskId language', () => {
  it('can change before students answer, not after', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const exam = await createExam(teacher);
    const id = exam.tasks[0].id;
    expect((await teacher.patch(`/api/tasks/${id}`, { language: 'PYTHON' })).status).toBe(200);
    await student.post(`/api/student/exams/${exam.examId}/attempts`);
    await student.put(`/api/student/tasks/${id}/draft`, draftBody('print(1)'));
    const res = await teacher.patch(`/api/tasks/${id}`, { language: 'JS' });
    expect(res.status).toBe(409);
    expect((await prisma.task.findUniqueOrThrow({ where: { id } })).language).toBe('PYTHON');
    // Other fields still save.
    expect((await teacher.patch(`/api/tasks/${id}`, { title: '改題', language: 'PYTHON' })).status).toBe(200);
  });
});
