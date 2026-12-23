import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { createExam, resetDb, signup, signupTeacher, startServer, stopServer, count, one, all } from './helpers.ts';

// Per-exam edit rights (lib/examAccess.ts): the creator, co-editors and
// administrators edit; every other teacher only views.
before(startServer);
after(stopServer);
beforeEach(resetDb);

// teacher01 = bootstrap teacher (admin). t-owner / t-other are promoted,
// non-admin teachers; t-owner creates the exam.
async function setup() {
  const { client: admin } = await signupTeacher();
  const teacher = async (n: string) => {
    const { client } = await signup(n);
    expect((await admin.post('/api/admin/promote-to-teacher', { targetStudentNumber: n })).status).toBe(200);
    return client;
  };
  const owner = await teacher('t-owner');
  const other = await teacher('t-other');
  const { client: student, userId: studentId } = await signup('s001');
  const exam = await createExam(owner, { tasks: [{ title: 'Q1' }] });
  const testCaseId = exam.tasks[0].testCaseIds[0];
  return { admin, owner, other, student, studentId, exam, taskId: exam.tasks[0].id, testCaseId };
}

// Every write route of an existing exam, as (method, path, body).
function writes(examId: string, taskId: string, testCaseId: string, studentId: string): Array<[string, string, unknown?]> {
  return [
    ['PATCH', `/api/exams/${examId}`, { title: '変更' }],
    ['PUT', `/api/exams/${examId}/students/${studentId}/time-extension`, { extraMinutes: 5 }],
    ['PUT', `/api/exams/${examId}/students/${studentId}/extra-attempts`, { extraAttempts: 1 }],
    ['DELETE', `/api/exams/${examId}/students/${studentId}/results`],
    ['POST', `/api/exams/${examId}/tasks`, { order: 1, title: 'Q2', points: 10, language: 'JS' }],
    ['POST', `/api/exams/${examId}/tasks/import`, []],
    ['PATCH', `/api/tasks/${taskId}`, { title: '変更' }],
    ['POST', `/api/tasks/${taskId}/test-cases`, { input: '1', expectedOutput: '1', isSample: false }],
    ['POST', `/api/tasks/${taskId}/test-cases/bulk`, { cases: [] }],
    ['POST', `/api/tasks/${taskId}/test-cases/bulk-delete`, { ids: [testCaseId] }],
    ['POST', `/api/tasks/${taskId}/test-cases/bulk-sample`, { ids: [testCaseId], isSample: false }],
    ['PUT', `/api/tasks/${taskId}/solutions/JS`, { code: 'x' }],
    ['DELETE', `/api/tasks/${taskId}/solutions/JS`],
    ['POST', `/api/tasks/${taskId}/regrade`],
    ['POST', `/api/tasks/${taskId}/duplicate`],
    ['PATCH', `/api/test-cases/${testCaseId}`, { input: '9' }],
    ['DELETE', `/api/test-cases/${testCaseId}`],
    ['DELETE', `/api/tasks/${taskId}`],
    ['DELETE', `/api/exams/${examId}`],
  ];
}

describe('exam edit rights', () => {
  it('a teacher who is neither creator, co-editor nor admin can view but every write is a 403', async () => {
    const { other, exam, taskId, testCaseId, studentId } = await setup();
    // Reads stay open.
    const detail = await other.get(`/api/exams/${exam.examId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.exam).toMatchObject({ canEdit: false, canManageEditors: false, createdBy: { studentNumber: 't-owner' } });
    expect((await other.get(`/api/tasks/${taskId}`)).body.task).toMatchObject({ canEdit: false, examTitle: 'テスト試験', examMode: 'EXAM' });
    expect((await other.get(`/api/exams/${exam.examId}/results`)).status).toBe(200);
    const list = await other.get('/api/exams');
    expect(list.body.exams.map((e: { canEdit: boolean }) => e.canEdit)).toEqual([false]);

    for (const [method, path, body] of writes(exam.examId, taskId, testCaseId, studentId)) {
      const res = await other.request(method, path, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.error).toMatch(/閲覧のみ/);
    }
    // Nothing changed.
    expect((await one('exams', { id: exam.examId })).title).toBe('テスト試験');
    const tasks = await all('tasks', { examId: exam.examId });
    expect(tasks).toHaveLength(1);
    expect(await count('test_cases', { taskId: tasks[0]!.id })).toBe(2);
  });

  it('copying is not editing: a viewer may duplicate the exam, or a task into their own exam, but not into this one', async () => {
    const { other, exam, taskId } = await setup();
    const copy = await other.post(`/api/exams/${exam.examId}/duplicate`);
    expect(copy.status).toBe(201);
    const mine = await other.get(`/api/exams/${copy.body.exam.id}`);
    expect(mine.body.exam).toMatchObject({ canEdit: true, createdBy: { studentNumber: 't-other' } });
    expect((await other.post(`/api/tasks/${taskId}/duplicate`, { examId: copy.body.exam.id })).status).toBe(201);
    expect((await other.post(`/api/tasks/${taskId}/duplicate`, { examId: exam.examId })).status).toBe(403);
  });

  it('the creator adds a co-editor, who can then edit but not manage editors; removing them takes it back', async () => {
    const { owner, other, exam, taskId } = await setup();
    const add = await owner.post(`/api/exams/${exam.examId}/editors`, { studentNumber: 't-other' });
    expect(add.status).toBe(201);
    const detail = await other.get(`/api/exams/${exam.examId}`);
    expect(detail.body.exam).toMatchObject({
      canEdit: true,
      canManageEditors: false,
      editors: [{ studentNumber: 't-other' }],
    });
    expect((await other.patch(`/api/tasks/${taskId}`, { title: '共同で編集' })).status).toBe(200);
    expect((await other.get('/api/exams')).body.exams[0].canEdit).toBe(true);
    // A co-editor can't change the editor list.
    expect((await other.post(`/api/exams/${exam.examId}/editors`, { studentNumber: 'teacher01' })).status).toBe(403);
    expect((await other.delete(`/api/exams/${exam.examId}/editors/${add.body.editor.id}`)).status).toBe(403);

    expect((await owner.delete(`/api/exams/${exam.examId}/editors/${add.body.editor.id}`)).status).toBe(204);
    expect((await other.patch(`/api/tasks/${taskId}`, { title: 'もう一度' })).status).toBe(403);
  });

  it('only teachers can be co-editors, and the creator isn’t added to their own exam', async () => {
    const { owner, exam } = await setup();
    expect((await owner.post(`/api/exams/${exam.examId}/editors`, { studentNumber: 's001' })).status).toBe(404);
    expect((await owner.post(`/api/exams/${exam.examId}/editors`, { studentNumber: 'nobody' })).status).toBe(404);
    expect((await owner.post(`/api/exams/${exam.examId}/editors`, { studentNumber: 't-owner' })).status).toBe(400);
    expect((await owner.post(`/api/exams/${exam.examId}/editors`, { studentNumber: '' })).status).toBe(400);
    // Adding twice is harmless.
    expect((await owner.post(`/api/exams/${exam.examId}/editors`, { studentNumber: 't-other' })).status).toBe(201);
    expect((await owner.post(`/api/exams/${exam.examId}/editors`, { studentNumber: 't-other' })).status).toBe(201);
    expect(await count('exam_editors')).toBe(1);
    expect((await owner.post('/api/exams/no-such-exam/editors', { studentNumber: 't-other' })).status).toBe(404);
  });

  it('an administrator edits and manages every exam', async () => {
    const { admin, exam, taskId } = await setup();
    const detail = await admin.get(`/api/exams/${exam.examId}`);
    expect(detail.body.exam).toMatchObject({ canEdit: true, canManageEditors: true });
    expect((await admin.patch(`/api/tasks/${taskId}`, { title: '管理者が編集' })).status).toBe(200);
    expect((await admin.post(`/api/exams/${exam.examId}/editors`, { studentNumber: 't-other' })).status).toBe(201);
    expect((await admin.delete(`/api/exams/${exam.examId}`)).status).toBe(204);
  });

  it('a student still gets 403 everywhere, and a deleted exam takes its editors with it', async () => {
    const { owner, student, exam } = await setup();
    expect((await student.get(`/api/exams/${exam.examId}`)).status).toBe(403);
    expect((await student.post(`/api/exams/${exam.examId}/editors`, { studentNumber: 't-other' })).status).toBe(403);
    await owner.post(`/api/exams/${exam.examId}/editors`, { studentNumber: 't-other' });
    expect((await owner.delete(`/api/exams/${exam.examId}`)).status).toBe(204);
    expect(await count('exam_editors')).toBe(0);
  });
});

describe('administrators', () => {
  it('the bootstrap teacher is the first administrator; a promoted teacher is not', async () => {
    const { admin, owner } = await setup();
    expect((await admin.get('/api/auth/me')).body.user.isAdmin).toBe(true);
    expect((await owner.get('/api/auth/me')).body.user.isAdmin).toBe(false);
    const teachers = await owner.get('/api/admin/teachers');
    expect(teachers.status).toBe(200);
    const rows = teachers.body.teachers.map((t: { studentNumber: string; isAdmin: boolean }) => [t.studentNumber, t.isAdmin]);
    // (Sorted here: the database's collation decides where 't-other' goes.)
    expect(rows.sort()).toEqual([
      ['t-other', false],
      ['t-owner', false],
      ['teacher01', true],
    ]);
  });

  it('only an administrator grants or revokes it, only to teachers, and the last one can’t step down', async () => {
    const { admin, owner, other, exam } = await setup();
    expect((await owner.post('/api/admin/set-admin', { targetStudentNumber: 't-owner', isAdmin: true })).status).toBe(403);
    expect((await admin.post('/api/admin/set-admin', { targetStudentNumber: 's001', isAdmin: true })).status).toBe(404);
    expect((await admin.post('/api/admin/set-admin', { targetStudentNumber: 't-other' })).status).toBe(400);
    expect((await admin.post('/api/admin/set-admin', { targetStudentNumber: 'teacher01', isAdmin: false })).status).toBe(409);

    // Granting takes effect at once (the session cache is dropped).
    expect((await admin.post('/api/admin/set-admin', { targetStudentNumber: 't-other', isAdmin: true })).status).toBe(200);
    expect((await other.patch(`/api/exams/${exam.examId}`, { title: '管理者として' })).status).toBe(200);
    // With two, one may step down — and then loses the access.
    expect((await other.post('/api/admin/set-admin', { targetStudentNumber: 'teacher01', isAdmin: false })).status).toBe(200);
    expect((await admin.patch(`/api/exams/${exam.examId}`, { title: '元管理者' })).status).toBe(403);
    expect((await other.post('/api/admin/set-admin', { targetStudentNumber: 't-other', isAdmin: false })).status).toBe(409);
  });
});
