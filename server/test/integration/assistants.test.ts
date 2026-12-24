import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { createExam, count, outcomes, resetDb, signup, signupTeacher, startServer, stopServer } from './helpers.ts';

// TA (lib/assistants.ts) and the codes 似ている提出 compares (lib/submittedCodes.ts).

before(startServer);
after(stopServer);
beforeEach(resetDb);

const SECRET_CODE = 'print(12345) // 生徒のコード';

async function setup() {
  const { client: teacher } = await signupTeacher();
  const { client: student } = await signup('s001');
  const { client: ta } = await signup('ta01');
  const { course } = (await teacher.post('/api/courses', { name: 'A' })).body;
  await teacher.post(`/api/courses/${course.id}/enrollments`, { studentNumbers: ['s001'] });
  const exam = await createExam(teacher, { courseId: course.id });
  const set = await createExam(teacher, { courseId: course.id, mode: 'PRACTICE' });
  await student.post(`/api/student/practice/tasks/${set.tasks[0].id}/submit`, {
    code: SECRET_CODE, compileFailed: false, outcomes: outcomes(set.tasks[0].testCaseIds, 'まちがい'),
  });
  const addTa = (studentNumber = 'ta01') => teacher.post(`/api/courses/${course.id}/assistants`, { studentNumber });
  return { teacher, student, ta, course, exam, set, addTa };
}

describe('TA', () => {
  it('sees the progress of the course, without scores or codes, and nothing before or after', async () => {
    const { teacher, student, ta, course, exam, set, addTa } = await setup();
    const views = [exam, set].map((e) => `/api/student/assist/exams/${e.examId}`);
    for (const url of views) expect((await ta.get(url)).status).toBe(404);
    expect((await ta.get('/api/auth/me')).body.user.isAssistant).toBe(false);

    const added = await addTa();
    expect(added.status).toBe(201);
    expect(added.body.assistants).toHaveLength(1);
    expect((await ta.get('/api/auth/me')).body.user.isAssistant).toBe(true);
    const { courses } = (await ta.get('/api/student/assist/courses')).body;
    expect(courses).toHaveLength(1);
    expect(courses[0].exams).toHaveLength(2);

    await student.post(`/api/student/exams/${exam.examId}/attempts`);
    const taken = (await ta.get(views[0]!)).body.view;
    expect(taken.students).toHaveLength(1);
    expect(taken.students[0].state).toBe('IN_PROGRESS');
    const practice = await ta.get(views[1]!);
    expect(practice.body.view.students[0].tasks[0]).toEqual({ taskId: set.tasks[0].id, solved: false, submissionCount: 1 });
    const text = JSON.stringify([taken, practice.body]);
    for (const secret of ['12345', 'まちがい', 'core', 'points', 'activity', 'Password']) expect(text).not.toContain(secret);

    // Still a student everywhere else.
    for (const path of [`/api/exams/${exam.examId}/results`, `/api/exams/${set.examId}/practice-stats`, `/api/courses/${course.id}`]) {
      expect((await ta.get(path)).status).toBe(403);
    }
    expect((await student.get(views[0]!)).status).toBe(404);

    // Not published, archived, taken off: gone.
    await teacher.patch(`/api/exams/${set.examId}`, { status: 'DRAFT' });
    expect((await ta.get(views[1]!)).status).toBe(404);
    const { id } = added.body.assistants[0];
    expect((await teacher.delete(`/api/courses/${course.id}/assistants/${id}`)).status).toBe(204);
    expect((await ta.get(views[0]!)).status).toBe(404);
    expect((await ta.get('/api/student/assist/courses')).body.courses).toEqual([]);
    expect(await count('audit_logs', { action: 'COURSE_ASSISTANT' })).toBe(2);
  });

  it('is never a student of the course, nor a teacher', async () => {
    const { teacher, ta, course, exam, addTa } = await setup();
    expect((await addTa('s001')).status).toBe(409);
    expect((await addTa('teacher01')).status).toBe(400);
    expect((await addTa('nobody')).status).toBe(404);
    // Enrolled afterwards: a student of the course first.
    await addTa();
    await teacher.post(`/api/courses/${course.id}/enrollments`, { studentNumbers: ['ta01'] });
    expect((await ta.get(`/api/student/assist/exams/${exam.examId}`)).status).toBe(404);
  });
});

describe('the codes to compare', () => {
  it('are each student’s newest one, for teachers only', async () => {
    const { teacher, student, set } = await setup();
    const task = set.tasks[0];
    await student.post(`/api/student/practice/tasks/${task.id}/submit`, {
      code: 'newer', compileFailed: false, outcomes: outcomes(task.testCaseIds, '3'),
    });
    const url = `/api/exams/${set.examId}/tasks/${task.id}/submitted-codes`;
    const { body } = await teacher.get(url);
    expect(body.submissions.map((s: { studentNumber: string; code: string }) => [s.studentNumber, s.code])).toEqual([['s001', 'newer']]);
    expect((await student.get(url)).status).toBe(403);
  });
});
