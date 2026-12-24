import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { anonymizeTargets, anonymizeUser } from '../../src/lib/anonymize.ts';
import { sql } from '../../src/lib/db.ts';
import {
  Client,
  count,
  createExam,
  draftBody,
  fakeProgram,
  one,
  PASSWORD,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  submitAndGrade,
} from './helpers.ts';

// Account upkeep by teachers: finding, renaming and disabling accounts,
// lockouts, and handing exams over.

before(startServer);
after(stopServer);
beforeEach(resetDb);

type Row = { studentNumber: string };
const numbers = (rows: Row[]) => rows.map((r) => r.studentNumber);
const login = (studentNumber: string, password = PASSWORD) =>
  new Client().post('/api/auth/login', { studentNumber, password });

describe('学籍番号 as typed', () => {
  it('full-width characters and spaces are the same account; a number that cannot be one says so', async () => {
    await signupTeacher();
    await signup('s2600-001');
    expect((await login(' ｓ２６００ー００１　')).status).toBe(200);
    // So are upper and lower case; the account keeps its spelling.
    const upper = await login('S2600-001');
    expect(upper.status).toBe(200);
    expect(upper.body.user.studentNumber).toBe('s2600-001');
    expect((await new Client().post('/api/auth/signup', { studentNumber: 'S2600-001', password: PASSWORD })).status).toBe(409);
    const bad = await login('学生1');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/半角/);
    // A short password says nothing about its length.
    expect((await login('s2600-001', 'short')).body.error).toBe('学籍番号またはパスワードが正しくありません。');
  });

  it('signup takes an optional name', async () => {
    await signupTeacher();
    const res = await new Client().post('/api/auth/signup', { studentNumber: 's001', password: PASSWORD, displayName: ' 山田 太郎 ' });
    expect(res.body.user.displayName).toBe('山田 太郎');
    expect((await new Client().post('/api/auth/signup', { studentNumber: 's002', password: PASSWORD })).body.user.displayName).toBe('s002');
  });
});

describe('upper and lower case in a list of numbers', () => {
  it('means the same accounts everywhere a teacher gives numbers', async () => {
    const { client: teacher } = await signupTeacher();
    await signup('s001');
    const course = (await teacher.post('/api/courses', { name: '1組' })).body.course;
    const bulk = await teacher.post('/api/students/bulk', {
      students: [
        { studentNumber: 'S001', displayName: '山田' },
        { studentNumber: 'X9', displayName: '短すぎる' },
      ],
    });
    expect(bulk.status).toBe(400);
    const again = await teacher.post('/api/students/bulk', {
      students: [
        { studentNumber: 'S001', displayName: '山田' },
        { studentNumber: 'B002', displayName: '佐藤' },
        { studentNumber: 'b002', displayName: '佐藤' },
      ],
    });
    expect(numbers(again.body.created)).toEqual(['B002']);
    expect(again.body.skipped).toEqual(['S001']);
    expect(again.body.nameDiffers).toEqual([{ studentNumber: 's001', current: 's001', roster: '山田' }]);
    const enrolled = await teacher.post(`/api/courses/${course.id}/enrollments`, { studentNumbers: ['S001', 'b002', 'C003'] });
    expect(enrolled.body).toMatchObject({ added: 2, notFound: ['C003'] });
    expect((await teacher.post('/api/students/display-names', { updates: [{ studentNumber: 'S001', displayName: '山田' }] })).body.updated).toBe(1);
    const disabled = await teacher.post('/api/students/set-disabled', { studentNumbers: ['S001', 'C003'], disabled: true });
    expect(disabled.body).toEqual({ changed: 1, notFound: ['C003'] });
    // Its slip isn't kept.
    await teacher.post('/api/students/set-disabled', { studentNumbers: ['b002'], disabled: true });
    expect((await one('users', { studentNumber: 'B002' })).initialPassword).toBe(null);
    expect((await one('users', { studentNumber: 's001' })).displayName).toBe('山田');
  });
});

describe('taking a teacher back to a student', () => {
  it('is an administrator’s, for an account without exams, never one’s own or an administrator’s', async () => {
    const { client: admin } = await signupTeacher();
    const { client: other, userId } = await signup('teacher02');
    await signup('teacher03');
    for (const n of ['teacher02', 'teacher03']) await admin.post('/api/admin/promote-to-teacher', { targetStudentNumber: n });
    const demote = (c: Client, n: string) => c.post('/api/admin/demote-teacher', { targetStudentNumber: n });
    expect((await demote(other, 'teacher03')).status).toBe(403);
    expect((await demote(admin, 'teacher01')).status).toBe(400);
    expect((await demote(admin, 'nobody')).status).toBe(404);

    const { examId } = await createExam(admin);
    await admin.post(`/api/exams/${examId}/editors`, { studentNumber: 'teacher02' });
    const { examId: own } = await createExam(other);
    const refused = await demote(admin, 'teacher02');
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('1 件');
    await admin.post('/api/admin/set-admin', { targetStudentNumber: 'teacher02', isAdmin: true });
    await admin.delete(`/api/exams/${own}`);
    expect((await demote(admin, 'teacher02')).status).toBe(409);
    await admin.post('/api/admin/set-admin', { targetStudentNumber: 'teacher02', isAdmin: false });

    expect((await demote(admin, 'teacher02')).body.user.role).toBe('STUDENT');
    // At once, and no longer a co-editor.
    expect((await other.get('/api/exams')).status).toBe(403);
    expect(await count('exam_editors', { userId })).toBe(0);
    expect((await demote(admin, 'teacher02')).status).toBe(404);
    expect((await admin.get('/api/admin/audit-logs?q=teacher02')).body.logs[0].actionLabel).toBe('教員から外す');
  });
});

describe('erasing who an account belonged to', () => {
  it('keeps the grades and takes the number and names out, 操作履歴 included', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId } = await signup('s001');
    const { examId, tasks } = await createExam(teacher);
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(fakeProgram({ out: ['3', '30'] })));
    await submitAndGrade(student, examId);
    for (const displayName of ['山田 旧姓', '山田 太郎']) {
      await teacher.post('/api/students/display-names', { updates: [{ studentNumber: 's001', displayName }] });
    }
    // Another number that begins the same is someone else.
    await signup('s0011');
    await teacher.post('/api/students/display-names', { updates: [{ studentNumber: 's0011', displayName: '別人' }] });

    await expect(anonymizeTargets(['s001'])).rejects.toThrow('有効なアカウント');
    await teacher.post('/api/students/set-disabled', { studentNumbers: ['s001'], disabled: true });
    await expect(anonymizeTargets(['s001', 'nobody'])).rejects.toThrow('見つかりません');
    const [target] = await anonymizeTargets(['s001', 'S001']);
    expect(target.id).toBe(userId);
    const number = await anonymizeUser(target.id);

    expect(await one('users', { id: userId })).toMatchObject({ studentNumber: number, displayName: '（消去済み）', initialPassword: null });
    const everything = JSON.stringify(await sql`SELECT * FROM audit_logs`);
    expect(everything).not.toMatch(/s001 |山田|旧姓/);
    expect(everything).toContain('s0011 別人');
    expect(everything).toContain(number);
    expect((await login('s001')).status).toBe(401);
    const row = (await teacher.get(`/api/exams/${examId}/results`)).body.students.find((r: Row) => r.studentNumber === number);
    expect(row.totalScore).toBe(10);
  });
});

describe('finding and renaming accounts', () => {
  it('searches numbers and names, spaces and wildcards aside', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('x900');
    const course = (await teacher.post('/api/courses', { name: '1組' })).body.course;
    await teacher.post('/api/students/bulk', {
      students: [
        { studentNumber: 's001', displayName: '山田　太郎' },
        { studentNumber: 's002', displayName: '佐藤 花子' },
      ],
      courseId: course.id,
    });
    const search = async (query: string) =>
      (await teacher.get(`/api/students/search?q=${encodeURIComponent(query)}`)).body.accounts;
    expect(numbers(await search('山田太'))).toEqual(['s001']);
    expect(numbers(await search('S00'))).toEqual(['s001', 's002']);
    expect(numbers(await search('teacher'))).toEqual(['teacher01']);
    expect(await search('%')).toEqual([]);
    expect(await search('')).toEqual([]);
    const [row] = await search('s001');
    expect(row).toMatchObject({ role: 'STUDENT', disabledAt: null });
    expect(row.courses.map((c: { name: string }) => c.name)).toEqual(['1組']);
    expect('passwordHash' in row || 'initialPassword' in row).toBe(false);
    expect((await teacher.get('/api/students/lookup?studentNumber=s002')).body.account.displayName).toBe('佐藤 花子');
    expect((await teacher.get('/api/students/lookup?studentNumber=s00')).status).toBe(404);
    expect((await student.get('/api/students/search?q=s')).status).toBe(403);
  });

  it('a roster reports names that differ, and the teacher takes them over', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const res = await teacher.post('/api/students/bulk', { students: [{ studentNumber: 's001', displayName: '山田' }] });
    expect(res.body.nameDiffers).toEqual([{ studentNumber: 's001', current: 's001', roster: '山田' }]);
    // Warm the session cache: the new name must show at once.
    await student.get('/api/auth/me');
    expect((await teacher.post('/api/students/display-names', { updates: [{ studentNumber: 's001', displayName: '山田' }] })).status).toBe(200);
    expect((await student.get('/api/auth/me')).body.user.displayName).toBe('山田');
    expect((await student.post('/api/students/display-names', { updates: [{ studentNumber: 's001', displayName: 'x' }] })).status).toBe(403);
  });

  it("a teacher's name is an administrator's to change", async () => {
    const { client: admin } = await signupTeacher();
    const { client: other } = await signup('teacher02');
    await admin.post('/api/admin/promote-to-teacher', { targetStudentNumber: 'teacher02' });
    const body = { updates: [{ studentNumber: 'teacher02', displayName: '鈴木' }] };
    expect((await other.post('/api/students/display-names', body)).status).toBe(403);
    expect((await admin.post('/api/students/display-names', body)).status).toBe(200);
  });
});

describe('disabling accounts', () => {
  it('signs the student out, refuses the login, and can be undone', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    expect((await student.get('/api/auth/me')).status).toBe(200);
    const res = await teacher.post('/api/students/set-disabled', { studentNumbers: ['s001', 'nobody'], disabled: true });
    expect(res.body).toEqual({ changed: 1, notFound: ['nobody'] });
    expect((await student.get('/api/auth/me')).status).toBe(401);
    // Told only to someone who knows the password.
    expect((await login('s001')).status).toBe(403);
    expect((await login('s001', 'wrongpassword')).status).toBe(401);
    expect(numbers((await teacher.get('/api/students/search?status=disabled')).body.accounts)).toEqual(['s001']);

    await teacher.post('/api/students/set-disabled', { studentNumbers: ['s001'], disabled: false });
    expect((await login('s001')).status).toBe(200);
  });

  it('leaves new exams but keeps the figures of an exam already taken', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    await signup('s002');
    const taken = await createExam(teacher);
    const later = await createExam(teacher);
    await student.post(`/api/student/exams/${taken.examId}/attempts`);
    await submitAndGrade(student, taken.examId);
    await teacher.post('/api/students/set-disabled', { studentNumbers: ['s001'], disabled: true });

    const listed = async (examId: string) =>
      numbers((await teacher.get(`/api/exams/${examId}/results`)).body.students);
    expect(await listed(taken.examId)).toEqual(['s001', 's002']);
    expect(await listed(later.examId)).toEqual(['s002']);

    const dashboard = (await teacher.get('/api/exams/dashboard')).body;
    expect(dashboard.overview.totalStudents).toBe(1);
    const rate = (id: string) => dashboard.courses[0].exams.find((e: { id: string }) => e.id === id).submissionRate;
    expect(rate(taken.examId)).toBe(50);
    expect(rate(later.examId)).toBe(0);
  });

  it("teachers' accounts are an administrator's, never one's own or another administrator's", async () => {
    const { client: admin } = await signupTeacher();
    const { client: other } = await signup('teacher02');
    await signup('teacher03');
    for (const n of ['teacher02', 'teacher03']) await admin.post('/api/admin/promote-to-teacher', { targetStudentNumber: n });
    const disable = (c: Client, n: string) => c.post('/api/students/set-disabled', { studentNumbers: [n], disabled: true });
    expect((await disable(other, 'teacher03')).status).toBe(403);
    expect((await disable(admin, 'teacher01')).status).toBe(400);
    await admin.post('/api/admin/set-admin', { targetStudentNumber: 'teacher02', isAdmin: true });
    expect((await disable(admin, 'teacher02')).status).toBe(400);
    expect((await disable(admin, 'teacher03')).status).toBe(200);
    expect((await admin.post('/api/admin/set-admin', { targetStudentNumber: 'teacher03', isAdmin: true })).status).toBe(400);
  });
});

describe('account lockouts', () => {
  it('are listed and lifted without changing the password', async () => {
    const { client: teacher } = await signupTeacher();
    await signup('s001');
    for (let i = 0; i < 10; i++) await login('s001', 'wrongpassword');
    expect((await login('s001')).status).toBe(429);
    const { locks } = (await teacher.get('/api/admin/login-locks')).body;
    expect(numbers(locks)).toEqual(['s001']);
    expect((await teacher.post('/api/admin/clear-account-lockout', { studentNumber: 's001' })).body).toEqual({ cleared: true });
    expect((await login('s001')).status).toBe(200);
    expect((await teacher.get('/api/admin/login-locks')).body.locks).toEqual([]);
    expect((await teacher.post('/api/admin/clear-account-lockout', { studentNumber: 's001' })).body).toEqual({ cleared: false });
  });
});

describe('handing exams over', () => {
  it('the creator gives one exam away and stays as a co-editor', async () => {
    const { client: admin } = await signupTeacher();
    const { client: owner, userId: ownerId } = await signup('teacher02');
    const { client: next, userId: nextId } = await signup('teacher03');
    for (const n of ['teacher02', 'teacher03']) await admin.post('/api/admin/promote-to-teacher', { targetStudentNumber: n });
    const { examId } = await createExam(owner);
    await owner.post(`/api/exams/${examId}/editors`, { studentNumber: 'teacher03' });

    expect((await next.put(`/api/exams/${examId}/creator`, { studentNumber: 'teacher03' })).status).toBe(403);
    expect((await owner.put(`/api/exams/${examId}/creator`, { studentNumber: 'nobody' })).status).toBe(404);
    expect((await owner.put(`/api/exams/${examId}/creator`, { studentNumber: 'teacher03' })).status).toBe(200);
    const { exam } = (await owner.get(`/api/exams/${examId}`)).body;
    expect(exam.createdBy.id).toBe(nextId);
    expect(exam.editors.map((e: { id: string }) => e.id)).toEqual([ownerId]);
    expect(exam.canManageEditors).toBe(false);
  });

  it('an administrator hands over everything a teacher made', async () => {
    const { client: admin } = await signupTeacher();
    const { client: owner } = await signup('teacher02');
    await admin.post('/api/admin/promote-to-teacher', { targetStudentNumber: 'teacher02' });
    const a = await createExam(owner);
    await createExam(owner);
    const body = { fromStudentNumber: 'teacher02', toStudentNumber: 'teacher01', keepAsEditor: false };
    expect((await owner.post('/api/admin/transfer-exams', body)).status).toBe(403);
    expect((await admin.post('/api/admin/transfer-exams', body)).body).toEqual({ transferred: 2 });
    expect((await owner.patch(`/api/exams/${a.examId}`, { title: 'x' })).status).toBe(403);
    expect((await one('exams', { id: a.examId })).createdById).toBe((await one('users', { studentNumber: 'teacher01' })).id);
  });
});
