import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  createExam,
  draftBody,
  fakeProgram,
  one,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  submitAndGrade,
  update,
  type Client,
} from './helpers.ts';

// Practice sets published in advance (opensAt) with a 目安の期限 (dueAt), and
// exam scores held until the teacher returns them (scoresHeld).

before(startServer);
after(stopServer);
beforeEach(resetDb);

const HOUR = 3_600_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

describe('a practice set published in advance', () => {
  it('does not exist for students until it opens, on every route', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const set = await createExam(teacher, { mode: 'PRACTICE' });
    const taskId = set.tasks[0]!.id;
    const submit = () =>
      student.post(`/api/student/practice/tasks/${taskId}/submit`, {
        code: 'x',
        compileFailed: false,
        outcomes: set.tasks[0]!.testCaseIds.map((testCaseId) => ({ testCaseId, stage: 'success', stdout: 'no' })),
      });
    expect((await submit()).status).toBe(201);
    const listed = async () => (await student.get('/api/student/practice/exams')).body.exams.length;
    const review = async () => (await student.get('/api/student/practice/review')).body.tasks.length;
    expect([await listed(), await review()]).toEqual([1, 1]);

    expect((await teacher.patch(`/api/exams/${set.examId}`, { opensAt: at(HOUR) })).status).toBe(200);
    expect([await listed(), await review()]).toEqual([0, 0]);
    expect((await submit()).status).toBe(404);
    for (const url of [
      `/exams/${set.examId}`,
      `/tasks/${taskId}`,
      `/tasks/${taskId}/note`,
      `/tasks/${taskId}/submissions`,
    ]) {
      expect((await student.get(`/api/student/practice${url}`)).status).toBe(404);
    }

    await update('exams', { id: set.examId }, { opensAt: new Date(Date.now() - 1000) });
    expect([await listed(), await review()]).toEqual([1, 1]);
  });

  it('is 新着 from its opening, not from when it was published', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const set = await createExam(teacher, { mode: 'PRACTICE' });
    const isNew = async () => (await student.get('/api/student/practice/exams')).body.exams[0].isNew;
    await update('exams', { id: set.examId }, { publishedAt: new Date(Date.now() - 30 * 24 * HOUR) });
    expect(await isNew()).toBe(false);
    await update('exams', { id: set.examId }, { opensAt: new Date(Date.now() - HOUR) });
    expect(await isNew()).toBe(true);
  });
});

describe('目安の期限', () => {
  it('counts what was solved in time and still takes later submits', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: early, userId } = await signup('s001');
    const { client: late, userId: lateId } = await signup('s002');
    const course = (await teacher.post('/api/courses', { name: '1組' })).body.course;
    await teacher.post(`/api/courses/${course.id}/enrollments`, { studentNumbers: ['s001', 's002'] });
    const set = await createExam(teacher, { mode: 'PRACTICE', courseId: course.id });
    const solve = async (client: Client) => {
      const res = await client.post(`/api/student/practice/tasks/${set.tasks[0]!.id}/submit`, {
        code: 'x',
        compileFailed: false,
        outcomes: [
          { testCaseId: set.tasks[0]!.testCaseIds[0], stage: 'success', stdout: '3' },
          { testCaseId: set.tasks[0]!.testCaseIds[1], stage: 'success', stdout: '30' },
        ],
      });
      expect(res.body.verdict.overallStatus).toBe('AC');
    };
    await solve(early);
    await solve(late);
    await update('practice_submissions', { studentId: userId }, { submittedAt: new Date(Date.now() - 2 * HOUR) });
    const dueAt = at(-HOUR);
    await teacher.patch(`/api/exams/${set.examId}`, { dueAt });
    expect((await early.get('/api/student/practice/exams')).body.exams[0].dueAt).toBe(dueAt);

    const stats = (await teacher.get(`/api/exams/${set.examId}/practice-stats`)).body;
    const counts = stats.students.map((s: Record<string, unknown>) => [s.studentNumber, s.solvedCount, s.onTimeCount]);
    expect(counts).toEqual([['s001', 1, 1], ['s002', 1, 0]]);
    expect((await teacher.get(`/api/exams/${set.examId}/practice-stats/csv`)).text).toContain('期限内に正解した問題数');

    const grades = (await teacher.get(`/api/courses/${course.id}/grades`)).body;
    const cell = (id: string) => grades.students.find((s: { id: string }) => s.id === id).cells[0];
    expect([cell(userId).solvedOnTime, cell(lateId).solvedOnTime]).toEqual([1, 0]);
    expect((await teacher.get(`/api/courses/${course.id}/grades/csv`)).text).toContain('（期限内の正解数）');
    // Without one there is nothing to count.
    await teacher.patch(`/api/exams/${set.examId}`, { dueAt: null });
    expect((await teacher.get(`/api/exams/${set.examId}/practice-stats`)).body.students[0].onTimeCount).toBe(null);
  });
});

describe('scores held until the teacher returns them', () => {
  async function held() {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId } = await signup('s001');
    const exam = await createExam(teacher, { maxAttempts: 1 });
    await teacher.patch(`/api/exams/${exam.examId}`, { scoresHeld: true, resultsReleased: true });
    await student.post(`/api/student/exams/${exam.examId}/attempts`);
    await student.put(`/api/student/tasks/${exam.tasks[0]!.id}/draft`, draftBody(fakeProgram({ out: ['3', '0'] })));
    await submitAndGrade(student, exam.examId);
    const detail = (await teacher.get(`/api/exams/${exam.examId}/students/${userId}/submission-detail`)).body;
    await teacher.put(`/api/exams/${exam.examId}/submissions/${detail.tasks[0].submissionId}/feedback`, { comment: 'COMMENT_MARK' });
    await teacher.put(`/api/exams/${exam.examId}/attempts/${detail.attempts[0].id}/feedback`, { comment: 'REVIEW_MARK' });
    const result = () => student.get(`/api/student/exams/${exam.examId}/result`);
    const row = async () => (await student.get('/api/student/exams')).body.exams[0];
    const task = () => student.get(`/api/student/exams/${exam.examId}/result/tasks/${exam.tasks[0]!.id}`);
    return { teacher, exam, result, row, task };
  }

  it('shows the student only that it was submitted, on every route', async () => {
    const { teacher, exam, result, row, task } = await held();
    const res = await result();
    expect(res.body).toMatchObject({ scoresHeld: true, resultsReleased: false, grading: false, perTask: [], returnedAt: null });
    expect(res.body.attempt).toMatchObject({ attemptNumber: 1, score: null, feedback: null });
    for (const mark of ['COMMENT_MARK', 'REVIEW_MARK', '"WA"']) expect(res.text).not.toContain(mark);
    expect(await row()).toMatchObject({ scoresHeld: true, latestScore: null, latestSubmittedAt: null, classAverageScore: null, returnedAt: null });
    expect((await row()).attempts).toMatchObject([{ attemptNumber: 1, score: null }]);
    expect((await task()).status).toBe(403);
    // The teacher sees everything, and that it waits.
    const listed = (await teacher.get('/api/exams')).body.exams.find((e: { id: string }) => e.id === exam.examId);
    expect(listed.toReturn).toBe(1);
  });

  it('is returned at once, recorded in the 操作履歴 and marked for the student', async () => {
    const { teacher, exam, result, row, task } = await held();
    const res = await teacher.patch(`/api/exams/${exam.examId}`, { scoresHeld: false, expected: { scoresHeld: true } });
    expect(res.status).toBe(200);
    expect((await result()).body).toMatchObject({ scoresHeld: false, attempt: { feedback: 'REVIEW_MARK' }, perTask: [{ status: 'WA', feedback: 'COMMENT_MARK' }] });
    const returnedAt = (await row()).returnedAt;
    expect(Date.parse(returnedAt) > 0).toBe(true);
    expect((await result()).body.returnedAt).toBe(returnedAt);
    expect((await task()).status).toBe(200);
    expect((await one('audit_logs', { action: 'RESULTS_RELEASE', detail: '得点と判定を公開' })).examId).toBe(exam.examId);
    expect((await teacher.get('/api/exams')).body.exams[0].toReturn).toBe(0);
  });

  it('a comment written later moves returnedAt; a plain exam has none', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId } = await signup('s001');
    const exam = await createExam(teacher);
    await teacher.patch(`/api/exams/${exam.examId}`, { resultsReleased: true }); // before the submit: nothing new
    await student.post(`/api/student/exams/${exam.examId}/attempts`);
    await submitAndGrade(student, exam.examId);
    const row = async () => (await student.get('/api/student/exams')).body.exams[0];
    expect((await row()).returnedAt).toBe(null);
    const { attempts } = (await teacher.get(`/api/exams/${exam.examId}/students/${userId}/submission-detail`)).body;
    await teacher.put(`/api/exams/${exam.examId}/attempts/${attempts[0].id}/feedback`, { comment: '良い' });
    expect((await row()).returnedAt === null).toBe(false);
  });

  it('a copy of a held exam is held too', async () => {
    const { teacher, exam } = await held();
    const copy = (await teacher.post(`/api/exams/${exam.examId}/duplicate`)).body.exam;
    expect(await one('exams', { id: copy.id })).toMatchObject({ scoresHeld: true, resultsReleased: false, dueAt: null, returnedAt: null });
  });
});
