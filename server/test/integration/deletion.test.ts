import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  all,
  createExam,
  draftBody,
  fakeProgram,
  one,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  submitAndGrade,
} from './helpers.ts';

before(startServer);
after(stopServer);
beforeEach(resetDb);

const orders = async (examId: string) =>
  (await all('tasks', { examId }, 'order')).map((t) => [t.title, t.order]);

describe('the numbering after deletions', () => {
  it('closes the gap a deleted task leaves, and appends new, copied and imported tasks last', async () => {
    const { client: teacher } = await signupTeacher();
    const { examId } = await createExam(teacher, { tasks: [] });
    const ids: string[] = [];
    for (const title of ['A', 'B', 'C', 'D']) {
      const res = await teacher.post(`/api/exams/${examId}/tasks`, { title });
      expect(res.status).toBe(201);
      ids.push(res.body.task.id);
    }
    expect((await teacher.delete(`/api/tasks/${ids[1]}`)).status).toBe(204);
    expect(await orders(examId)).toEqual([['A', 0], ['C', 1], ['D', 2]]);

    // Rows with a gap from before the renumbering still append after the last.
    await teacher.patch(`/api/tasks/${ids[3]}`, { order: 7 });
    await teacher.post(`/api/tasks/${ids[0]}/duplicate`, {});
    expect((await orders(examId)).at(-1)).toEqual(['A（コピー）', 8]);
    expect((await teacher.delete(`/api/tasks/${ids[1]}`)).status).toBe(404);
  });

  it('does the same for test cases', async () => {
    const { client: teacher } = await signupTeacher();
    const { tasks } = await createExam(teacher);
    const url = `/api/tasks/${tasks[0].id}/test-cases`;
    // After the exam helper's own two cases.
    const [first] = await all('test_cases', { taskId: tasks[0].id }, 'order');
    await teacher.post(`${url}/bulk`, { cases: [{ input: '3', expectedOutput: '3' }] });
    await teacher.delete(`/api/test-cases/${first!.id}`);
    await teacher.post(url, { input: '4', expectedOutput: '4' });
    const rows = await all('test_cases', { taskId: tasks[0].id }, 'order');
    expect(rows.map((r) => [r.input, r.order])).toEqual([['10 20', 0], ['3', 1], ['4', 2]]);
  });
});

describe('deleting a task or exam students have answered', () => {
  it('reports what goes with it, and takes the task’s points out of the attempt total', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId: studentId } = await signup('s001');
    const { examId, tasks } = await createExam(teacher, { tasks: [{ points: 10 }, { points: 5 }] });
    const none = { students: 0, submissions: 0 };
    expect((await teacher.get(`/api/exams/${examId}/deletion-impact`)).body).toEqual({ ...none, answering: 0 });
    expect((await teacher.get(`/api/tasks/${tasks[0].id}/deletion-impact`)).body).toEqual(none);

    await student.post(`/api/student/exams/${examId}/attempts`);
    for (const t of tasks) {
      await student.put(`/api/student/tasks/${t.id}/draft`, draftBody(fakeProgram({ out: ['3', '30'] })));
    }
    // An answer in progress counts too, before anything is submitted.
    expect((await teacher.get(`/api/tasks/${tasks[0].id}/deletion-impact`)).body).toEqual({ students: 1, submissions: 0 });
    await submitAndGrade(student, examId);
    expect((await one('exam_attempts', { studentId })).score).toBe(15);
    expect((await teacher.get(`/api/exams/${examId}/deletion-impact`)).body).toEqual({ students: 1, submissions: 2, answering: 0 });
    expect((await student.get(`/api/exams/${examId}/deletion-impact`)).status).toBe(403);

    await teacher.delete(`/api/tasks/${tasks[0].id}`);
    expect((await one('exam_attempts', { studentId })).score).toBe(5);
    const results = await teacher.get(`/api/exams/${examId}/results`);
    expect(results.body.students[0].totalScore).toBe(5);
  });
});
