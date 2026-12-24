import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  count,
  createExam,
  draftBody,
  fakeJudge,
  fakeProgram,
  one,
  regradeAndWait,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  submitAndGrade,
  update,
} from './helpers.ts';

before(startServer);
after(stopServer);
beforeEach(resetDb);

const RIGHT = fakeProgram({ out: ['3', '30'] });
const WRONG = fakeProgram({ out: ['x', 'x'] });

// An exam with two tasks: the first saved with a wrong draft, the second never.
async function setup() {
  const { client: teacher } = await signupTeacher();
  const { client: student, userId: studentId } = await signup('s001');
  const exam = await createExam(teacher, { maxAttempts: 2, tasks: [{ points: 10 }, { points: 10 }] });
  await student.post(`/api/student/exams/${exam.examId}/attempts`);
  await student.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, draftBody(WRONG));
  const path = `/api/exams/${exam.examId}`;
  const attemptId: string = (await one('exam_attempts', { studentId })).id;
  const claim = (over: Record<string, unknown> = {}) =>
    student.post(`/api/student/exams/${exam.examId}/code-claims`, {
      attemptId,
      taskId: exam.tasks[0].id,
      code: RIGHT,
      note: '保存できませんでした',
      savedAt: new Date().toISOString(),
      ...over,
    });
  const result = async () => (await student.get(`/api/student/exams/${exam.examId}/result`)).body;
  const claims = async () => (await teacher.get(`${path}/code-claims`)).body.claims;
  const decide = (id: string, accept: boolean, reply = '') =>
    teacher.put(`${path}/code-claims/${id}/decision`, { accept, reply });
  return { teacher, student, studentId, ...exam, path, attemptId, claim, result, claims, decide };
}

describe('未保存コードの申告', () => {
  it('changes nothing until a teacher accepts it; then it is graded and the original is kept', async () => {
    const t = await setup();
    expect((await t.claim()).status).toBe(409); // still answering
    expect((await submitAndGrade(t.student, t.examId)).attempt.score).toBe(0);

    expect((await t.claim()).status).toBe(201);
    expect((await t.claim({ code: 'other' })).status).toBe(409); // once per task
    let result = await t.result();
    expect(result.attempt.score).toBe(0);
    expect(result).toMatchObject({ canClaim: true, claims: [{ taskId: t.tasks[0].id, status: 'PENDING', reply: '' }] });
    expect((await t.teacher.get('/api/exams/code-claims/pending/all')).body.exams).toEqual([
      { id: t.examId, title: 'テスト試験', count: 1 },
    ]);

    const [pending] = await t.claims();
    expect(pending).toMatchObject({
      studentNumber: 's001', attemptNumber: 1, note: '保存できませんでした', code: RIGHT, submittedCode: WRONG, submittedScore: 0,
    });
    expect((await t.decide(pending.id, true, '確認しました')).status).toBe(204);

    result = await t.result();
    expect(result.attempt.score).toBe(10);
    expect(result.perTask[0]).toMatchObject({ status: 'AC', score: 10 });
    expect(result.claims[0]).toMatchObject({ status: 'ACCEPTED', reply: '確認しました' });
    expect((await t.claims())[0]).toMatchObject({ submittedCode: WRONG, submittedScore: 0, acceptedScore: 10 });
    expect((await one('submissions', { attemptId: t.attemptId })).code).toBe(RIGHT);
    expect((await one('audit_logs', { action: 'CODE_CLAIM' })).detail).toContain('採用（1回目）：WA 0点 → AC 10点');
    expect((await t.decide(pending.id, true)).status).toBe(409);
    expect((await t.decide(pending.id, false)).status).toBe(409);
    expect((await t.teacher.get('/api/exams/code-claims/pending/all')).body.exams).toEqual([]);

    // A regrade takes the accepted code.
    const job = await regradeAndWait(t.teacher, `${t.path}/regrade`, t.examId, { scope: 'all' });
    expect(job).toMatchObject({ regraded: 1, changes: [] });
    expect((await t.result()).attempt.score).toBe(10);
  });

  it('adds a submission where nothing was handed in, and can be turned down first', async () => {
    const t = await setup();
    await submitAndGrade(t.student, t.examId);
    await t.claim({ taskId: t.tasks[1].id });
    const [c] = await t.claims();
    expect(c).toMatchObject({ submittedCode: null, submittedScore: null });
    expect((await t.decide(c.id, false, '確認できませんでした')).status).toBe(204);
    let result = await t.result();
    expect(result.claims[0]).toMatchObject({ status: 'REJECTED', reply: '確認できませんでした' });
    expect(result.attempt.score).toBe(0);
    expect(await count('submissions', { attemptId: t.attemptId })).toBe(1);

    expect((await t.decide(c.id, true)).status).toBe(204);
    result = await t.result();
    expect(result.perTask[1]).toMatchObject({ status: 'AC', score: 10 });
    expect(result.attempt.score).toBe(10);
    expect((await one('code_claims', { id: c.id })).original).toBe(null);
  });

  it('keeps the claim waiting while the attempt is graded or the judge is down', async () => {
    const t = await setup();
    fakeJudge.down = true;
    await t.student.post(`/api/student/exams/${t.examId}/submit`);
    expect((await t.claim()).status).toBe(201);
    const [c] = await t.claims();
    expect((await t.decide(c.id, true)).status).toBe(409);
    fakeJudge.down = false;
    await t.teacher.post('/api/admin/grading/retry');
    await expect.poll(async () => (await one('exam_attempts', { id: t.attemptId })).status).toBe('SUBMITTED');
    fakeJudge.down = true;
    expect((await t.decide(c.id, true)).status).toBe(503);
    fakeJudge.down = false;
    expect((await t.claims())[0].status).toBe('PENDING');
    expect((await one('submissions', { attemptId: t.attemptId })).code).toBe(WRONG);
  });

  it('refuses what is no unsaved code of one’s own ended attempt', async () => {
    const t = await setup();
    await submitAndGrade(t.student, t.examId);
    expect((await t.claim({ code: WRONG })).status).toBe(409); // what was submitted
    expect((await t.claim({ code: '  ' })).status).toBe(400);
    expect((await t.claim({ taskId: 'nope' })).status).toBe(404);
    const { client: other } = await signup('s002');
    const body = { attemptId: t.attemptId, taskId: t.tasks[0].id, code: RIGHT, savedAt: new Date().toISOString() };
    expect((await other.post(`/api/student/exams/${t.examId}/code-claims`, body)).status).toBe(404);
    expect((await other.get(`${t.path}/code-claims`)).status).toBe(403);

    await t.teacher.patch(t.path, { resultsReleased: true, solutionsReleased: true });
    expect((await t.claim()).status).toBe(409);
    expect((await t.result()).canClaim).toBe(false);
    await t.teacher.patch(t.path, { solutionsReleased: false });
    await update('exam_attempts', { id: t.attemptId }, { submittedAt: new Date(Date.now() - 25 * 3_600_000) });
    expect((await t.claim()).status).toBe(409);
    expect(await count('code_claims', {})).toBe(0);
  });

  it('is decided by the exam’s editors only, and goes with a 差し戻し', async () => {
    const t = await setup();
    await submitAndGrade(t.student, t.examId);
    await t.claim();
    const { client: viewer } = await signup('t002');
    await t.teacher.post('/api/admin/promote-to-teacher', { targetStudentNumber: 't002' });
    const [c] = (await viewer.get(`${t.path}/code-claims`)).body.claims;
    expect((await viewer.put(`${t.path}/code-claims/${c.id}/decision`, { accept: true })).status).toBe(403);
    expect((await viewer.get('/api/exams/code-claims/pending/all')).body.exams).toEqual([]);
    await t.teacher.delete(`${t.path}/students/${t.studentId}/results`);
    expect(await count('code_claims', {})).toBe(0);
  });
});

describe('試験全体への講評', () => {
  it('is written per attempt by an editor and shown to the student', async () => {
    const t = await setup();
    const url = `${t.path}/attempts/${t.attemptId}/feedback`;
    expect((await t.teacher.put(url, { comment: 'x' })).status).toBe(404); // not handed in yet
    await submitAndGrade(t.student, t.examId);
    expect((await t.teacher.put(url, { comment: ' よくできました ' })).body).toEqual({ feedback: 'よくできました' });
    expect((await t.result()).attempt.feedback).toBe('よくできました');
    const detail = (await t.teacher.get(`${t.path}/students/${t.studentId}/submission-detail`)).body;
    expect(detail.attempts[0]).toMatchObject({ id: t.attemptId, feedback: 'よくできました' });
    expect((await t.teacher.get(`${t.path}/feedback-comments`)).body.comments).toEqual([
      { taskId: '', comment: 'よくできました', count: 1 },
    ]);
    expect((await t.student.put(url, { comment: 'x' })).status).toBe(403);
    await t.teacher.put(url, { comment: '' });
    expect((await t.result()).attempt.feedback).toBe(null);
  });
});
