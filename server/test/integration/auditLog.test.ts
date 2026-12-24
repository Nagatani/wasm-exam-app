import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  Client,
  count,
  createExam,
  fakeProgram,
  one,
  regradeAndWait,
  resetDb,
  signup,
  signupTeacher,
  sql,
  startServer,
  stopServer,
  submitAndGrade,
} from './helpers.ts';

// 操作履歴 (lib/auditLog.ts): what teachers do to grades, exams and accounts
// is recorded with who did it, together with the change.

before(startServer);
after(stopServer);
beforeEach(resetDb);

interface Log {
  action: string;
  actionLabel: string;
  actorLabel: string;
  examTitle: string | null;
  subject: string | null;
  detail: string;
}
const logs = async (teacher: Client, query = ''): Promise<Log[]> =>
  (await teacher.get(`/api/admin/audit-logs${query}`)).body.logs;

async function takenExam(teacher: Client, student: Client) {
  const exam = await createExam(teacher, {});
  const start = await student.post(`/api/student/exams/${exam.examId}/attempts`, {});
  expect(start.status).toBe(201);
  await student.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, {
    code: fakeProgram({ out: ['3', '30'] }),
    keystrokeCount: 0,
    pasteCount: 0,
    pastedCharCount: 0,
    timeSpentSeconds: 0,
  });
  await submitAndGrade(student, exam.examId);
  return exam;
}

describe('操作履歴', () => {
  it('records accommodations, a regrade that changed a score, 差し戻し and the deletion', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId } = await signup('s001');
    const exam = await takenExam(teacher, student);
    const base = `/api/exams/${exam.examId}`;

    await teacher.put(`${base}/students/${userId}/time-extension`, { extraMinutes: 10 });
    // Setting the same value again changes nothing.
    await teacher.put(`${base}/students/${userId}/time-extension`, { extraMinutes: 10 });
    await teacher.put(`${base}/students/${userId}/extra-attempts`, { extraAttempts: 1 });
    await teacher.patch(`/api/tasks/${exam.tasks[0].id}`, { points: 77 });
    await regradeAndWait(teacher, `${base}/regrade`, exam.examId, { scope: 'all' });
    expect((await teacher.delete(`${base}/students/${userId}/results`)).status).toBe(204);
    expect((await teacher.delete(base)).status).toBe(204);

    const rows = await logs(teacher, `?examId=${exam.examId}`);
    expect(rows.map((r) => r.action).filter((a) => a !== 'EXAM_STATUS')).toEqual([
      'EXAM_DELETED',
      'RESULTS_RESET',
      'REGRADE',
      'TASK_CHANGED',
      'EXTRA_ATTEMPTS',
      'TIME_EXTENSION',
    ]);
    const of = (action: string) => rows.find((r) => r.action === action)!;
    expect(of('TIME_EXTENSION')).toMatchObject({ detail: '延長 0分 → 10分', subject: 's001 s001', actionLabel: '時間延長' });
    expect(of('REGRADE').detail).toMatch(/→ \S+ 77点/);
    expect(of('RESULTS_RESET').detail).toMatch(/受験 1件を削除（1回目 77点）/);
    // The exam's title outlives it.
    expect(of('EXAM_DELETED').examTitle).not.toBe(null);
    expect(of('EXAM_DELETED').actorLabel).toMatch(/^teacher01 /);
  });

  it('records account and role changes, never the password; a refused change leaves nothing', async () => {
    const { client: teacher } = await signupTeacher();
    await signup('s001');
    await signup('s002');
    const reissued = (await teacher.post('/api/students/reset-password', { studentNumber: 's001' })).body.initialPassword;
    await teacher.post('/api/students/display-names', { updates: [{ studentNumber: 's001', displayName: '山田 太郎' }] });
    await teacher.post('/api/students/set-disabled', { studentNumbers: ['s001'], disabled: true });
    await teacher.post('/api/admin/promote-to-teacher', { targetStudentNumber: 's002' });
    const before = await count('audit_logs');
    expect((await teacher.post('/api/students/set-disabled', { studentNumbers: ['teacher01'], disabled: true })).status).toBe(400);
    expect(await count('audit_logs')).toBe(before);

    const rows = await logs(teacher);
    expect(rows.map((r) => r.action)).toEqual(['TEACHER_PROMOTED', 'ACCOUNT_DISABLED', 'NAME_CHANGED', 'PASSWORD_REISSUED']);
    expect(rows[1].subject).toBe('s001 山田 太郎');
    expect(JSON.stringify(rows)).not.toContain(reissued);
    expect((await logs(teacher, `?q=${encodeURIComponent('変更前: s001')}`)).map((r) => r.action)).toEqual(['NAME_CHANGED']);
  });

  it('is for teachers only, and comes in pages', async () => {
    const { client: teacher, userId } = await signupTeacher();
    const { client: student } = await signup('s001');
    expect((await student.get('/api/admin/audit-logs')).status).toBe(403);
    await sql`
      INSERT INTO audit_logs ("actorId", "actorLabel", action, at)
      SELECT ${userId}, 'x', 'REGRADE', now() - n * interval '1 minute' FROM generate_series(1, 101) n`;
    const first = (await teacher.get('/api/admin/audit-logs')).body;
    expect([first.logs.length, first.hasMore]).toEqual([100, true]);
    const second = (await teacher.get('/api/admin/audit-logs?offset=100')).body;
    expect([second.logs.length, second.hasMore]).toEqual([1, false]);
    expect((await teacher.get('/api/admin/audit-logs?offset=-1')).status).toBe(400);
  });
});

describe('two editors at once', () => {
  it('refuses a save over a change its editor never saw, and only then', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false });
    const url = `/api/tasks/${exam.tasks[0].id}`;
    const { title, points } = (await teacher.get(url)).body.task;

    expect((await teacher.patch(url, { title: 'A', expected: { title } })).status).toBe(200);
    // Another field, though this editor is behind on the title.
    expect((await teacher.patch(url, { points: points + 1, expected: { points } })).status).toBe(200);
    const late = await teacher.patch(url, { title: 'B', expected: { title } });
    expect(late.status).toBe(409);
    expect(late.body.error).toMatch(/（タイトル）/);
    // The same change made twice is no conflict.
    expect((await teacher.patch(url, { title: 'A', expected: { title } })).status).toBe(200);
    expect((await one('tasks', { id: exam.tasks[0].id })).title).toBe('A');
  });

  it('exam settings, test cases and the solution alike', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false });
    const examUrl = `/api/exams/${exam.examId}`;
    const closesAt = '2027-01-01T00:00:00.000Z';
    expect((await teacher.patch(examUrl, { closesAt, expected: { closesAt: null } })).status).toBe(200);
    expect((await teacher.patch(examUrl, { closesAt: null, expected: { closesAt } })).status).toBe(200);
    expect((await teacher.patch(examUrl, { closesAt: '2027-02-01T00:00:00.000Z', expected: { closesAt } })).status).toBe(409);

    const testCase = `/api/test-cases/${exam.tasks[0].testCaseIds[0]}`;
    expect((await teacher.patch(testCase, { expectedOutput: 'x', expected: { expectedOutput: 'never' } })).status).toBe(409);

    const solution = `/api/tasks/${exam.tasks[0].id}/solutions/C`;
    const saved = (await teacher.get(`/api/tasks/${exam.tasks[0].id}`)).body.task.solutions[0]?.code ?? '';
    expect((await teacher.put(solution, { code: 'one', expectedCode: saved })).status).toBe(200);
    expect((await teacher.put(solution, { code: 'two', expectedCode: saved })).status).toBe(409);
    expect((await teacher.put(solution, { code: 'two', expectedCode: 'one' })).status).toBe(200);
  });
});

describe('what the database itself refuses', () => {
  const rejects = async (query: PromiseLike<unknown>) => {
    let error: unknown;
    try {
      await query;
    } catch (err) {
      error = err;
    }
    return (error as { code?: string } | undefined)?.code;
  };

  it('a second pending reset request, a second submission of a task in one attempt, values out of range', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId } = await signup('s001');
    const exam = await takenExam(teacher, student);
    await Promise.all([1, 2, 3].map(() => new Client().post('/api/auth/request-password-reset', { studentNumber: 's001' })));
    expect(await count('password_reset_requests', { userId, status: 'PENDING' })).toBe(1);

    const { attemptId } = await one('submissions', { studentId: userId });
    expect(
      await rejects(sql`
        INSERT INTO submissions ("examId", "taskId", "studentId", "attemptId", language, code, results, "overallStatus", score)
        SELECT "examId", "taskId", "studentId", ${attemptId}, language, code, results, "overallStatus", score FROM submissions`),
    ).toBe('23505');
    expect(await rejects(sql`UPDATE tasks SET points = -1 WHERE id = ${exam.tasks[0].id}`)).toBe('23514');
    expect(await rejects(sql`UPDATE exams SET "timeLimitMinutes" = 0 WHERE id = ${exam.examId}`)).toBe('23514');
  });
});

describe('practice history', () => {
  it('comes 30 at a time, latest first', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId } = await signup('s001');
    const exam = await createExam(teacher, { mode: 'PRACTICE' });
    const taskId = exam.tasks[0].id;
    await sql`
      INSERT INTO practice_submissions ("taskId", "studentId", language, code, results, "overallStatus", score, "submittedAt")
      SELECT ${taskId}, ${userId}, 'C', n::text, '[]', 'WA', 0, now() - n * interval '1 minute' FROM generate_series(1, 31) n`;
    const url = `/api/student/practice/tasks/${taskId}/submissions`;
    const first = (await student.get(url)).body;
    expect([first.submissions.length, first.hasMore, first.submissions[0].code]).toEqual([30, true, '1']);
    const second = (await student.get(`${url}?offset=30`)).body;
    expect([second.submissions.length, second.hasMore, second.submissions[0].code]).toEqual([1, false, '31']);
  });
});
