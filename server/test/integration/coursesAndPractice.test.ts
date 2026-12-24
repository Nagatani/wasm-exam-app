import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  all,
  Client,
  createExam,
  draftBody,
  fakeJudge,
  fakeProgram,
  outcomes,
  regradeAndWait,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  sql,
  count,
  one,
} from './helpers.ts';

before(startServer);
after(stopServer);
beforeEach(resetDb);

describe('course (roster) scoping', () => {
  async function setup() {
    const { client: teacher } = await signupTeacher();
    const { client: enrolled, userId: enrolledId } = await signup('s001');
    const { client: outsider } = await signup('s002');
    const course = await teacher.post('/api/courses', { name: '演習A' });
    expect(course.status).toBe(201);
    const courseId: string = course.body.course.id;
    const enroll = await teacher.post(`/api/courses/${courseId}/enrollments`, {
      studentNumbers: ['s001', 'nobody', 'teacher01'],
    });
    expect(enroll.status).toBe(201);
    // A teacher's number isn't a STUDENT, so it's reported as not found.
    expect(enroll.body).toMatchObject({ added: 1, notFound: ['nobody', 'teacher01'] });

    const scoped = await createExam(teacher, { title: 'クラス限定', courseId });
    const open = await createExam(teacher, { title: '全員向け' });
    return { teacher, enrolled, enrolledId, outsider, courseId, scoped, open };
  }

  it('an enrolled student sees both exams, an outsider only the unscoped one', async () => {
    const { enrolled, outsider } = await setup();
    const titles = async (c: typeof enrolled) =>
      (await c.get('/api/student/exams')).body.exams.map((e: { title: string }) => e.title).sort();
    expect(await titles(enrolled)).toEqual(['クラス限定', '全員向け']);
    expect(await titles(outsider)).toEqual(['全員向け']);
  });

  it('an outsider gets 404 on every read/start of a course-scoped exam', async () => {
    const { outsider, scoped } = await setup();
    expect((await outsider.get(`/api/student/exams/${scoped.examId}`)).status).toBe(404);
    expect((await outsider.post(`/api/student/exams/${scoped.examId}/attempts`)).status).toBe(404);
    expect((await outsider.get(`/api/student/tasks/${scoped.tasks[0].id}`)).status).toBe(404);
    const run = await outsider.post(`/api/student/tasks/${scoped.tasks[0].id}/run`, { code: 'x' });
    expect(run.status).toBe(404);
    expect((await outsider.get(`/api/student/exams/${scoped.examId}/result`)).status).toBe(404);
  });

  it('the results dashboard of a course-scoped exam lists only enrollees', async () => {
    const { teacher, scoped, open } = await setup();
    const scopedRows = (await teacher.get(`/api/exams/${scoped.examId}/results`)).body.students;
    expect(scopedRows.map((s: { studentNumber: string }) => s.studentNumber)).toEqual(['s001']);
    const openRows = (await teacher.get(`/api/exams/${open.examId}/results`)).body.students;
    expect(openRows.map((s: { studentNumber: string }) => s.studentNumber).sort()).toEqual(['s001', 's002']);
  });

  it('a student promoted to teacher stays enrolled but drops out of the results and practice stats', async () => {
    const { teacher, enrolledId, courseId, scoped } = await setup();
    expect((await teacher.post('/api/admin/promote-to-teacher', { targetStudentNumber: 's001' })).status).toBe(200);
    expect(await count('enrollments', { courseId, userId: enrolledId })).toBe(1);
    expect((await teacher.get(`/api/exams/${scoped.examId}/results`)).body.students).toEqual([]);
    const practice = await createExam(teacher, { mode: 'PRACTICE', courseId });
    expect((await teacher.get(`/api/exams/${practice.examId}/practice-stats`)).body.students).toEqual([]);
  });

  it('enrolling the same students twice at once never fails', async () => {
    const { teacher, courseId } = await setup();
    await signup('s003');
    const results = await Promise.all(
      [0, 1].map(() => teacher.post(`/api/courses/${courseId}/enrollments`, { studentNumbers: ['s003'] })),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    const s003 = await one('users', { studentNumber: 's003' });
    expect(await count('enrollments', { courseId, userId: s003.id })).toBe(1);
  });

  it('unenrolling removes access', async () => {
    const { teacher, enrolled, enrolledId, courseId, scoped } = await setup();
    expect((await teacher.delete(`/api/courses/${courseId}/enrollments/${enrolledId}`)).status).toBe(204);
    expect((await enrolled.get(`/api/student/exams/${scoped.examId}`)).status).toBe(404);
  });
});

describe('bulk student provisioning', () => {
  it('with a courseId enrolls new and existing students, never an existing teacher', async () => {
    const { client: teacher } = await signupTeacher();
    await signup('s001');
    const courseId = (await teacher.post('/api/courses', { name: 'A' })).body.course.id;
    const res = await teacher.post('/api/students/bulk', {
      courseId,
      students: [
        { studentNumber: 's001', displayName: '既存' },
        { studentNumber: 's100', displayName: '新規' },
        { studentNumber: 'teacher01', displayName: '先生' },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.enrolled).toBe(2);
    const enrolled = await sql<{ studentNumber: string }[]>`
      SELECT u."studentNumber" FROM enrollments e JOIN users u ON u.id = e."userId" WHERE e."courseId" = ${courseId}`;
    expect(enrolled.map((e) => e.studentNumber).sort()).toEqual(['s001', 's100']);
  });

  it('two simultaneous bulk requests with the same new numbers: no 500, no duplicate accounts', async () => {
    const { client: teacher } = await signupTeacher();
    const body = { students: [{ studentNumber: 's200', displayName: '同時' }] };
    const statuses = (await Promise.all([0, 1].map(() => teacher.post('/api/students/bulk', body)))).map((r) => r.status);
    for (const s of statuses) expect([201, 409]).toContain(s);
    expect(await count('users', { studentNumber: 's200' })).toBe(1);
  });

  it('creates accounts with a one-time initial password and forces a change', async () => {
    const { client: teacher } = await signupTeacher();
    await signup('s001'); // already exists → skipped
    const res = await teacher.post('/api/students/bulk', {
      students: [
        { studentNumber: 's001', displayName: '既存' },
        { studentNumber: 's100', displayName: '新規 太郎' },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.text).toContain('s100');
    const created = await one('users', { studentNumber: 's100' });
    expect(created).toMatchObject({ role: 'STUDENT', mustChangePassword: true, displayName: '新規 太郎' });
    expect(created.initialPassword).toBeTruthy();
    const existing = await one('users', { studentNumber: 's001' });
    expect(existing.mustChangePassword).toBe(false);

    const c = new Client();
    const login = await c.post('/api/auth/login', { studentNumber: 's100', password: created.initialPassword });
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(true);
  });
});

describe('practice mode', () => {
  async function setup() {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId: studentId } = await signup('s001');
    const practice = await createExam(teacher, { title: '演習セット', mode: 'PRACTICE' });
    const exam = await createExam(teacher, { title: '本試験' });
    return { teacher, student, studentId, practice, exam };
  }

  it('can be created without a time limit (EXAM mode still requires one)', async () => {
    const { client: teacher } = await signupTeacher();
    expect((await teacher.post('/api/exams', { title: 'p', mode: 'PRACTICE' })).status).toBe(201);
    expect((await teacher.post('/api/exams', { title: 'e', mode: 'EXAM' })).status).toBe(400);
  });

  it('never leaks into the timed-exam flow (regression: 2026-09-18 mode leak)', async () => {
    const { student, practice } = await setup();
    const examTitles = (await student.get('/api/student/exams')).body.exams.map((e: { title: string }) => e.title);
    expect(examTitles).toEqual(['本試験']);
    expect((await student.get(`/api/student/exams/${practice.examId}`)).status).toBe(404);
    expect((await student.post(`/api/student/exams/${practice.examId}/attempts`)).status).toBe(404);
    expect(await count('exam_attempts')).toBe(0);
  });

  it('the practice list shows only practice sets, and exam tasks aren’t reachable through it', async () => {
    const { student, exam } = await setup();
    const list = (await student.get('/api/student/practice/exams')).body.exams;
    expect(list.map((e: { title: string }) => e.title)).toEqual(['演習セット']);
    expect((await student.get(`/api/student/practice/exams/${exam.examId}`)).status).toBe(404);
    expect((await student.get(`/api/student/practice/tasks/${exam.tasks[0].id}`)).status).toBe(404);
  });

  it('hides hidden expected output and exposes the AI hint settings', async () => {
    const { teacher, student } = await setup();
    const p = await createExam(teacher, {
      mode: 'PRACTICE',
      tasks: [{ cases: [['1', 'SAMPLE_OUT', true], ['2', 'HIDDEN_SECRET_OUT', false]] }],
    });
    await teacher.patch(`/api/tasks/${p.tasks[0].id}`, { aiHintEnabled: true, aiHintMaxStage: 2 });
    const res = await student.get(`/api/student/practice/tasks/${p.tasks[0].id}`);
    expect(res.status).toBe(200);
    expect(res.text).toContain('SAMPLE_OUT');
    expect(res.text).not.toContain('HIDDEN_SECRET_OUT');
    expect(res.body.task).toMatchObject({ aiHintEnabled: true, aiHintMaxStage: 2 });
  });

  it('never sends the hidden expected output or the solution through run, submit or history', async () => {
    const { teacher, student } = await setup();
    const p = await createExam(teacher, {
      mode: 'PRACTICE',
      tasks: [{ cases: [['1', 'SAMPLE_OUT', true], ['2', 'HIDDEN_SECRET_OUT', false]] }],
    });
    const t = p.tasks[0];
    await teacher.put(`/api/tasks/${t.id}/solutions/js`, { code: 'print("SOLUTION_MARKER")' });
    const leaks = (text: string) => text.includes('HIDDEN_SECRET_OUT') || text.includes('SOLUTION_MARKER');
    const body = { code: 'print(1)', compileFailed: false, outcomes: outcomes(t.testCaseIds, 'wrong') };

    const run = await student.post(`/api/student/practice/tasks/${t.id}/run`, body);
    expect(run.status).toBe(200);
    expect(leaks(run.text)).toBe(false);
    const submit = await student.post(`/api/student/practice/tasks/${t.id}/submit`, body);
    expect(submit.status).toBe(201);
    expect(leaks(submit.text)).toBe(false);
    for (const path of [
      `/api/student/practice/tasks/${t.id}`,
      `/api/student/practice/tasks/${t.id}/submissions`,
      `/api/student/practice/exams/${p.examId}`,
      '/api/student/practice/exams',
    ]) {
      const res = await student.get(path);
      expect(res.status, path).toBe(200);
      expect(leaks(res.text), path).toBe(false);
    }
  });

  it('a regrade keeps the original verdict and counts the new one, both ways', async () => {
    const { teacher, student, studentId, practice } = await setup();
    const t = practice.tasks[0];
    const submit = (code: string, stdout: string) =>
      student.post(`/api/student/practice/tasks/${t.id}/submit`, {
        code,
        compileFailed: false,
        outcomes: t.testCaseIds.map((testCaseId) => ({ testCaseId, stage: 'success', stdout })),
      });
    const progress = async () =>
      (await student.get(`/api/student/practice/exams/${practice.examId}`)).body.exam.tasks[0].progress;
    const stats = async () => (await teacher.get(`/api/exams/${practice.examId}/practice-stats`)).body;
    const regrade = () => regradeAndWait(teacher, `/api/exams/${practice.examId}/regrade`, practice.examId, { scope: 'stale' });

    // Prints 4 / 40: wrong until the expected outputs are corrected to that.
    await submit(fakeProgram({ out: ['old', 'old'] }), 'x');
    await submit(fakeProgram({ out: ['4', '40'] }), 'x');
    expect((await stats()).tasks[0].staleCount).toBe(0);
    await teacher.patch(`/api/test-cases/${t.testCaseIds[0]}`, { expectedOutput: '4' });
    await teacher.patch(`/api/test-cases/${t.testCaseIds[1]}`, { expectedOutput: '40' });
    // Only the latest one is worth running again.
    expect((await stats()).tasks[0].staleCount).toBe(1);
    expect((await teacher.get(`/api/tasks/${t.id}/usage`)).body.stale).toBe(1);
    expect(await progress()).toBe('attempted');

    const job = await regrade();
    expect(job).toMatchObject({ total: 1, regraded: 1, failures: [] });
    expect(job.changes[0]).toMatchObject({ studentId, attemptNumber: null, from: { status: 'WA' }, to: { status: 'AC' } });
    expect(await progress()).toBe('solved');
    expect((await student.get('/api/student/practice/review')).body.tasks).toEqual([]);
    const after = await stats();
    expect(after.tasks[0]).toMatchObject({ solvedCount: 1, staleCount: 0 });
    expect(after.exam.canEdit).toBe(true);
    const { submissions } = (await student.get(`/api/student/practice/tasks/${t.id}/submissions`)).body;
    expect(submissions[0]).toMatchObject({ overallStatus: 'AC', beforeRegrade: { status: 'WA', score: 0 } });
    expect(submissions[1]).toMatchObject({ overallStatus: 'WA', beforeRegrade: null });
    const [stored] = await sql`SELECT * FROM practice_submissions WHERE id = ${submissions[0].id}`;
    expect(stored).toMatchObject({ overallStatus: 'WA', regradedStatus: 'AC', currentStatus: 'AC' });

    // The other way: a later wrong try, then the AC stops being one.
    await submit(fakeProgram({ out: ['no', 'no'] }), 'x');
    await teacher.patch(`/api/test-cases/${t.testCaseIds[0]}`, { expectedOutput: '5' });
    expect(await progress()).toBe('solved');
    expect(await regrade()).toMatchObject({ total: 2 });
    expect(await progress()).toBe('attempted');
    expect((await student.get('/api/student/practice/review')).body.tasks.length).toBe(1);
  });

  it('a draft practice set and a course-scoped one are hidden from outsiders', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: outsider } = await signup('s002');
    const draft = await createExam(teacher, { mode: 'PRACTICE', publish: false });
    const courseId: string = (await teacher.post('/api/courses', { name: 'C組' })).body.course.id;
    const scoped = await createExam(teacher, { mode: 'PRACTICE', courseId });

    expect((await outsider.get('/api/student/practice/exams')).body.exams).toEqual([]);
    for (const set of [draft, scoped]) {
      expect((await outsider.get(`/api/student/practice/exams/${set.examId}`)).status).toBe(404);
      expect((await outsider.get(`/api/student/practice/tasks/${set.tasks[0].id}`)).status).toBe(404);
      const submit = await outsider.post(`/api/student/practice/tasks/${set.tasks[0].id}/submit`, {
        code: 'x',
        compileFailed: false,
        outcomes: outcomes(set.tasks[0].testCaseIds, 'x'),
      });
      expect(submit.status).toBe(404);
    }
    expect(await count('practice_submissions')).toBe(0);
  });

  it('run never persists; every submit is kept as history, newest first', async () => {
    const { student, practice } = await setup();
    const t = practice.tasks[0];
    const run = await student.post(`/api/student/practice/tasks/${t.id}/run`, {
      compileFailed: false,
      outcomes: outcomes(t.testCaseIds, 'x'),
    });
    expect(run.status).toBe(200);
    expect(await count('practice_submissions')).toBe(0);

    const s1 = await student.post(`/api/student/practice/tasks/${t.id}/submit`, {
      code: 'first',
      compileFailed: false,
      outcomes: outcomes(t.testCaseIds, 'wrong'),
    });
    expect(s1.status).toBe(201);
    expect(s1.body.verdict.overallStatus).toBe('WA');
    const afterWa = (await student.get(`/api/student/practice/exams/${practice.examId}`)).body.exam.tasks;
    expect(afterWa.map((x: { progress: string }) => x.progress)).toEqual(['attempted']);
    const s2 = await student.post(`/api/student/practice/tasks/${t.id}/submit`, {
      code: 'second',
      compileFailed: false,
      outcomes: outcomes(t.testCaseIds, ['3', '30']),
    });
    expect(s2.body.verdict.overallStatus).toBe('AC');

    const history = (await student.get(`/api/student/practice/tasks/${t.id}/submissions`)).body.submissions;
    expect(history.map((h: { code: string }) => h.code)).toEqual(['second', 'first']);
    // The set's task list carries the student's own progress (solved after the AC)…
    const tasks = (await student.get(`/api/student/practice/exams/${practice.examId}`)).body.exam.tasks;
    expect(tasks.map((x: { progress: string }) => x.progress)).toEqual(['solved']);
    // …and another student's view is unaffected.
    const { client: other } = await signup('s002');
    const otherTasks = (await other.get(`/api/student/practice/exams/${practice.examId}`)).body.exam.tasks;
    expect(otherTasks.map((x: { progress: string }) => x.progress)).toEqual(['none']);
    // Practice submissions never touch the exam flow's tables.
    expect(await count('submissions')).toBe(0);
  });

  it("Java: run judges the browser's outcomes; submit always runs the code on the judge", async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const set = await createExam(teacher, { mode: 'PRACTICE', tasks: [{ language: 'JAVA' }] });
    const t = set.tasks[0];
    const claimed = { compileFailed: false, outcomes: outcomes(t.testCaseIds, ['3', '30']) };
    const run = await student.post(`/api/student/practice/tasks/${t.id}/run`, claimed);
    expect(run.body.verdict.overallStatus).toBe('AC');
    expect(fakeJudge.runs).toEqual([]);
    // Outcomes sent with a submit are ignored: the judge runs the code.
    const submit = await student.post(`/api/student/practice/tasks/${t.id}/submit`, {
      ...claimed,
      code: fakeProgram({ out: 'wrong' }),
    });
    expect(submit.status).toBe(201);
    expect(submit.body.verdict.overallStatus).toBe('WA');
    expect(fakeJudge.runs.length).toBe(1);
    // Without a judge a Java submit is refused, never judged from the browser.
    fakeJudge.down = true;
    const down = await student.post(`/api/student/practice/tasks/${t.id}/submit`, {
      ...claimed,
      code: fakeProgram({ out: ['3', '30'] }),
    });
    fakeJudge.down = false;
    expect(down.status).toBe(502);
    expect(await count('practice_submissions')).toBe(1);
  });

  it('submit requires code', async () => {
    const { student, practice } = await setup();
    const t = practice.tasks[0];
    const res = await student.post(`/api/student/practice/tasks/${t.id}/submit`, {
      compileFailed: false,
      outcomes: outcomes(t.testCaseIds, 'x'),
    });
    expect(res.status).toBe(400);
  });

  it('a student only ever sees their own history', async () => {
    const { student, practice } = await setup();
    const { client: other } = await signup('s002');
    const t = practice.tasks[0];
    await student.post(`/api/student/practice/tasks/${t.id}/submit`, {
      code: 'mine',
      compileFailed: false,
      outcomes: outcomes(t.testCaseIds, 'x'),
    });
    expect((await other.get(`/api/student/practice/tasks/${t.id}/submissions`)).body.submissions).toEqual([]);
  });

  it('bounds the code and the outputs a submission stores, whatever the browser reports', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const { tasks } = await createExam(teacher, { mode: 'PRACTICE' });
    const cases = await all('test_cases', { taskId: tasks[0].id }, 'order');
    const submit = (code: string) =>
      student.post(`/api/student/practice/tasks/${tasks[0].id}/submit`, {
        code,
        compileFailed: false,
        outcomes: cases.map((tc) => ({ testCaseId: tc.id, stage: 'runtime_error', stdout: 'x'.repeat(1_000_000) })),
      });
    expect((await submit('x'.repeat(200_001))).status).toBe(400);
    expect((await submit('x')).status).toBe(201);
    const stored = await one('practice_submissions', {});
    expect(JSON.stringify(stored.results).length).toBeLessThan(10_000);
  });

  it('practice-stats aggregates submitters, solves and per-student history for the teacher', async () => {
    const { teacher, student, studentId, practice, exam } = await setup();
    const { client: other } = await signup('s002');
    await signup('s003'); // never submits
    const t = practice.tasks[0];
    const submit = (c: typeof student, stdout: string | string[], code: string) =>
      c.post(`/api/student/practice/tasks/${t.id}/submit`, {
        code,
        compileFailed: false,
        outcomes: outcomes(t.testCaseIds, stdout),
      });
    await submit(student, 'wrong', 'a1');
    await submit(student, ['3', '30'], 'a2'); // s001 solves on the 2nd try
    await submit(other, 'wrong', 'b1'); // s002 tries once, fails

    const stats = await teacher.get(`/api/exams/${practice.examId}/practice-stats`);
    expect(stats.status).toBe(200);
    expect(stats.body.tasks[0]).toMatchObject({ submissionCount: 3, submitterCount: 2, solvedCount: 1 });
    const byNumber = Object.fromEntries(
      stats.body.students.map((r: { studentNumber: string }) => [r.studentNumber, r]),
    );
    expect(byNumber.s001).toMatchObject({ solvedCount: 1, submissionCount: 2 });
    expect(byNumber.s001.tasks[0]).toMatchObject({ solved: true, bestScore: 10, lastStatus: 'AC' });
    expect(byNumber.s002.tasks[0]).toMatchObject({ solved: false, submissionCount: 1, lastStatus: 'WA' });
    expect(byNumber.s003.tasks[0]).toMatchObject({ submissionCount: 0, bestScore: null, lastSubmittedAt: null });

    const history = await teacher.get(
      `/api/exams/${practice.examId}/practice-stats/students/${studentId}/tasks/${t.id}`,
    );
    expect(history.body.submissions.map((h: { code: string }) => h.code)).toEqual(['a2', 'a1']);

    // EXAM-mode exams have no practice stats; students can't read them.
    expect((await teacher.get(`/api/exams/${exam.examId}/practice-stats`)).status).toBe(400);
    expect((await student.get(`/api/exams/${practice.examId}/practice-stats`)).status).toBe(403);
    expect(
      (await teacher.get(`/api/exams/${practice.examId}/practice-stats/students/${studentId}/tasks/${exam.tasks[0].id}`)).status,
    ).toBe(404);
  });

  it('the exam-flow task routes 404 on practice tasks', async () => {
    const { student, practice } = await setup();
    const id = practice.tasks[0].id;
    expect((await student.get(`/api/student/tasks/${id}`)).status).toBe(404);
    expect((await student.put(`/api/student/tasks/${id}/draft`, draftBody('x'))).status).toBe(404);
    expect((await student.post(`/api/student/tasks/${id}/run`, { code: 'x' })).status).toBe(404);
  });
});
