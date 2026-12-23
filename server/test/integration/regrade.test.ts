import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  createExam,
  draftBody,
  fakeJudge,
  fakeProgram,
  count,
  one,
  regradeAndWait,
  update,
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
    const { teacher, studentId, examId, tasks } = await gradedExam();
    expect((await one('exam_attempts', { studentId })).score).toBe(15);

    // Fix the second test case's expected output: the stored AC becomes WA.
    await teacher.patch(`/api/test-cases/${tasks[0].testCaseIds[1]}`, { expectedOutput: '31' });
    const job = await regradeAndWait(teacher, `/api/tasks/${tasks[0].id}/regrade`, examId);
    expect(job).toMatchObject({ total: 1, done: 1, regraded: 1, failures: [] });
    expect(job.changes).toEqual([
      {
        studentId,
        studentNumber: 's001',
        displayName: job.changes[0].displayName,
        attemptNumber: 1,
        taskId: tasks[0].id,
        taskTitle: job.changes[0].taskTitle,
        from: { status: 'AC', score: 10 },
        to: { status: 'WA', score: 0 },
      },
    ]);

    const sub = await one('submissions', { taskId: tasks[0].id });
    expect(sub).toMatchObject({ overallStatus: 'WA', score: 0 });
    // Results stay in test-case order.
    expect((sub.results as Array<{ testCaseId: string }>).map((r) => r.testCaseId)).toEqual(tasks[0].testCaseIds);
    expect((await one('exam_attempts', { studentId })).score).toBe(5);
  });

  it('runs each submission in the language it was written in', async () => {
    const { teacher, examId, tasks } = await gradedExam();
    // (The API refuses a language change once students answered; simulate an
    // older one.)
    await update('tasks', { id: tasks[0].id }, { language: 'PYTHON' });
    fakeJudge.runs = [];
    await regradeAndWait(teacher, `/api/tasks/${tasks[0].id}/regrade`, examId);
    expect(fakeJudge.runs.map((r) => r.language)).toEqual(['JS']);
  });

  it('retries a judge failure, then names the submission without changing it', async () => {
    const { teacher, examId, tasks } = await gradedExam();
    fakeJudge.down = true;
    const job = await regradeAndWait(teacher, `/api/tasks/${tasks[0].id}/regrade`, examId);
    expect(job).toMatchObject({ total: 1, done: 1, regraded: 0, changes: [] });
    expect(job.failures.map((f: { studentNumber: string }) => f.studentNumber)).toEqual(['s001']);
    expect((await one('submissions', { taskId: tasks[0].id })).overallStatus).toBe('AC');
  });

  it('refuses a second regrade of the exam while one runs, and skips a submission removed meanwhile', async () => {
    const { teacher, studentId, examId, tasks } = await gradedExam();
    const release = fakeJudge.hold();
    expect((await teacher.post(`/api/tasks/${tasks[0].id}/regrade`)).status).toBe(202);
    await expect.poll(() => fakeJudge.runs.length).toBeGreaterThan(2); // its run reached the judge
    expect((await teacher.post(`/api/tasks/${tasks[0].id}/regrade`)).status).toBe(409);
    expect((await teacher.post(`/api/exams/${examId}/regrade`, { scope: 'all' })).status).toBe(409);
    // 差し戻し while the regrade waits on the judge.
    expect((await teacher.delete(`/api/exams/${examId}/students/${studentId}/results`)).status).toBe(204);
    release();
    const job = async () => (await teacher.get(`/api/exams/${examId}/regrade`)).body.job;
    await expect.poll(async () => (await job()).status).toBe('DONE');
    expect(await job()).toMatchObject({ done: 1, regraded: 0, changes: [], failures: [] });
    expect(await count('submissions')).toBe(0);
  });

  it('is teacher-only and 404s for an unknown task', async () => {
    const { student, teacher, examId, tasks } = await gradedExam();
    expect((await student.post(`/api/tasks/${tasks[0].id}/regrade`)).status).toBe(403);
    expect((await student.get(`/api/exams/${examId}/regrade`)).status).toBe(403);
    expect((await teacher.post('/api/tasks/nope/regrade')).status).toBe(404);
  });
});

describe('submissions graded before the task changed', () => {
  // What the results page, the submission's detail and the editor say.
  async function staleness(s: Awaited<ReturnType<typeof gradedExam>>) {
    const results = (await s.teacher.get(`/api/exams/${s.examId}/results`)).body;
    const detail = (
      await s.teacher.get(`/api/exams/${s.examId}/students/${s.studentId}/submission-detail`)
    ).body;
    const usage = (await s.teacher.get(`/api/tasks/${s.tasks[0].id}/usage`)).body;
    const count = results.tasks[0].staleCount;
    expect(usage).toMatchObject({ examStatus: 'PUBLISHED', submissions: 1, inProgress: 0, stale: count });
    expect(detail.tasks[0].stale).toBe(count === 1);
    // The other task is untouched throughout.
    expect(results.tasks[1].staleCount).toBe(0);
    return count;
  }

  it('are marked after a change a verdict depends on, until they are regraded', async () => {
    const s = await gradedExam();
    const [task] = s.tasks;
    expect(await staleness(s)).toBe(0);
    // Nothing a verdict depends on.
    await s.teacher.patch(`/api/tasks/${task.id}`, { title: '改題', statementMarkdown: '別の文', points: 10 });
    await s.teacher.patch(`/api/test-cases/${task.testCaseIds[0]}`, { isSample: false, input: '1 2' });
    expect(await staleness(s)).toBe(0);

    const changes: [string, () => Promise<{ status: number }>][] = [
      ['points', () => s.teacher.patch(`/api/tasks/${task.id}`, { points: 20 })],
      ['comparison', () => s.teacher.patch(`/api/tasks/${task.id}`, { comparisonMode: 'IGNORE_CASE' })],
      ['expected output', () => s.teacher.patch(`/api/test-cases/${task.testCaseIds[0]}`, { expectedOutput: '4' })],
      [
        'a new test case',
        () => s.teacher.post(`/api/tasks/${task.id}/test-cases/bulk`, { cases: [{ input: 'x', expectedOutput: 'y' }] }),
      ],
      ['a deleted one', () => s.teacher.delete(`/api/test-cases/${task.testCaseIds[1]}`)],
    ];
    for (const [, change] of changes) {
      expect((await change()).status < 300).toBe(true);
      expect(await staleness(s)).toBe(1);
      // Only the marked ones are run.
      const job = await regradeAndWait(s.teacher, `/api/exams/${s.examId}/regrade`, s.examId, { scope: 'stale' });
      expect(job.total).toBe(1);
      expect(await staleness(s)).toBe(0);
    }
    const all = await regradeAndWait(s.teacher, `/api/exams/${s.examId}/regrade`, s.examId, { scope: 'all' });
    expect(all).toMatchObject({ total: 2, changes: [] });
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
    expect((await one('tasks', { id })).language).toBe('PYTHON');
    // Other fields still save.
    expect((await teacher.patch(`/api/tasks/${id}`, { title: '改題', language: 'PYTHON' })).status).toBe(200);
  });
});
