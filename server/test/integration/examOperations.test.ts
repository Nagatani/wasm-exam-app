import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  all,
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
  waitForGradingIdle,
} from './helpers.ts';
import { holdSettling } from '../../src/lib/attempts.ts';
import { sweepGrading } from '../../src/lib/gradingSweeper.ts';

// What a teacher does on the day of an exam: a make-up exam for one student,
// more time for everybody, messages to the answering screens.

before(startServer);
after(stopServer);
beforeEach(resetDb);
afterEach(() => holdSettling(0));

const HOUR = 3_600_000;
const inHours = (n: number) => new Date(Date.now() + n * HOUR);

async function setup() {
  const { client: teacher } = await signupTeacher();
  const { client: student, userId: studentId } = await signup('s001');
  const exam = await createExam(teacher, {});
  return { teacher, student, studentId, ...exam, taskId: exam.tasks[0].id as string };
}

describe('この生徒の受付終了', () => {
  it('lets one student start after the exam closed, and only them', async () => {
    const { teacher, student, studentId, examId, taskId } = await setup();
    const { client: other } = await signup('s002');
    await update('exams', { id: examId }, { closesAt: inHours(-1) });
    const start = `/api/student/exams/${examId}/attempts`;
    expect((await student.post(start)).status).toBe(409);

    const late = `/api/exams/${examId}/students/${studentId}/late-access`;
    expect((await teacher.put(late, { closesAt: inHours(-2) })).status).toBe(400);
    const until = inHours(0.25);
    expect((await teacher.put(late, { closesAt: until })).status).toBe(200);

    const listed = async (c: typeof student) => (await c.get('/api/student/exams')).body.exams[0];
    const own = await listed(student);
    expect([own.closed, own.canStart, own.closesAt]).toEqual([false, true, until.toISOString()]);
    const theirs = await listed(other);
    expect([theirs.closed, theirs.canStart]).toEqual([true, false]);
    expect((await other.post(start)).status).toBe(409);

    // The attempt ends at that student's own closing time, everywhere.
    const { status, body } = await student.post(start);
    expect(status).toBe(201);
    expect(body.attempt.deadline).toBe(until.toISOString());
    expect((await student.get(`/api/student/exams/${examId}`)).body.attempt.deadline).toBe(until.toISOString());
    const { students } = (await teacher.get(`/api/exams/${examId}/results`)).body;
    const row = students.find((s: { id: string }) => s.id === studentId);
    expect([row.state, row.inProgress.deadline, row.lateClosesAt]).toEqual([
      'IN_PROGRESS',
      until.toISOString(),
      until.toISOString(),
    ]);
    await sweepGrading();
    expect((await student.get(`/api/student/tasks/${taskId}`)).status).toBe(200);

    expect((await teacher.put(late, { closesAt: null })).status).toBe(200);
    expect((await listed(student)).closed).toBe(true);
    const audits = await all('audit_logs', { action: 'LATE_ACCESS' });
    expect(audits.length).toBe(2);
  });

  it('is refused for an exam that never closes', async () => {
    const { teacher, studentId, examId } = await setup();
    const res = await teacher.put(`/api/exams/${examId}/students/${studentId}/late-access`, { closesAt: inHours(1) });
    expect(res.status).toBe(400);
  });

  it('keeps the model solution from a student who can take the exam again', async () => {
    const { teacher, student, studentId, examId, taskId } = await setup();
    await teacher.put(`/api/tasks/${taskId}/solutions/JS`, { code: 'print("SOLUTION_MARKER")' });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${taskId}/draft`, draftBody(fakeProgram({ out: 'x' })));
    await submitAndGrade(student, examId);
    await teacher.patch(`/api/exams/${examId}`, { resultsReleased: true, solutionsReleased: true });
    await update('exams', { id: examId }, { closesAt: inHours(-1) });
    const detail = async () => (await student.get(`/api/student/exams/${examId}/result/tasks/${taskId}`)).text;
    expect(await detail()).toContain('SOLUTION_MARKER');

    await teacher.put(`/api/exams/${examId}/students/${studentId}/extra-attempts`, { extraAttempts: 1 });
    expect(await detail()).toContain('SOLUTION_MARKER');
    await teacher.put(`/api/exams/${examId}/students/${studentId}/late-access`, { closesAt: inHours(1) });
    expect(await detail()).not.toContain('SOLUTION_MARKER');
    expect((await student.get(`/api/student/exams/${examId}/result`)).body.canRetake).toBe(true);
  });
});

describe('extending everyone taking the exam', () => {
  it('adds to the extensions of the listed students in progress only', async () => {
    const { teacher, student, studentId, examId } = await setup();
    const { userId: waiting } = await signup('s002');
    await student.post(`/api/student/exams/${examId}/attempts`);
    await teacher.put(`/api/exams/${examId}/students/${studentId}/time-extension`, { extraMinutes: 5 });
    const res = await teacher.post(`/api/exams/${examId}/time-extensions`, {
      studentIds: [studentId, waiting],
      addMinutes: 15,
    });
    expect([res.status, res.body]).toEqual([200, { extended: 1 }]);
    expect((await all('exam_time_extensions')).map((e) => [e.studentId, e.extraMinutes])).toEqual([[studentId, 20]]);
    await teacher.post(`/api/exams/${examId}/time-extensions`, { studentIds: [studentId], addMinutes: 600 });
    expect((await one('exam_time_extensions'))!.extraMinutes).toBe(600);
    expect((await teacher.post(`/api/exams/${examId}/time-extensions`, { studentIds: [], addMinutes: 5 })).body).toEqual({
      extended: 0,
    });
  });

  it('after a start, expired attempts wait for it', async () => {
    const { teacher, student, studentId, examId, taskId } = await setup();
    await student.post(`/api/student/exams/${examId}/attempts`);
    await update('exam_attempts', { examId }, { startedAt: inHours(-3) });
    holdSettling(60_000);
    await sweepGrading();
    const review = await student.get(`/api/student/exams/${examId}/attempt`);
    expect(review.status).toBe(200);
    expect(review.body.heldUntil).toBeTruthy();
    const results = (await teacher.get(`/api/exams/${examId}/results`)).body;
    expect(results.settlingHeldUntil).toBeTruthy();
    expect(results.students[0].state).toBe('IN_PROGRESS');

    await teacher.post(`/api/exams/${examId}/time-extensions`, { studentIds: [studentId], addMinutes: 300 });
    holdSettling(0);
    expect((await student.get(`/api/student/exams/${examId}/attempt`)).body.heldUntil).toBe(null);
    expect((await student.get(`/api/student/tasks/${taskId}`)).status).toBe(200);
  });

  it('a submit during that wait counts as made at the deadline; without one it is finalized afterwards', async () => {
    const { student, examId } = await setup();
    await student.post(`/api/student/exams/${examId}/attempts`);
    const startedAt = inHours(-3);
    await update('exam_attempts', { examId }, { startedAt });
    const { deadline } = (await student.get(`/api/student/exams/${examId}`)).body.attempt ?? {};
    expect(deadline).toBe(undefined); // finalized at once without a hold
    await waitForGradingIdle();

    await update('exam_attempts', { examId }, { status: 'IN_PROGRESS', submittedAt: null });
    holdSettling(60_000);
    const review = (await student.get(`/api/student/exams/${examId}/attempt`)).body;
    expect((await student.post(`/api/student/exams/${examId}/submit`)).status).toBe(202);
    expect((await one('exam_attempts'))!.submittedAt!.toISOString()).toBe(review.attempt.deadline);
    await waitForGradingIdle();
  });
});

describe('受験中の連絡', () => {
  it('reaches those taking the exam, with the deadline and corrected statements', async () => {
    const { teacher, student, examId, taskId } = await setup();
    const live = `/api/student/exams/${examId}/live`;
    expect((await student.get(live)).status).toBe(409);
    await student.post(`/api/student/exams/${examId}/attempts`);
    expect((await teacher.post(`/api/exams/${examId}/notices`, { body: '  ' })).status).toBe(400);
    expect((await teacher.post(`/api/exams/${examId}/notices`, { body: '問題1を直しました' })).status).toBe(201);
    const first = (await student.get(live)).body;
    expect(first.notices.map((n: { body: string }) => n.body)).toEqual(['問題1を直しました']);
    const opened = (await student.get(`/api/student/tasks/${taskId}`)).body;
    expect(first.statementVersions).toEqual({ [taskId]: opened.statementVersion });

    // A hidden test changes the task but not what the student reads.
    await teacher.post(`/api/tasks/${taskId}/test-cases`, { input: '9', expectedOutput: '9', isSample: false });
    expect((await student.get(live)).body.statementVersions).toEqual(first.statementVersions);
    expect((await student.get(`/api/student/tasks/${taskId}`)).body.taskVersion).not.toBe(opened.taskVersion);
    await teacher.patch(`/api/tasks/${taskId}`, { statementMarkdown: '訂正' });
    expect((await student.get(live)).body.statementVersions[taskId]).not.toBe(opened.statementVersion);

    const [notice] = (await teacher.get(`/api/exams/${examId}/results`)).body.notices;
    expect((await teacher.delete(`/api/exams/${examId}/notices/${notice.id}`)).status).toBe(204);
    expect((await student.get(live)).body.notices).toEqual([]);
    expect((await all('audit_logs', { action: 'EXAM_NOTICE' })).length).toBe(2);
  });

  it('is for the exam’s editors only', async () => {
    const { student, examId } = await setup();
    expect((await student.post(`/api/exams/${examId}/notices`, { body: 'x' })).status).toBe(403);
  });
});
