import { after, before, beforeEach, describe, it } from 'node:test';
import type { Submission } from '../../src/lib/dbTypes.ts';
import { expect, waitFor } from '../expect.ts';
import {
  createExam,
  draftBody,
  fakeJudge,
  fakeProgram,
  outcomes,
  sql,
  count,
  one,
  all,
  update,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  submitAndGrade,
  waitForGradingIdle,
  type Client,
} from './helpers.ts';
import { getGradingQueueStats, resumePendingGrading } from '../../src/lib/grading.ts';
import { sweepGrading } from '../../src/lib/gradingSweeper.ts';

before(startServer);
after(stopServer);
beforeEach(resetDb);

async function setup(opts: Parameters<typeof createExam>[1] = {}) {
  const { client: teacher } = await signupTeacher();
  const { client: student, userId: studentId } = await signup('s001');
  const exam = await createExam(teacher, opts);
  return { teacher, student, studentId, ...exam };
}

// Start (or resume) an attempt, save a draft for every task whose program
// prints `stdout` on the stand-in judge, final-submit, and wait for grading.
async function takeAndSubmit(
  student: Client,
  examId: string,
  tasks: Array<{ id: string; testCaseIds: string[] }>,
  stdout: string | string[],
) {
  const start = await student.post(`/api/student/exams/${examId}/attempts`);
  expect([200, 201]).toContain(start.status);
  for (const t of tasks) {
    const code = fakeProgram({ out: stdout });
    expect((await student.put(`/api/student/tasks/${t.id}/draft`, draftBody(code))).status).toBe(200);
  }
  return submitAndGrade(student, examId);
}

describe('exam listing and visibility', () => {
  it('a DRAFT exam is invisible and 404s for students', async () => {
    const { student, examId, tasks } = await setup({ publish: false });
    expect((await student.get('/api/student/exams')).body.exams).toEqual([]);
    expect((await student.get(`/api/student/exams/${examId}`)).status).toBe(404);
    expect((await student.post(`/api/student/exams/${examId}/attempts`)).status).toBe(404);
    expect((await student.get(`/api/student/tasks/${tasks[0].id}`)).status).toBe(404);
  });

  it('never sends a hidden test case’s expected output or the solution to the student', async () => {
    const { teacher, student, examId, tasks } = await setup({
      tasks: [{ cases: [['1 2', 'SAMPLE_OUT', true], ['3 4', 'HIDDEN_SECRET_OUT', false]] }],
    });
    await teacher.put(`/api/tasks/${tasks[0].id}/solutions/js`, { code: 'print("SOLUTION_MARKER")' });
    const leaks = (text: string) => text.includes('HIDDEN_SECRET_OUT') || text.includes('SOLUTION_MARKER');
    await student.post(`/api/student/exams/${examId}/attempts`);
    const res = await student.get(`/api/student/tasks/${tasks[0].id}`);
    expect(res.status).toBe(200);
    expect(res.text).toContain('SAMPLE_OUT');
    expect(res.text).not.toContain('HIDDEN_SECRET_OUT');
    // Every other student-facing read of the exam too.
    for (const path of [
      '/api/student/exams',
      `/api/student/exams/${examId}`,
      `/api/student/exams/${examId}/attempt`,
    ]) {
      expect((await student.get(path)).text, path).not.toContain('HIDDEN_SECRET_OUT');
    }
    const run = await student.post(`/api/student/tasks/${tasks[0].id}/run`, {
      compileFailed: false,
      outcomes: outcomes(tasks[0].testCaseIds, 'wrong'),
    });
    expect(run.status).toBe(200);
    expect(leaks(run.text)).toBe(false);
    expect(leaks(res.text)).toBe(false);

    // After grading: the submit/result summaries don't carry them either.
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(fakeProgram({ out: 'wrong' })));
    await submitAndGrade(student, examId);
    for (const path of ['/api/student/exams', `/api/student/exams/${examId}/result`]) {
      expect(leaks((await student.get(path)).text), path).toBe(false);
    }
  });
});

describe('attempt lifecycle', () => {
  it('the exam view and the review page carry the server clock with the deadline', async () => {
    const { student, examId } = await setup();
    await student.post(`/api/student/exams/${examId}/attempts`);
    for (const path of [`/api/student/exams/${examId}`, `/api/student/exams/${examId}/attempt`]) {
      const body = (await student.get(path)).body;
      expect(body.attempt.deadline, path).toBeTruthy();
      expect(Math.abs(Date.parse(body.serverNow) - Date.now()), path).toBeLessThan(5_000);
    }
  });

  it('starting is explicit and idempotent while in progress', async () => {
    const { student, studentId, examId } = await setup();
    expect(await count('exam_attempts')).toBe(0);
    await student.get(`/api/student/exams/${examId}`); // viewing never creates one
    expect(await count('exam_attempts')).toBe(0);

    const first = await student.post(`/api/student/exams/${examId}/attempts`);
    expect(first.status).toBe(201);
    expect(first.body.attempt.attemptNumber).toBe(1);
    const again = await student.post(`/api/student/exams/${examId}/attempts`);
    expect(again.status).toBe(200);
    expect(again.body.attempt.id).toBe(first.body.attempt.id);
    expect(await count('exam_attempts', { studentId })).toBe(1);
  });

  it('a task’s statement, inputs and run need an in-progress attempt', async () => {
    const { student, examId, tasks } = await setup();
    const run = () =>
      student.post(`/api/student/tasks/${tasks[0].id}/run`, {
        compileFailed: false,
        outcomes: outcomes(tasks[0].testCaseIds, ['3', '30']),
      });
    // Not started yet.
    expect((await student.get(`/api/student/tasks/${tasks[0].id}`)).status).toBe(409);
    expect((await run()).status).toBe(409);
    // Started.
    await student.post(`/api/student/exams/${examId}/attempts`);
    expect((await student.get(`/api/student/tasks/${tasks[0].id}`)).status).toBe(200);
    expect((await run()).status).toBe(200);
    // Submitted.
    await submitAndGrade(student, examId);
    expect((await student.get(`/api/student/tasks/${tasks[0].id}`)).status).toBe(409);
    expect((await run()).status).toBe(409);
  });

  it('a draft another screen changed is returned, not overwritten', async () => {
    const teacher = (await signupTeacher()).client;
    const student = (await signup('s001')).client;
    const { examId, tasks } = await createExam(teacher);
    await student.post(`/api/student/exams/${examId}/attempts`);
    const save = (code: string, expectedCode?: string | null) =>
      student.put(`/api/student/tasks/${tasks[0].id}/draft`, { ...draftBody(code), expectedCode });
    expect((await save('a', null)).status).toBe(200);
    expect((await save('b', 'a')).status).toBe(200);
    // A page that still knows 'a', and one opened before there was a draft.
    for (const behind of ['a', null]) {
      const res = await save('c', behind);
      expect(res.status).toBe(409);
      expect(res.body.draft).toMatchObject({ code: 'b', keystrokeCount: 5, timeSpentSeconds: 30 });
      expect((await one('task_drafts')).code).toBe('b');
    }
    // The same text is no conflict; neither is a page that doesn't say.
    expect((await save('b', 'a')).status).toBe(200);
    expect((await save('c')).status).toBe(200);
    // Two at once: one is saved, the other told.
    const both = await Promise.all([save('d', 'c'), save('e', 'c')]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('draft save requires an in-progress attempt and is never graded', async () => {
    const { student, examId, tasks } = await setup();
    expect((await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody('x'))).status).toBe(409);
    await student.post(`/api/student/exams/${examId}/attempts`);
    expect((await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody('v1'))).status).toBe(200);
    expect((await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody('v2'))).status).toBe(200);
    expect(await count('task_drafts')).toBe(1);
    expect((await one('task_drafts')).code).toBe('v2');
    expect(await count('submissions')).toBe(0);
    const task = await student.get(`/api/student/tasks/${tasks[0].id}`);
    expect(task.body.draft.code).toBe('v2');
  });

  it('run is an ephemeral preview: server judges, nothing is persisted', async () => {
    const { student, examId, tasks } = await setup();
    await student.post(`/api/student/exams/${examId}/attempts`);
    const res = await student.post(`/api/student/tasks/${tasks[0].id}/run`, {
      compileFailed: false,
      outcomes: outcomes(tasks[0].testCaseIds, ['3', '30']),
    });
    expect(res.status).toBe(200);
    expect(res.body.verdict.overallStatus).toBe('AC');
    expect(res.body.verdict.score).toBe(10);
    expect(await count('submissions')).toBe(0);
  });

  it('final submit locks the attempt at once, then the judge grades drafted tasks only', async () => {
    const { student, studentId, examId, tasks } = await setup({
      tasks: [{ points: 10 }, { points: 20 }, { points: 30 }],
    });
    await student.post(`/api/student/exams/${examId}/attempts`);
    const a = fakeProgram({ out: ['3', '30'] });
    const b = fakeProgram({ out: ['3', '31'] });
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(a));
    await student.put(`/api/student/tasks/${tasks[1].id}/draft`, draftBody(b));
    // tasks[2] never drafted → 未提出

    const res = await student.post(`/api/student/exams/${examId}/submit`);
    expect(res.status).toBe(202);
    expect(res.body.attempt.status).toBe('GRADING');
    // Locked immediately: no more drafts, no second submit.
    expect((await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody('late'))).status).toBe(409);
    expect((await student.post(`/api/student/exams/${examId}/submit`)).status).toBe(409);

    await waitForGradingIdle();
    const result = (await student.get(`/api/student/exams/${examId}/result`)).body;
    expect(result.grading).toBe(false);
    expect(result.attempt.score).toBe(10);
    expect(result.perTask.map((p: { status: string | null }) => p.status)).toEqual(['AC', 'WA', null]);

    // The judge ran exactly the saved drafts, test cases in order.
    expect(fakeJudge.runs.map((r) => [r.language, r.code])).toEqual([
      ['JS', a],
      ['JS', b],
    ]);
    expect(fakeJudge.runs[0].tests.map((t) => t.stdin)).toEqual(['1 2', '10 20']);

    const subs = await sql<Submission[]>`SELECT * FROM submissions WHERE "studentId" = ${studentId} ORDER BY score DESC`;
    expect(subs).toHaveLength(2);
    expect(subs[0]).toMatchObject({ taskId: tasks[0].id, overallStatus: 'AC', score: 10, code: a, keystrokeCount: 5 });
    const attempt = await one('exam_attempts', { studentId });
    expect(attempt).toMatchObject({ status: 'SUBMITTED', score: 10 });
  });

  it('whatever the client sends with the submit is ignored: only the saved draft is graded', async () => {
    const { student, examId, tasks } = await setup();
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(fakeProgram({ out: 'nope' })));
    const res = await student.post(`/api/student/exams/${examId}/submit`, {
      tasks: [{ taskId: tasks[0].id, compileFailed: false, outcomes: outcomes(tasks[0].testCaseIds, ['3', '30']) }],
      overallStatus: 'AC',
      score: 999,
    });
    expect(res.status).toBe(202);
    await waitForGradingIdle();
    const result = (await student.get(`/api/student/exams/${examId}/result`)).body;
    expect(result.attempt.score).toBe(0);
    expect(result.perTask[0].status).toBe('WA');
  });

  it('CE / TLE / MLE / RE from the judge become the stored verdicts', async () => {
    const { student, examId, tasks } = await setup({
      tasks: [{ points: 10 }, { points: 10 }, { points: 10 }, { points: 10 }],
    });
    await student.post(`/api/student/exams/${examId}/attempts`);
    const programs = [
      fakeProgram({ ce: 'syntax error' }),
      fakeProgram({ stage: 'tle' }),
      fakeProgram({ stage: 'mle' }),
      fakeProgram({ stage: 're' }),
    ];
    for (const [i, code] of programs.entries()) {
      await student.put(`/api/student/tasks/${tasks[i].id}/draft`, draftBody(code));
    }
    const result = await submitAndGrade(student, examId);
    expect(result.perTask.map((p: { status: string }) => p.status)).toEqual(['CE', 'TLE', 'MLE', 'WA']);
    expect(result.attempt.score).toBe(0);
  });
  it('partial credit is applied at final submit', async () => {
    const { student, examId, tasks } = await setup({
      tasks: [
        {
          points: 10,
          allowPartialCredit: true,
          cases: [['a', '1', true], ['b', '2', false], ['c', '3', false], ['d', '4', false]],
        },
      ],
    });
    const res = await takeAndSubmit(student, examId, tasks, ['1', '2', '3', 'x']);
    expect(res.perTask[0]).toMatchObject({ status: 'WA', score: 8 });
    expect(res.attempt.score).toBe(8);
  });
});

describe('Java preview', () => {
  it("judges the browser's outcomes (Demitasse), even while the judge is down", async () => {
    const { student, examId, tasks } = await setup({ tasks: [{ language: 'JAVA' }] });
    await student.post(`/api/student/exams/${examId}/attempts`);
    fakeJudge.down = true;
    const res = await student.post(`/api/student/tasks/${tasks[0].id}/run`, {
      compileFailed: false,
      outcomes: outcomes(tasks[0].testCaseIds, ['3', '30']),
    });
    fakeJudge.down = false;
    expect(res.status).toBe(200);
    expect(res.body.verdict.overallStatus).toBe('AC');
    expect(fakeJudge.runs).toEqual([]);
  });

  it('still runs a source-only request on the judge', async () => {
    const { student, examId, tasks } = await setup({ tasks: [{ language: 'JAVA' }] });
    await student.post(`/api/student/exams/${examId}/attempts`);
    const res = await student.post(`/api/student/tasks/${tasks[0].id}/run`, {
      code: fakeProgram({ out: ['3', '30'] }),
    });
    expect(res.body.verdict.overallStatus).toBe('AC');
    expect(fakeJudge.runs.length).toBe(1);
  });

  it('grades the saved Java draft on the judge, never from a preview', async () => {
    const { student, examId, tasks } = await setup({ tasks: [{ language: 'JAVA' }] });
    await student.post(`/api/student/exams/${examId}/attempts`);
    // The preview (browser outcomes) said AC; the judge runs the draft: WA.
    const preview = await student.post(`/api/student/tasks/${tasks[0].id}/run`, {
      compileFailed: false,
      outcomes: outcomes(tasks[0].testCaseIds, ['3', '30']),
    });
    expect(preview.body.verdict.overallStatus).toBe('AC');
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(fakeProgram({ out: 'wrong' })));
    const result = await submitAndGrade(student, examId);
    expect(result.perTask[0].status).toBe('WA');
  });

  it("returns each failing test case's stderr (capped) for the student's own page", async () => {
    const { student, examId, tasks } = await setup({ tasks: [{ language: 'JAVA' }] });
    await student.post(`/api/student/exams/${examId}/attempts`);
    const err = `Exception in thread "main" java.lang.ArithmeticException: / by zero\n${'x'.repeat(5000)}`;
    const res = await student.post(`/api/student/tasks/${tasks[0].id}/run`, {
      code: fakeProgram({ stage: 're', err }),
    });
    expect(res.status).toBe(200);
    const stderr: Record<string, string> = res.body.runtimeStderr;
    expect(Object.keys(stderr).sort()).toEqual([...tasks[0].testCaseIds].sort());
    for (const text of Object.values(stderr)) {
      expect(text.startsWith('Exception in thread "main" java.lang.ArithmeticException')).toBe(true);
      expect(text.length).toBe(2000);
    }
    // A test case that ran normally has no entry.
    const ok = await student.post(`/api/student/tasks/${tasks[0].id}/run`, {
      code: fakeProgram({ out: ['3', '30'], err: 'warning' }),
    });
    expect(ok.body.runtimeStderr).toEqual({});
  });
});

describe('while an attempt is grading', () => {
  // The stand-in judge is down, so the attempt stays GRADING (retrying) for
  // as long as the test needs — no race with a fast grader.
  it('blocks a new attempt, hides the score, and a 差し戻し then leaves nothing behind', async () => {
    const { teacher, student, studentId, examId, tasks } = await setup({ maxAttempts: null });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(fakeProgram({ out: ['3', '30'] })));
    fakeJudge.down = true;
    expect((await student.post(`/api/student/exams/${examId}/submit`)).status).toBe(202);
    await waitForGradingIdle(); // the first try failed; a retry is pending

    const row = (await student.get('/api/student/exams')).body.exams[0];
    expect(row).toMatchObject({ grading: true, canStart: false, latestScore: null });
    expect((await student.post(`/api/student/exams/${examId}/attempts`)).status).toBe(409);
    const result = (await student.get(`/api/student/exams/${examId}/result`)).body;
    expect(result).toMatchObject({ grading: true, canRetake: false });
    expect(result.attempt.score).toBeNull();

    // 差し戻し mid-grading, then the judge comes back and the retry runs.
    expect((await teacher.delete(`/api/exams/${examId}/students/${studentId}/results`)).status).toBe(204);
    fakeJudge.down = false;
    await waitFor(() => expect(getGradingQueueStats()).toMatchObject({ running: 0, queued: 0, retrying: 0 }), {
      timeout: 5000,
    });
    await waitForGradingIdle();
    expect(await count('exam_attempts')).toBe(0);
    expect(await count('submissions')).toBe(0);
  });
});

describe('retakes', () => {
  it('maxAttempts=1 blocks a second attempt', async () => {
    const { student, examId, tasks } = await setup({ maxAttempts: 1 });
    await takeAndSubmit(student, examId, tasks, ['3', '30']);
    expect((await student.post(`/api/student/exams/${examId}/attempts`)).status).toBe(409);
    const list = await student.get('/api/student/exams');
    expect(list.body.exams[0]).toMatchObject({ attemptsUsed: 1, canStart: false, latestScore: 10 });
  });

  it('the grade is the LATEST submitted attempt, not the best', async () => {
    const { teacher, student, examId, tasks } = await setup({ maxAttempts: null });
    await takeAndSubmit(student, examId, tasks, ['3', '30']); // 10
    const second = await takeAndSubmit(student, examId, tasks, 'wrong'); // 0
    expect(second.attempt.score).toBe(0);

    const result = await student.get(`/api/student/exams/${examId}/result`);
    expect(result.body.attempt).toMatchObject({ attemptNumber: 2, score: 0 });
    expect(result.body.attemptsUsed).toBe(2);
    expect(result.body.canRetake).toBe(true);

    const dash = await teacher.get(`/api/exams/${examId}/results`);
    const row = dash.body.students.find((s: { studentNumber: string }) => s.studentNumber === 's001');
    expect(row).toMatchObject({ totalScore: 0, attemptCount: 2 });

    // 受験の記録 lists every attempt, oldest first.
    const listed = (await student.get('/api/student/exams')).body.exams[0];
    expect(listed.attempts.map((a: { attemptNumber: number; score: number | null }) => [a.attemptNumber, a.score])).toEqual([
      [1, 10],
      [2, 0],
    ]);
  });

  it('hides the previous score on the dashboard while a retake is in progress', async () => {
    const { student, examId, tasks } = await setup({ maxAttempts: null });
    await takeAndSubmit(student, examId, tasks, ['3', '30']);
    expect((await student.get('/api/student/exams')).body.exams[0].latestScore).toBe(10);

    await student.post(`/api/student/exams/${examId}/attempts`);
    const during = (await student.get('/api/student/exams')).body.exams[0];
    expect(during.hasInProgress).toBe(true);
    expect(during.latestScore).toBeNull();
    expect(during.attempts).toEqual([expect.objectContaining({ attemptNumber: 1, score: null })]);
    // The exam view doesn't leak the prior evaluation either: no evaluation
    // field anywhere in it (keys, not text — a title may say "score").
    const keys: string[] = [];
    const collect = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(collect);
      else if (v && typeof v === 'object') {
        for (const [k, child] of Object.entries(v)) {
          keys.push(k);
          collect(child);
        }
      }
    };
    collect((await student.get(`/api/student/exams/${examId}`)).body);
    for (const field of ['score', 'latestScore', 'overallStatus', 'results', 'passedCount']) {
      expect(keys).not.toContain(field);
    }
  });

  it('submission-detail shows the latest attempt by default and earlier ones on request', async () => {
    const { teacher, student, studentId, examId, tasks } = await setup({ maxAttempts: null });
    await takeAndSubmit(student, examId, tasks, ['3', '30']); // attempt 1: 10
    await takeAndSubmit(student, examId, tasks, 'wrong'); // attempt 2: 0
    await student.post(`/api/student/exams/${examId}/attempts`); // attempt 3: in progress
    const base = `/api/exams/${examId}/students/${studentId}/submission-detail`;

    const latest = await teacher.get(base);
    expect(latest.status).toBe(200);
    expect(latest.body).toMatchObject({ attemptNumber: 2, latestAttemptNumber: 2 });
    // Only SUBMITTED attempts are listed (the in-progress 3rd is not).
    expect(latest.body.attempts.map((a: { attemptNumber: number; score: number }) => [a.attemptNumber, a.score])).toEqual([
      [1, 10],
      [2, 0],
    ]);
    expect(latest.body.tasks[0].overallStatus).toBe('WA');

    const first = await teacher.get(`${base}?attempt=1`);
    expect(first.body).toMatchObject({ attemptNumber: 1, latestAttemptNumber: 2 });
    expect(first.body.tasks[0]).toMatchObject({ overallStatus: 'AC', submitted: true });
    expect(first.body.tasks[0].keystrokeCount).toEqual(expect.any(Number));

    expect((await teacher.get(`${base}?attempt=3`)).status).toBe(404); // in progress
    expect((await teacher.get(`${base}?attempt=9`)).status).toBe(404);
    expect((await student.get(base)).status).toBe(403);
  });

  it('the result offers no retake once the exam has closed, even with attempts left', async () => {
    const { student, examId, tasks } = await setup({ maxAttempts: 2 });
    await takeAndSubmit(student, examId, tasks, ['3', '30']);
    expect((await student.get(`/api/student/exams/${examId}/result`)).body.canRetake).toBe(true);
    await update('exams', { id: examId }, { closesAt: new Date(Date.now() - 1000) });
    expect((await student.get(`/api/student/exams/${examId}/result`)).body.canRetake).toBe(false);
    expect((await student.post(`/api/student/exams/${examId}/attempts`)).status).toBe(409);
  });

  it('a per-student extra attempt lets one student retake past maxAttempts, keeping history', async () => {
    const { teacher, student, studentId, examId, tasks } = await setup({ maxAttempts: 1 });
    const { client: other } = await signup('s002');
    await takeAndSubmit(student, examId, tasks, ['3', '30']);
    await takeAndSubmit(other, examId, tasks, ['3', '30']);
    expect((await student.post(`/api/student/exams/${examId}/attempts`)).status).toBe(409);

    const grant = await teacher.put(`/api/exams/${examId}/students/${studentId}/extra-attempts`, { extraAttempts: 1 });
    expect(grant.status).toBe(200);

    const dash = (await student.get('/api/student/exams')).body.exams[0];
    expect(dash).toMatchObject({ maxAttempts: 2, attemptsUsed: 1, canStart: true });
    expect((await student.get(`/api/student/exams/${examId}/result`)).body).toMatchObject({ maxAttempts: 2, canRetake: true });
    const second = await takeAndSubmit(student, examId, tasks, 'wrong');
    expect(second.attempt).toMatchObject({ attemptNumber: 2, score: 0 });
    expect((await student.post(`/api/student/exams/${examId}/attempts`)).status).toBe(409);

    // Only the granted student; history kept; the results view reports it.
    expect((await other.post(`/api/student/exams/${examId}/attempts`)).status).toBe(409);
    const results = (await teacher.get(`/api/exams/${examId}/results`)).body;
    expect(results.exam.maxAttempts).toBe(1);
    const row = results.students.find((s: { studentNumber: string }) => s.studentNumber === 's001');
    expect(row).toMatchObject({ extraAttempts: 1, attemptCount: 2, totalScore: 0 });

    // 0 removes the grant.
    await teacher.put(`/api/exams/${examId}/students/${studentId}/extra-attempts`, { extraAttempts: 0 });
    expect((await student.get('/api/student/exams')).body.exams[0].maxAttempts).toBe(1);
  });

  it('extra attempts: rejected for unlimited exams, validated, teacher-only', async () => {
    const { teacher, student, studentId, examId } = await setup({ maxAttempts: null });
    const url = `/api/exams/${examId}/students/${studentId}/extra-attempts`;
    expect((await teacher.put(url, { extraAttempts: 1 })).status).toBe(400);
    expect((await teacher.put(url, { extraAttempts: -1 })).status).toBe(400);
    expect((await teacher.put(url, { extraAttempts: 0 })).status).toBe(200);
    expect((await student.put(url, { extraAttempts: 1 })).status).toBe(403);
  });

  it('a new attempt starts with no drafts (白紙開始)', async () => {
    const { student, examId, tasks } = await setup({ maxAttempts: null });
    await takeAndSubmit(student, examId, tasks, ['3', '30']);
    await student.post(`/api/student/exams/${examId}/attempts`);
    const task = await student.get(`/api/student/tasks/${tasks[0].id}`);
    expect(task.body.draft).toBeNull();
  });
});

describe('scheduling window', () => {
  it('before opensAt: visible but not startable, and its tasks are unreadable', async () => {
    const future = new Date(Date.now() + 3600_000).toISOString();
    const { student, examId, tasks } = await setup({ opensAt: future });
    const row = (await student.get('/api/student/exams')).body.exams[0];
    expect(row).toMatchObject({ notYetOpen: true, canStart: false });
    expect((await student.post(`/api/student/exams/${examId}/attempts`)).status).toBe(409);
    expect((await student.get(`/api/student/tasks/${tasks[0].id}`)).status).toBe(409);
  });

  it('after closesAt: no new attempt', async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const { student, examId } = await setup({ closesAt: past });
    expect((await student.get('/api/student/exams')).body.exams[0]).toMatchObject({ closed: true, canStart: false });
    expect((await student.post(`/api/student/exams/${examId}/attempts`)).status).toBe(409);
  });

  it('the attempt deadline is clamped to closesAt', async () => {
    const closesAt = new Date(Date.now() + 10 * 60_000);
    const { student, examId } = await setup({ timeLimitMinutes: 60, closesAt: closesAt.toISOString() });
    const res = await student.post(`/api/student/exams/${examId}/attempts`);
    expect(new Date(res.body.attempt.deadline).getTime()).toBe(closesAt.getTime());
  });
});

describe('auto-finalize at the deadline (maybeSettleAttempt)', () => {
  async function expire(studentId: string, minutesAgo: number) {
    await update('exam_attempts', { studentId, status: 'IN_PROGRESS' }, { startedAt: new Date(Date.now() - minutesAgo * 60_000) });
  }

  it('an expired attempt is settled on the next read and its drafts are graded on the judge', async () => {
    const { student, studentId, examId, tasks } = await setup({
      timeLimitMinutes: 30,
      tasks: [{ points: 10 }, { points: 10 }],
    });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(fakeProgram({ out: ['3', '30'] })));
    await expire(studentId, 31);

    const review = await student.get(`/api/student/exams/${examId}/attempt`);
    expect(review.status).toBe(409);
    await waitForGradingIdle();

    const attempt = await one('exam_attempts', { studentId });
    expect(attempt).toMatchObject({ status: 'SUBMITTED', score: 10 });
    // submittedAt is the deadline, not when it happened to be noticed.
    expect(attempt.submittedAt!.getTime()).toBe(attempt.startedAt.getTime() + 30 * 60_000);
    const subs = await all('submissions', { studentId });
    expect(subs).toHaveLength(1); // only the drafted task
    expect(subs[0]).toMatchObject({ taskId: tasks[0].id, overallStatus: 'AC', score: 10 });

    // The late client submit is refused rather than re-grading.
    expect((await student.post(`/api/student/exams/${examId}/submit`)).status).toBe(409);
  });

  it('a draft save after the deadline is refused (beyond a short grace) and the attempt settles', async () => {
    const { student, studentId, examId, tasks } = await setup({ timeLimitMinutes: 30 });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(fakeProgram({ out: ['3', '30'] })));
    await expire(studentId, 31);

    const late = await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody('late'));
    expect(late.status).toBe(409);
    await waitForGradingIdle();
    expect((await one('task_drafts')).code).not.toBe('late');
    expect(await one('exam_attempts', { studentId })).toMatchObject({
      status: 'SUBMITTED',
      score: 10,
    });
  });

  it('the save sent at time-up is accepted for a few seconds after the deadline and graded', async () => {
    const { student, studentId, examId, tasks } = await setup({ timeLimitMinutes: 30 });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await update('exam_attempts', { studentId }, { startedAt: new Date(Date.now() - 30 * 60_000 - 2_000) }); // 2s past
    const save = await student.put(
      `/api/student/tasks/${tasks[0].id}/draft`,
      draftBody(fakeProgram({ out: ['3', '30'] })),
    );
    expect(save.status).toBe(200);
    // The submit that follows is past the deadline: finalized at the deadline.
    expect((await student.post(`/api/student/exams/${examId}/submit`)).status).toBe(409);
    await waitForGradingIdle();
    const attempt = await one('exam_attempts', { studentId });
    expect(attempt).toMatchObject({ status: 'SUBMITTED', score: 10 });
    expect(attempt.submittedAt!.getTime()).toBe(attempt.startedAt.getTime() + 30 * 60_000);
  });

  it('nobody else closes the attempt before the last save has arrived', async () => {
    const { teacher, student, studentId, examId, tasks } = await setup({ timeLimitMinutes: 30 });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await update('exam_attempts', { studentId }, { startedAt: new Date(Date.now() - 30 * 60_000 - 2_000) }); // 2s past
    // A results page refreshing, the sweeper, and the student's other tab.
    await teacher.get(`/api/exams/${examId}/results`);
    await sweepGrading();
    await student.get('/api/student/exams');
    await student.get(`/api/student/exams/${examId}`);
    expect((await one('exam_attempts', { studentId })).status).toBe('IN_PROGRESS');
    const save = await student.put(
      `/api/student/tasks/${tasks[0].id}/draft`,
      draftBody(fakeProgram({ out: ['3', '30'] })),
    );
    expect(save.status).toBe(200);
    // The review page, opened after that save, ends it at the deadline.
    expect((await student.get(`/api/student/exams/${examId}/attempt`)).status).toBe(409);
    await waitForGradingIdle();
    const attempt = await one('exam_attempts', { studentId });
    expect(attempt).toMatchObject({ status: 'SUBMITTED', score: 10 });
    expect(attempt.submittedAt!.getTime()).toBe(attempt.startedAt.getTime() + 30 * 60_000);
  });

  it('the teacher results view also settles expired attempts', async () => {
    const { teacher, student, studentId, examId, tasks } = await setup({ timeLimitMinutes: 30 });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody('a'));
    await expire(studentId, 31);
    await teacher.get(`/api/exams/${examId}/results`); // settles → GRADING
    await waitForGradingIdle();
    const dash = await teacher.get(`/api/exams/${examId}/results`);
    const row = dash.body.students.find((s: { id: string }) => s.id === studentId);
    expect(row.attemptCount).toBe(1);
    expect(row.results[0].status).toBe('WA');
  });

  it('an unexpired attempt is left alone', async () => {
    const { student, studentId, examId } = await setup({ timeLimitMinutes: 30 });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await expire(studentId, 29);
    expect((await student.get(`/api/student/exams/${examId}/attempt`)).status).toBe(200);
    expect((await one('exam_attempts')).status).toBe('IN_PROGRESS');
  });

  it('a per-student time extension pushes the deadline out', async () => {
    const { teacher, student, studentId, examId } = await setup({ timeLimitMinutes: 30 });
    const ext = await teacher.put(`/api/exams/${examId}/students/${studentId}/time-extension`, { extraMinutes: 15 });
    expect(ext.status).toBe(200);
    await student.post(`/api/student/exams/${examId}/attempts`);
    await expire(studentId, 40); // past 30, within 45
    expect((await student.get(`/api/student/exams/${examId}/attempt`)).status).toBe(200);
    await expire(studentId, 46);
    expect((await student.get(`/api/student/exams/${examId}/attempt`)).status).toBe(409);
  });
});

describe('changes made while a student is answering', () => {
  const draft = { code: 'x', keystrokeCount: 0, pasteCount: 0, pastedCharCount: 0, timeSpentSeconds: 0 };

  it('a draft save reports the current deadline and whether the task changed', async () => {
    const { teacher, student, studentId, examId, tasks } = await setup({ timeLimitMinutes: 30, maxAttempts: 2 });
    const started = await student.post(`/api/student/exams/${examId}/attempts`);
    const taskId = tasks[0]!.id;
    const { taskVersion } = (await student.get(`/api/student/tasks/${taskId}`)).body;
    const save = async () => (await student.put(`/api/student/tasks/${taskId}/draft`, draft)).body;

    const before = await save();
    expect(before.taskVersion).toBe(taskVersion);
    expect(before.deadline).toBe(started.body.attempt.deadline);

    await teacher.put(`/api/exams/${examId}/students/${studentId}/time-extension`, { extraMinutes: 10 });
    const extended = await save();
    expect(Date.parse(extended.deadline) - Date.parse(before.deadline)).toBe(10 * 60_000);
    expect(extended.taskVersion).toBe(taskVersion);

    // What a student can't see doesn't count as a change …
    const [hidden] = await all('test_cases', { taskId, isSample: false });
    await teacher.patch(`/api/test-cases/${hidden!.id}`, { expectedOutput: 'secret' });
    expect((await save()).taskVersion).toBe(taskVersion);
    // … a corrected statement does.
    await teacher.patch(`/api/tasks/${taskId}`, { statementMarkdown: '訂正' });
    expect((await save()).taskVersion === taskVersion).toBe(false);
  });

  it('the review says how many attempts are left after this one', async () => {
    const { student, examId } = await setup({ timeLimitMinutes: 30, maxAttempts: 2 });
    await student.post(`/api/student/exams/${examId}/attempts`);
    expect((await student.get(`/api/student/exams/${examId}/attempt`)).body.attemptsLeftAfter).toBe(1);
  });
});

describe('差し戻し (teacher reset)', () => {
  it('wipes submissions, attempts and drafts so the student can start fresh', async () => {
    const { teacher, student, studentId, examId, tasks } = await setup({ maxAttempts: 1 });
    await takeAndSubmit(student, examId, tasks, ['3', '30']);
    expect((await student.post(`/api/student/exams/${examId}/attempts`)).status).toBe(409);

    const res = await teacher.delete(`/api/exams/${examId}/students/${studentId}/results`);
    expect(res.status).toBe(204);
    expect(await count('submissions', { studentId })).toBe(0);
    expect(await count('exam_attempts', { studentId })).toBe(0);
    expect(await count('task_drafts')).toBe(0);

    const restart = await student.post(`/api/student/exams/${examId}/attempts`);
    expect(restart.status).toBe(201);
    expect(restart.body.attempt.attemptNumber).toBe(1);
  });

  it('only affects the targeted student', async () => {
    const { teacher, student, studentId, examId, tasks } = await setup({ maxAttempts: 1 });
    const { client: other, userId: otherId } = await signup('s002');
    await takeAndSubmit(student, examId, tasks, ['3', '30']);
    await takeAndSubmit(other, examId, tasks, ['3', '30']);
    await teacher.delete(`/api/exams/${examId}/students/${studentId}/results`);
    expect(await count('exam_attempts', { studentId: otherId })).toBe(1);
    expect(await count('submissions', { studentId: otherId })).toBe(1);
  });

  it('is teacher-only', async () => {
    const { student, studentId, examId } = await setup();
    expect((await student.delete(`/api/exams/${examId}/students/${studentId}/results`)).status).toBe(403);
  });
});

describe('results export', () => {
  it('CSV has a UTF-8 BOM, the header row, and one row per student', async () => {
    const { teacher, student, examId, tasks } = await setup();
    await signup('s002'); // never takes it
    await takeAndSubmit(student, examId, tasks, ['3', '30']);
    const res = await teacher.get(`/api/exams/${examId}/results/csv`);
    expect(res.status).toBe(200);
    expect(res.text.charCodeAt(0)).toBe(0xfeff);
    const lines = res.text.slice(1).trim().split(/\r?\n/);
    expect(lines[0]).toContain('学籍番号');
    expect(lines[0]).toContain('合計点');
    expect(lines).toHaveLength(3);
    expect(lines.find((l) => l.startsWith('s001'))).toContain('10');
    expect(res.headers.get('content-disposition')).toContain("filename*=UTF-8''");
  });
});

describe('judge outage', () => {
  it('a submit during an outage is kept as GRADING and graded once the judge is back', async () => {
    const { teacher, student, studentId, examId, tasks } = await setup({ maxAttempts: 1 });
    // A granted extra attempt counts in the cap shown while grading, too.
    await teacher.put(`/api/exams/${examId}/students/${studentId}/extra-attempts`, { extraAttempts: 1 });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(fakeProgram({ out: ['3', '30'] })));

    fakeJudge.down = true;
    expect((await student.post(`/api/student/exams/${examId}/submit`)).status).toBe(202);
    await waitForGradingIdle(); // first try failed; a retry is pending
    const during = (await student.get(`/api/student/exams/${examId}/result`)).body;
    expect(during).toMatchObject({ grading: true, maxAttempts: 2, attemptsUsed: 1, canRetake: false });
    expect(await count('submissions')).toBe(0);

    fakeJudge.down = false;
    // What the sweeper / a restart does: the attempt is already queued
    // (waiting on its retry), so it isn't queued twice.
    expect(await resumePendingGrading()).toBe(0);
    await expect
      .poll(async () => (await one('exam_attempts', { studentId })).status, {
        timeout: 5_000,
      })
      .toBe('SUBMITTED');
    expect((await student.get(`/api/student/exams/${examId}/result`)).body.attempt.score).toBe(10);
    expect(await count('submissions')).toBe(1);
  });
});

describe('an exam made private while students are answering', () => {
  it('counts them for the teacher, tells the student why, and goes on when published again', async () => {
    const { teacher, student, examId, tasks } = await setup();
    const other = await signup('s002');
    await student.post(`/api/student/exams/${examId}/attempts`);
    expect((await teacher.get(`/api/exams/${examId}/deletion-impact`)).body).toMatchObject({ students: 1, answering: 1 });

    await teacher.patch(`/api/exams/${examId}`, { status: 'DRAFT' });
    const draft = `/api/student/tasks/${tasks[0].id}/draft`;
    for (const res of [
      await student.get(`/api/student/tasks/${tasks[0].id}`),
      await student.put(draft, draftBody('x')),
      await student.get(`/api/student/exams/${examId}/attempt`),
      await student.post(`/api/student/exams/${examId}/submit`),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.error).toContain('非公開');
    }
    // To anyone who isn't answering it, it doesn't exist.
    expect((await other.client.get(`/api/student/exams/${examId}`)).status).toBe(404);
    expect((await other.client.get(`/api/student/tasks/${tasks[0].id}`)).status).toBe(404);

    await teacher.patch(`/api/exams/${examId}`, { status: 'PUBLISHED' });
    expect((await student.put(draft, draftBody('x'))).status).toBe(200);
  });
});
