import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { count, createExam, one, outcomes, resetDb, signup, signupTeacher, startServer, stopServer, type Client, importFile } from './helpers.ts';

// 開始の合言葉 (exams.startCode), a teacher's comments on practice
// submissions (practice_feedback) and what a student may read after solving a
// practice task (lib/practiceExplanation.ts).

before(startServer);
after(stopServer);
beforeEach(resetDb);

const SOLUTION = 'print(1 + 2) // 解答例の目印';

async function submit(student: Client, task: { id: string; testCaseIds: string[] }, stdout: string | string[]) {
  const res = await student.post(`/api/student/practice/tasks/${task.id}/submit`, {
    code: 'x',
    compileFailed: false,
    outcomes: outcomes(task.testCaseIds, stdout),
  });
  expect(res.status).toBe(201);
}

describe('開始の合言葉', () => {
  it('is asked for a new attempt only, and never told to a student', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const { examId } = await createExam(teacher);
    await teacher.patch(`/api/exams/${examId}`, { startCode: ' Sakura 7 ' });
    const list = await student.get('/api/student/exams');
    expect(list.body.exams[0].needsStartCode).toBe(true);

    const start = (body?: unknown) => student.post(`/api/student/exams/${examId}/attempts`, body);
    expect((await start()).status).toBe(403);
    expect((await start({ startCode: 'ume' })).status).toBe(403);
    expect(await count('exam_attempts')).toBe(0);
    // Typed from hearing: width, case and spaces don't matter.
    expect((await start({ startCode: 'ＳＡＫＵＲＡ７' })).status).toBe(201);
    expect((await start()).status).toBe(200);

    for (const path of ['/api/student/exams', `/api/student/exams/${examId}`, `/api/student/exams/${examId}/live`]) {
      expect(JSON.stringify((await student.get(path)).body)).not.toContain('Sakura');
    }
    const copy = await teacher.post(`/api/exams/${examId}/duplicate`);
    expect((await one('exams', { id: copy.body.exam.id })).startCode).toBe(null);
  });

  it('makes a student who keeps guessing wait', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const { client: other } = await signup('s002');
    const { examId } = await createExam(teacher);
    await teacher.patch(`/api/exams/${examId}`, { startCode: 'sakura' });
    const start = (who: Client, startCode: string) => who.post(`/api/student/exams/${examId}/attempts`, { startCode });
    for (let i = 0; i < 5; i += 1) expect((await start(student, 'ume')).status).toBe(403);
    expect((await start(student, 'sakura')).status).toBe(429);
    expect((await start(other, 'sakura')).status).toBe(201);
  });
});

describe('comments on practice submissions', () => {
  it('reach that student only, and only an editor writes them', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const { client: classmate } = await signup('s002');
    const { client: viewer } = await signup('t002');
    await teacher.post('/api/admin/promote-to-teacher', { targetStudentNumber: 't002' });
    const { examId, tasks } = await createExam(teacher, { mode: 'PRACTICE' });
    const task = tasks[0]!;
    await submit(student, task, '0');
    const submission = await one('practice_submissions', { taskId: task.id });
    const url = `/api/exams/${examId}/practice-stats/submissions/${submission.id}/feedback`;

    expect((await viewer.put(url, { comment: 'x' })).status).toBe(403);
    const other = await createExam(teacher, { mode: 'PRACTICE' });
    expect((await teacher.put(url.replace(examId, other.examId), { comment: 'x' })).status).toBe(404);
    expect((await teacher.put(url, { comment: ' 入力を見直しましょう ' })).body.feedback).toBe('入力を見直しましょう');

    const history = `/api/student/practice/tasks/${task.id}/submissions`;
    expect((await student.get(history)).body.comments).toMatchObject([{ submissionId: submission.id, comment: '入力を見直しましょう' }]);
    expect((await classmate.get(history)).body.comments).toEqual([]);
    const set = (await student.get(`/api/student/practice/exams/${examId}`)).body.exam;
    expect(set.tasks[0].commentCount).toBe(1);
    const listed = async (who: Client) =>
      (await who.get('/api/student/practice/exams')).body.exams.find((e: { id: string }) => e.id === examId);
    expect((await listed(student)).commentedAt).toBe(set.commentedAt);
    expect((await listed(classmate)).commentedAt).toBe(null);
    const seen = await teacher.get(`/api/exams/${examId}/practice-stats/students/${submission.studentId}/tasks/${task.id}`);
    expect(seen.body.submissions[0].feedback).toBe('入力を見直しましょう');

    await teacher.put(url, { comment: '' });
    expect(await count('practice_feedback')).toBe(0);
  });
});

describe('the explanation after solving', () => {
  it('needs the caller’s own correct submission, and the solution the teacher’s consent', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const { client: classmate } = await signup('s002');
    const { examId, tasks } = await createExam(teacher, { mode: 'PRACTICE' });
    const task = tasks[0]!;
    await teacher.put(`/api/tasks/${task.id}/solutions/${(await one('tasks', { id: task.id })).language}`, { code: SOLUTION });
    const url = `/api/student/practice/tasks/${task.id}`;
    expect((await student.get(url)).body.task.hasExplanation).toBe(false);
    await teacher.patch(`/api/tasks/${task.id}`, { explanationMarkdown: '合計は0から始めます。' });
    const view = await student.get(url);
    expect(view.body.task.hasExplanation).toBe(true);
    expect(JSON.stringify(view.body)).not.toContain('合計は0から');

    await submit(student, task, '0');
    expect((await student.get(`${url}/explanation`)).status).toBe(403);
    await submit(student, task, ['3', '30']);
    expect((await student.get(`${url}/explanation`)).body).toEqual({ explanationMarkdown: '合計は0から始めます。', solution: null });
    expect((await classmate.get(`${url}/explanation`)).status).toBe(403);

    await teacher.patch(`/api/tasks/${task.id}`, { solutionAfterSolved: true });
    expect((await student.get(`${url}/explanation`)).body.solution.code).toBe(SOLUTION);
    expect(JSON.stringify((await classmate.get(url)).body)).not.toContain('解答例の目印');

    // Copies and files keep it.
    const exported = (await teacher.get(`/api/exams/${examId}/export`)).body;
    expect(exported.exams[0].tasks[0]).toMatchObject({ explanationMarkdown: '合計は0から始めます。', solutionAfterSolved: true });
    const imported = await importFile(teacher, exported);
    expect(await one('tasks', { examId: imported.body.exams[0].id, title: exported.exams[0].tasks[0].title })).toMatchObject({
      explanationMarkdown: '合計は0から始めます。',
      solutionAfterSolved: true,
    });
  });
});
