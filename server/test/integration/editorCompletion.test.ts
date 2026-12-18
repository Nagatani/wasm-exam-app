import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { createExam, one, resetDb, signup, signupTeacher, startServer, stopServer } from './helpers.ts';

// 入力補完 (exams.editorCompletion): a per-exam switch for the students'
// code editor, carried to every task page and kept by every copy.

before(startServer);
after(stopServer);
beforeEach(resetDb);

describe('editorCompletion', () => {
  it('is on by default and a teacher can turn it off', async () => {
    const { client: teacher } = await signupTeacher();
    const { examId } = await createExam(teacher);
    expect((await teacher.get(`/api/exams/${examId}`)).body.exam.editorCompletion).toBe(true);

    const res = await teacher.patch(`/api/exams/${examId}`, { editorCompletion: false });
    expect(res.status).toBe(200);
    expect(res.body.exam.editorCompletion).toBe(false);
    expect((await one('exams', { id: examId })).editorCompletion).toBe(false);
    expect((await teacher.patch(`/api/exams/${examId}`, { editorCompletion: 'no' })).status).toBe(400);

    const created = await teacher.post('/api/exams', {
      title: 'オフで作成',
      mode: 'PRACTICE',
      editorCompletion: false,
    });
    expect(created.body.exam.editorCompletion).toBe(false);
  });

  it("reaches the exam's and the practice set's task pages and the teacher's preview", async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const exam = await createExam(teacher);
    const practice = await createExam(teacher, { mode: 'PRACTICE' });
    await teacher.patch(`/api/exams/${exam.examId}`, { editorCompletion: false });

    expect((await student.post(`/api/student/exams/${exam.examId}/attempts`)).status).toBe(201);
    const examTask = await student.get(`/api/student/tasks/${exam.tasks[0]!.id}`);
    expect(examTask.status).toBe(200);
    expect(examTask.body.task.editorCompletion).toBe(false);

    const practiceTask = await student.get(`/api/student/practice/tasks/${practice.tasks[0]!.id}`);
    expect(practiceTask.body.task.editorCompletion).toBe(true);

    const preview = await teacher.get(`/api/tasks/${exam.tasks[0]!.id}`);
    expect(preview.body.task.examEditorCompletion).toBe(false);
  });

  it('is kept by duplicate and by export / import', async () => {
    const { client: teacher } = await signupTeacher();
    const { examId } = await createExam(teacher);
    await teacher.patch(`/api/exams/${examId}`, { editorCompletion: false });

    const copy = await teacher.post(`/api/exams/${examId}/duplicate`);
    expect((await one('exams', { id: copy.body.exam.id })).editorCompletion).toBe(false);
    const practiceCopy = await teacher.post(`/api/exams/${examId}/duplicate`, { as: 'PRACTICE' });
    expect((await one('exams', { id: practiceCopy.body.exam.id })).editorCompletion).toBe(false);

    const file = JSON.parse((await teacher.get(`/api/exams/${examId}/export`)).text);
    expect(file.exam.editorCompletion).toBe(false);
    const imported = await teacher.post('/api/exams/import', file);
    expect((await one('exams', { id: imported.body.exam.id })).editorCompletion).toBe(false);

    // A file exported before the setting existed imports with it on.
    delete file.exam.editorCompletion;
    const older = await teacher.post('/api/exams/import', file);
    expect(older.status).toBe(201);
    expect((await one('exams', { id: older.body.exam.id })).editorCompletion).toBe(true);
  });
});
