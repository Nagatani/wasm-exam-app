import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  createExam, draftBody, fakeProgram, outcomes, resetDb, signup, signupTeacher, startServer, stopServer, submitAndGrade,
} from './helpers.ts';

// 自分のコードを保存 (lib/studentCodeExport.ts).

before(startServer);
after(stopServer);
beforeEach(resetDb);

const STATEMENT = '問題文の目印';

async function setup() {
  const { client: teacher } = await signupTeacher();
  const { client: student } = await signup('s001');
  const { client: other } = await signup('s002');
  const courseId = (await teacher.post('/api/courses', { name: '基礎', term: '前期' })).body.course.id as string;
  await teacher.post(`/api/courses/${courseId}/enrollments`, { studentNumbers: ['s001'] });
  const practice = await createExam(teacher, { mode: 'PRACTICE', title: '演習', courseId });
  const task = practice.tasks[0]!;
  await teacher.patch(`/api/tasks/${task.id}`, { statementMarkdown: STATEMENT });
  const submit = (code: string, stdout: string[]) =>
    student.post(`/api/student/practice/tasks/${task.id}/submit`, {
      code, compileFailed: false, outcomes: outcomes(task.testCaseIds, stdout),
    });
  const exported = () => student.get(`/api/student/my-code?courseId=${courseId}`);
  return { teacher, student, other, courseId, practice, task, submit, exported };
}

describe('GET /api/student/my-code', () => {
  it('has the last correct practice code and the note, and statements only if the teacher says so', async () => {
    const { teacher, student, other, courseId, task, submit, exported } = await setup();
    expect((await exported()).body.exams).toEqual([]);
    await submit('correct', ['3', '30']);
    await submit('broken later', ['0', '0']);
    await student.put(`/api/student/practice/tasks/${task.id}/note`, { note: 'メモ' });

    const { body } = await exported();
    expect(body.course).toEqual({ name: '基礎', term: '前期' });
    expect(body.exams).toHaveLength(1);
    expect(body.exams[0].tasks[0]).toMatchObject({ number: 1, code: 'correct', status: 'AC', note: 'メモ', statement: null });

    await teacher.patch(`/api/courses/${courseId}`, { statementsInExport: true });
    expect((await exported()).body.exams[0].tasks[0].statement).toBe(STATEMENT);

    // Not another course's student, and nothing once it is archived.
    expect((await other.get(`/api/student/my-code?courseId=${courseId}`)).status).toBe(404);
    await teacher.put(`/api/courses/${courseId}/archived`, { archived: true });
    expect((await exported()).status).toBe(404);
  });

  it('has an exam only once its details are released and returned', async () => {
    const { teacher, student, courseId, exported } = await setup();
    const exam = await createExam(teacher, { title: '試験', courseId });
    const examUrl = `/api/exams/${exam.examId}`;
    await student.post(`/api/student/exams/${exam.examId}/attempts`);
    expect((await exported()).status).toBe(403); // while taking it
    const code = fakeProgram({ out: ['3', '30'] });
    await student.put(`/api/student/tasks/${exam.tasks[0]!.id}/draft`, draftBody(code));
    await submitAndGrade(student, exam.examId);

    expect((await exported()).body.exams).toEqual([]);
    await teacher.patch(examUrl, { resultsReleased: true, scoresHeld: true });
    expect((await exported()).body.exams).toEqual([]);
    await teacher.patch(examUrl, { scoresHeld: false });
    expect((await exported()).body.exams[0]).toMatchObject({ title: '試験', mode: 'EXAM', tasks: [{ code, status: 'AC' }] });
  });
});
