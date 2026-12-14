import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  Client,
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
  waitForGradingIdle,
} from './helpers.ts';
import { sweepGrading } from '../../src/lib/gradingSweeper.ts';
import { clearHealthCache } from '../../src/lib/health.ts';
import { SELF_TEST_LANGUAGES } from '../../src/lib/selfTest.ts';

// Operational safety nets: health endpoints, the grading self-test, the
// grading sweeper, and what happens without a judge.

before(startServer);
after(stopServer);
beforeEach(resetDb);

describe('GET /api/health', () => {
  it('is public and reports DB + judge', async () => {
    const res = await new Client().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, db: 'ok', judge: 'ok' });
  });

  it('answers 503 while the judge is down', async () => {
    fakeJudge.down = true;
    clearHealthCache();
    const res = await new Client().get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false, db: 'ok', judge: 'error' });
  });
});

describe('POST /api/admin/self-test', () => {
  it('is teacher-only', async () => {
    await signupTeacher();
    const { client: student } = await signup('s001');
    expect((await student.post('/api/admin/self-test')).status).toBe(403);
    expect((await new Client().post('/api/admin/self-test')).status).toBe(401);
  });

  it('runs a reference program in every language through the judge', async () => {
    const { client: teacher } = await signupTeacher();
    const res = await teacher.post('/api/admin/self-test');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ db: 'ok', judge: 'ok' });
    expect(res.body.languages.map((l: { language: string }) => l.language)).toEqual([...SELF_TEST_LANGUAGES]);
    expect(fakeJudge.runs.map((r) => r.language)).toEqual([...SELF_TEST_LANGUAGES]);
    // The stand-in judge prints nothing for real code, so the verdict is WA:
    // the report says so instead of claiming success.
    expect(res.body.ok).toBe(false);
    expect(res.body.languages.every((l: { status: string }) => l.status === 'WA')).toBe(true);
  });

  it('reports the judge as down without running anything', async () => {
    const { client: teacher } = await signupTeacher();
    fakeJudge.down = true;
    const res = await teacher.post('/api/admin/self-test');
    expect(res.body).toMatchObject({ ok: false, judge: 'error', languages: [] });
  });
});

describe('grading sweeper', () => {
  async function inProgressAttempt(minutesAgo: number) {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId: studentId } = await signup('s001');
    const { examId, tasks } = await createExam(teacher, { timeLimitMinutes: 30 });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(fakeProgram({ out: ['3', '30'] })));
    await prisma.examAttempt.updateMany({
      where: { studentId },
      data: { startedAt: new Date(Date.now() - minutesAgo * 60_000) },
    });
    return { studentId };
  }

  it('finalizes and grades an expired attempt nobody looked at', async () => {
    const { studentId } = await inProgressAttempt(31);
    expect(await sweepGrading()).toEqual({ settled: 1, requeued: 0 });
    await waitForGradingIdle();
    expect(await prisma.examAttempt.findFirstOrThrow({ where: { studentId } })).toMatchObject({
      status: 'SUBMITTED',
      score: 10,
    });
  });

  it('leaves an unexpired attempt alone', async () => {
    const { studentId } = await inProgressAttempt(10);
    expect(await sweepGrading()).toEqual({ settled: 0, requeued: 0 });
    expect((await prisma.examAttempt.findFirstOrThrow({ where: { studentId } })).status).toBe('IN_PROGRESS');
  });

  it('re-queues a GRADING attempt that fell out of the queue, but only once the judge answers', async () => {
    const { studentId } = await inProgressAttempt(10);
    // As if it had used up its retries during an outage.
    await prisma.examAttempt.updateMany({ where: { studentId }, data: { status: 'GRADING', submittedAt: new Date() } });

    fakeJudge.down = true;
    expect(await sweepGrading()).toEqual({ settled: 0, requeued: 0 });

    fakeJudge.down = false;
    expect(await sweepGrading()).toEqual({ settled: 0, requeued: 1 });
    await waitForGradingIdle();
    expect((await prisma.examAttempt.findFirstOrThrow({ where: { studentId } })).status).toBe('SUBMITTED');
  });
});

describe('without a judge', () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.JUDGE_URL;
    process.env.JUDGE_URL = '';
    clearHealthCache();
  });
  afterEach(() => {
    process.env.JUDGE_URL = saved;
    clearHealthCache();
  });

  it('the publish check blocks an EXAM but not a browser-run practice set', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false });
    const examIssues = (await teacher.get(`/api/exams/${exam.examId}/publish-check`)).body.issues;
    expect(examIssues.filter((i: { message: string }) => i.message.includes('judge'))).toEqual([
      expect.objectContaining({ level: 'error' }),
    ]);

    const practice = await createExam(teacher, { mode: 'PRACTICE', publish: false });
    const practiceIssues = (await teacher.get(`/api/exams/${practice.examId}/publish-check`)).body.issues;
    expect(practiceIssues.some((i: { message: string }) => i.message.includes('judge'))).toBe(false);
  });

  it('a final submit is still recorded (GRADING) and nothing is lost', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId: studentId } = await signup('s001');
    const { examId, tasks } = await createExam(teacher);
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody('x'));
    expect((await student.post(`/api/student/exams/${examId}/submit`)).status).toBe(202);
    expect((await prisma.examAttempt.findFirstOrThrow({ where: { studentId } })).status).toBe('GRADING');
    expect(await prisma.taskDraft.count()).toBe(1);
    expect((await new Client().get('/api/health')).body).toEqual({ ok: false, db: 'ok', judge: 'disabled' });
  });

  it('browser-run practice submits still work', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const { tasks } = await createExam(teacher, { mode: 'PRACTICE' });
    const res = await student.post(`/api/student/practice/tasks/${tasks[0].id}/submit`, {
      code: 'console.log(3)',
      compileFailed: false,
      outcomes: [],
    });
    expect(res.status).toBe(201);
  });
});
